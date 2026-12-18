import type { LatestMarketQuote, MarketPrice } from '@prisma/client';
import { MarketDataError, MarketDataProviderError } from './market-data.errors.js';
import { marketDataRepository, type MarketDataRepository } from './market-data.repository.js';
import type { NormalizedMarketQuote, PriceStatus } from './market-data.types.js';
import { providerChain, type ProviderChain } from './providers/provider-registry.js';
import { assetPriceResolver, type AssetPriceResolver } from './services/asset-price-resolver.service.js';
import { normalizeHistory, normalizeProviderQuote } from './services/quote-normalizer.js';
import { quoteCacheService, type QuoteCacheService } from './services/quote-cache.service.js';

const toNumber = (value: { toString(): string } | null) => value == null ? null : Number(value.toString());
type AssetWithMappings = NonNullable<Awaited<ReturnType<MarketDataRepository['findAccessibleAsset']>>>;
type Mapping = AssetWithMappings['providerSymbols'][number];
export interface QuoteAttempt { assetId: string; quote: NormalizedMarketQuote | null; priceStatus: PriceStatus }

const COVERAGE_ERRORS = ['SYMBOL_NOT_FOUND', 'PLAN_RESTRICTED'];
/** Una resolución perezosa no se repite antes de este tiempo (cuida los créditos de los planes gratuitos). */
const LAZY_RESOLUTION_COOLDOWN_MS = 6 * 60 * 60_000;

/**
 * Precios con cadena de proveedores (SPEC-001 RF-04, RF-05, RF-07, RF-10, RF-11).
 * Orden: caché fresca → proveedores mapeados (MANUAL primero, luego el orden configurado) → último valor conocido (STALE).
 */
export class MarketDataService {
  private readonly inflight = new Map<string, Promise<QuoteAttempt>>();

  constructor(
    private readonly repository: MarketDataRepository = marketDataRepository,
    private readonly chain: ProviderChain = providerChain,
    private readonly cache: QuoteCacheService = quoteCacheService,
    private readonly resolver: Pick<AssetPriceResolver, 'resolve'> = assetPriceResolver,
  ) {}

  /** Endpoint /quote: devuelve la cotización o un error con su priceStatus. */
  async getQuote(userId: string, assetId: string): Promise<NormalizedMarketQuote> {
    const attempt = await this.tryGetQuote(userId, assetId);
    if (attempt.quote) return attempt.quote;
    throw attempt.priceStatus === 'UNSUPPORTED'
      ? new MarketDataError(422, 'Ningún proveedor configurado cotiza este activo. Corrige su símbolo o agrega un proveedor.', 'ASSET_UNSUPPORTED', { priceStatus: 'UNSUPPORTED' })
      : new MarketDataError(503, 'El precio de este activo todavía no está disponible. Intenta en unos minutos.', 'PRICE_PENDING', { priceStatus: 'PENDING' });
  }

  async getQuotes(userId: string, assetIds: string[]) {
    const attempts = await Promise.all([...new Set(assetIds)].map((assetId) => this.tryGetQuote(userId, assetId)));
    return attempts.flatMap((attempt) => attempt.quote ? [attempt.quote] : []);
  }

  /** Nunca lanza por falta de precio: lo usa la valoración (CA-04). */
  async tryGetQuote(userId: string, assetId: string): Promise<QuoteAttempt> {
    const asset = await this.repository.findAccessibleAsset(userId, assetId);
    if (!asset) throw new MarketDataError(404, 'No encontramos el activo en tus portafolios activos.', 'ASSET_NOT_FOUND');
    // Varias peticiones simultáneas del mismo activo comparten una sola consulta al proveedor.
    const running = this.inflight.get(assetId);
    if (running) return running;
    const promise = this.quoteForAsset(asset).finally(() => this.inflight.delete(assetId));
    this.inflight.set(assetId, promise);
    return promise;
  }

  private orderedMappings(asset: AssetWithMappings): Mapping[] {
    const order = this.chain.entries().map((entry) => entry.key as string);
    return asset.providerSymbols
      .filter((mapping) => mapping.active && order.includes(mapping.provider))
      .sort((a, b) => (a.origin === 'MANUAL' ? 0 : 1) - (b.origin === 'MANUAL' ? 0 : 1) || order.indexOf(a.provider) - order.indexOf(b.provider));
  }

  private async quoteForAsset(initial: AssetWithMappings, allowResolution = true): Promise<QuoteAttempt> {
    let asset = initial;
    let mappings = this.orderedMappings(asset);
    const resolvedRecently = asset.priceResolvedAt && Date.now() - asset.priceResolvedAt.getTime() < LAZY_RESOLUTION_COOLDOWN_MS;
    // Resolución perezosa (activos anteriores a SPEC-001 o mapeos que dejaron de funcionar).
    if (allowResolution && !mappings.length && (asset.priceResolution === 'PENDING' || !resolvedRecently)) {
      await this.resolver.resolve(asset.id);
      const reloaded = await this.repository.findAccessibleAssetById(asset.id);
      if (reloaded) { asset = reloaded; mappings = this.orderedMappings(asset); }
    }

    const cached = await this.repository.getLatestQuote(asset.id);
    if (cached && this.cache.isFresh(cached, new Date(), this.chain.byName(cached.provider)?.minQuoteTtlSeconds ?? null)) {
      return { assetId: asset.id, quote: this.normalizeQuote(asset, this.symbolFor(asset, cached.provider), cached, false), priceStatus: 'PRICED' };
    }

    const failures: string[] = [];
    let coverageLost = false;
    for (const mapping of mappings) {
      const entry = this.chain.byKey(mapping.provider);
      if (!entry) continue;
      if (!entry.limiter.canConsume()) { failures.push(`${entry.key}: sin cupo`); continue; }
      try {
        const raw = await entry.provider.getQuote(mapping.providerSymbol);
        const quote = normalizeProviderQuote(raw, mapping.quoteCurrency, asset.currencyCode);
        const saved = await this.repository.upsertLatestQuote(asset.id, quote.currency, quote);
        if (failures.length) console.info(`[market-data] Fallback para ${asset.ticker}: ${failures.join('; ')} → ${entry.key}`);
        return { assetId: asset.id, quote: this.normalizeQuote(asset, mapping.providerSymbol, saved, false), priceStatus: 'PRICED' };
      } catch (error) {
        const code = error instanceof MarketDataProviderError ? error.code : 'PROVIDER_UNAVAILABLE';
        failures.push(`${entry.key}: ${code}`);
        // RF-04: si el proveedor ya no cubre el símbolo, se desactiva ese mapeo (los manuales se respetan).
        if (COVERAGE_ERRORS.includes(code) && mapping.origin !== 'MANUAL') { await this.repository.deactivateMapping(mapping.id); coverageLost = true; }
      }
    }
    if (failures.length) console.info(`[market-data] Sin proveedor disponible para ${asset.ticker}: ${failures.join('; ')}`);
    if (coverageLost) await this.repository.setResolution(asset.id, 'PENDING');

    if (cached) return { assetId: asset.id, quote: this.normalizeQuote(asset, this.symbolFor(asset, cached.provider), cached, true), priceStatus: 'STALE' };
    const unsupported = !mappings.length && asset.priceResolution === 'UNSUPPORTED';
    return { assetId: asset.id, quote: null, priceStatus: unsupported ? 'UNSUPPORTED' : 'PENDING' };
  }

  async getHistoricalPrices(userId: string, assetId: string, interval: string, from: Date, to: Date) {
    const asset = await this.repository.findAccessibleAsset(userId, assetId);
    if (!asset) throw new MarketDataError(404, 'No encontramos el activo en tus portafolios activos.', 'ASSET_NOT_FOUND');
    const cached = await this.repository.getHistoricalPrices(assetId, interval, from, to);
    if (this.hasCoverage(cached, from, to)) return this.normalizeHistory(cached);
    let lastError: unknown;
    // RF-10: misma cadena que las cotizaciones.
    for (const mapping of this.orderedMappings(asset)) {
      const entry = this.chain.byKey(mapping.provider);
      if (!entry || !entry.limiter.canConsume()) continue;
      try {
        const values = normalizeHistory(await entry.provider.getHistoricalPrices({ symbol: mapping.providerSymbol, interval, startDate: from, endDate: to }), mapping.quoteCurrency, asset.currencyCode);
        if (!values.length) continue;
        await this.repository.saveHistoricalPrices(assetId, values[0]!.currency, values);
        return this.normalizeHistory(await this.repository.getHistoricalPrices(assetId, interval, from, to));
      } catch (error) {
        lastError = error;
      }
    }
    if (cached.length) return this.normalizeHistory(cached, true);
    throw this.toHttpError(lastError ?? new MarketDataProviderError('SYMBOL_NOT_FOUND', 'Ningún proveedor tiene historial para este activo.', false));
  }

  /** RF-11: tipo de cambio con la misma cadena (Twelve Data forex, luego Alpha Vantage). */
  async getExchangeRate(baseCurrency: string, quoteCurrency: string): Promise<{ rate: number; fetchedAt: Date; stale: boolean }> {
    if (baseCurrency === quoteCurrency) return { rate: 1, fetchedAt: new Date(), stale: false };
    const cached = await this.repository.getLatestExchangeRate(baseCurrency, quoteCurrency);
    if (cached && this.cache.isFresh({ fetchedAt: cached.fetchedAt, marketStatus: 'OPEN' }, new Date(), this.chain.byName(cached.source)?.minQuoteTtlSeconds ?? null)) {
      return { rate: Number(cached.rate), fetchedAt: cached.fetchedAt, stale: false };
    }
    let lastError: unknown;
    for (const entry of this.chain.entries()) {
      if (!entry.provider.getExchangeRate || !entry.limiter.canConsume()) continue;
      try {
        const value = await entry.provider.getExchangeRate(baseCurrency, quoteCurrency);
        const saved = await this.repository.saveExchangeRate({ baseCurrencyCode: baseCurrency, quoteCurrencyCode: quoteCurrency, rate: value.rate, rateAt: value.at, fetchedAt: new Date(), source: entry.name });
        return { rate: Number(saved.rate), fetchedAt: saved.fetchedAt, stale: false };
      } catch (error) {
        lastError = error;
      }
    }
    if (cached) return { rate: Number(cached.rate), fetchedAt: cached.fetchedAt, stale: true };
    throw this.toHttpError(lastError ?? new MarketDataProviderError('PROVIDER_NOT_CONFIGURED', 'No hay proveedor de tipos de cambio configurado.', false));
  }

  private symbolFor(asset: AssetWithMappings, providerName: string) {
    const key = this.chain.byName(providerName)?.key;
    return asset.providerSymbols.find((mapping) => mapping.provider === key)?.providerSymbol ?? asset.ticker;
  }

  private normalizeQuote(asset: { id: string; ticker: string; name: string; exchange: string | null; currencyCode: string }, providerSymbol: string, quote: LatestMarketQuote, stale: boolean): NormalizedMarketQuote {
    return {
      assetId: asset.id,
      symbol: asset.ticker,
      providerSymbol,
      name: asset.name,
      exchange: asset.exchange,
      currency: quote.currencyCode,
      price: Number(quote.price),
      previousClose: toNumber(quote.previousClose),
      change: toNumber(quote.change),
      percentChange: toNumber(quote.percentChange),
      marketStatus: quote.marketStatus,
      provider: quote.provider,
      providerTimestamp: quote.providerTimestamp?.toISOString() ?? null,
      fetchedAt: quote.fetchedAt.toISOString(),
      isDelayed: quote.isDelayed,
      delayMinutes: quote.delayMinutes,
      stale,
      priceStatus: stale ? 'STALE' : 'PRICED',
    };
  }

  private normalizeHistory(values: MarketPrice[], stale = false) {
    return values.map((value) => ({
      assetId: value.assetId,
      priceDatetime: value.priceDatetime.toISOString(),
      interval: value.interval,
      provider: value.provider,
      open: Number(value.openPrice),
      high: Number(value.highPrice),
      low: Number(value.lowPrice),
      close: Number(value.closePrice),
      volume: toNumber(value.volume),
      currency: value.currencyCode,
      fetchedAt: value.fetchedAt.toISOString(),
      stale,
    }));
  }

  private hasCoverage(values: MarketPrice[], from: Date, to: Date) {
    if (!values.length) return false;
    const tolerance = 3 * 86_400_000;
    const first = values[0]!.priceDatetime.getTime();
    const last = values.at(-1)!.priceDatetime.getTime();
    const effectiveTo = Math.min(to.getTime(), Date.now());
    return first <= from.getTime() + tolerance && last >= effectiveTo - tolerance;
  }

  private toHttpError(error: unknown) {
    if (error instanceof MarketDataError) return error;
    if (error instanceof MarketDataProviderError) {
      const status = error.code === 'SYMBOL_NOT_FOUND' || error.code === 'PLAN_RESTRICTED' ? 404 : error.code === 'RATE_LIMIT_EXCEEDED' ? 429 : error.code === 'INVALID_PROVIDER_KEY' || error.code === 'PROVIDER_NOT_CONFIGURED' ? 503 : 502;
      return new MarketDataError(status, error.message, error.code);
    }
    return new MarketDataError(502, 'No pudimos consultar el proveedor de precios.', 'PROVIDER_UNAVAILABLE');
  }
}

export const marketDataService = new MarketDataService();
