import { MarketDataProviderError } from '../market-data.errors.js';
import { marketDataRepository, type MarketDataRepository } from '../market-data.repository.js';
import type { MarketSymbolSearchResult } from '../market-data.types.js';
import { providerChain, type ProviderChain, type ProviderEntry } from '../providers/provider-registry.js';
import { normalizeProviderQuote, subunitOf } from './quote-normalizer.js';
import { notificationService, notifySafely } from '../../notifications/notification.service.js';

/**
 * Resolución validada de activos en la cadena de proveedores (SPEC-001 RF-03, RF-06).
 * Un mapeo solo se guarda si el proveedor COTIZA el activo (no basta con encontrarlo: el plan puede no incluir ese mercado).
 */

export type ResolutionOutcome = 'RESOLVED' | 'UNSUPPORTED' | 'PENDING';

interface Hints { ticker: string; name: string; currency: string; country: string | null; exchange: string | null }
export interface Candidate { providerSymbol: string; exchange: string | null; currency: string | null; score: number }

const XTB_SUFFIX: Record<string, string> = { US: 'United States', UK: 'United Kingdom', DE: 'Germany', NL: 'Netherlands', FR: 'France', ES: 'Spain', IT: 'Italy', PL: 'Poland', PT: 'Portugal', BE: 'Belgium', CH: 'Switzerland', DK: 'Denmark', SE: 'Sweden', NO: 'Norway', FI: 'Finland', CZ: 'Czech Republic' };
const EXCHANGE_COUNTRY: Record<string, string> = { NASDAQ: 'United States', NYSE: 'United States', 'NYSE ARCA': 'United States', ARCA: 'United States', AMEX: 'United States', BATS: 'United States', CBOE: 'United States', US: 'United States', XETR: 'Germany', XETRA: 'Germany', FWB: 'Germany', FRANKFURT: 'Germany', LSE: 'United Kingdom', BME: 'Spain', MTA: 'Italy', MIL: 'Italy', GPW: 'Poland', SIX: 'Switzerland' };
const CURRENCY_COUNTRY: Record<string, string> = { GBP: 'United Kingdom', GBX: 'United Kingdom', PLN: 'Poland', CHF: 'Switzerland' };
const legal = new Set(['the', 'inc', 'corp', 'corporation', 'company', 'co', 'ltd', 'limited', 'plc', 'sa', 'se', 'ag', 'nv', 'spa', 'holding', 'holdings', 'group', 'class', 'a', 'b', 'etf', 'ucits', 'acc', 'dist']);
const words = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter((word) => word && !legal.has(word));

function similarity(left: string, right: string) {
  const a = new Set(words(left)); const b = new Set(words(right));
  if (!a.size || !b.size) return 0;
  return [...a].filter((word) => b.has(word)).length / Math.min(a.size, b.size);
}

const baseSymbol = (symbol: string) => symbol.toUpperCase().split(/[.:]/)[0]!;
const sameCurrency = (a: string | null | undefined, b: string | null | undefined) => {
  if (!a || !b) return false;
  const norm = (value: string) => subunitOf(value)?.currency ?? value.toUpperCase();
  return norm(a) === norm(b);
};

/** Formato del símbolo que se guarda por proveedor. */
export function providerSymbolFor(key: string, result: MarketSymbolSearchResult) {
  if (key === 'twelve-data') return result.exchange ? `${result.symbol.toUpperCase()}:${result.exchange}` : result.symbol.toUpperCase();
  return result.symbol;
}

/** Ordena los resultados de búsqueda según las pistas del activo. Exige símbolo exacto (sin sufijo) o un nombre muy parecido. */
export function rankResults(key: string, hints: Hints, results: MarketSymbolSearchResult[]): Candidate[] {
  return results.map((result) => {
    const exact = baseSymbol(result.symbol) === hints.ticker.toUpperCase();
    const named = hints.name ? similarity(hints.name, result.name) : 0;
    const country = hints.country && result.country === hints.country;
    const exchange = hints.exchange && result.exchange && result.exchange.toUpperCase().includes(hints.exchange.toUpperCase());
    const currency = sameCurrency(result.currency, hints.currency);
    const usPrimary = hints.country === 'United States' && /^(NASDAQ|NYSE|US)$/i.test(result.exchange ?? '');
    let score = (exact ? 50 : 0) + named * 20 + (country ? 25 : 0) + (exchange ? 20 : 0) + (currency ? 15 : 0) + (usPrimary ? 5 : 0);
    // Un país explícito distinto descarta el candidato (evita, por ejemplo, la cotización de SAP en EE. UU. para SAP.DE).
    if (hints.country && result.country && result.country !== hints.country) score -= 60;
    return { providerSymbol: providerSymbolFor(key, result), exchange: result.exchange, currency: result.currency || null, score: Math.round(score), ok: exact || named >= 0.6 };
  }).filter((item) => item.ok && item.score >= 50).sort((a, b) => b.score - a.score).map(({ ok: _ok, ...rest }) => rest);
}

export function hintsFor(asset: { ticker: string; name: string; currencyCode: string; exchange: string | null; providerSymbols: Array<{ provider: string; providerSymbol: string }> }): Hints {
  const source = asset.providerSymbols.find((mapping) => ['xtb', 'hapi'].includes(mapping.provider));
  const suffix = source?.providerSymbol.toUpperCase().match(/\.([A-Z]{2})$/)?.[1];
  const exchangeCountry = asset.exchange ? EXCHANGE_COUNTRY[asset.exchange.toUpperCase()] : undefined;
  const country = (suffix ? XTB_SUFFIX[suffix] : undefined) ?? exchangeCountry ?? CURRENCY_COUNTRY[asset.currencyCode.toUpperCase()] ?? (source?.provider === 'hapi' ? 'United States' : null);
  return { ticker: asset.ticker, name: asset.name, currency: asset.currencyCode, country, exchange: asset.exchange };
}

export class AssetPriceResolver {
  constructor(
    private readonly repository: MarketDataRepository = marketDataRepository,
    private readonly chain: ProviderChain = providerChain,
    private readonly notifier: Pick<typeof notificationService, 'notifyAssetHolders'> = notificationService,
  ) {}

  async resolve(assetId: string): Promise<ResolutionOutcome> {
    const asset = await this.repository.findAssetForResolution(assetId);
    if (!asset) return 'UNSUPPORTED';
    const hints = hintsFor(asset);
    let covered = false;
    let blocked = false;
    const tried: string[] = [];

    for (const entry of this.chain.entries()) {
      if (covered && !entry.redundant) continue;
      const existing = asset.providerSymbols.find((mapping) => mapping.provider === entry.key);
      if (existing?.origin === 'MANUAL' && existing.active) { covered = true; continue; }
      if (existing?.active && existing.validatedAt) { covered = true; continue; }

      const candidates: Candidate[] = [];
      if (existing) candidates.push({ providerSymbol: existing.providerSymbol, exchange: existing.exchangeCode, currency: existing.quoteCurrency, score: 100 });
      try {
        if (entry.limiter.canConsume(2)) {
          const results = await entry.provider.searchSymbols(hints.ticker, 30);
          for (const candidate of rankResults(entry.key, hints, results)) if (!candidates.some((item) => item.providerSymbol === candidate.providerSymbol)) candidates.push(candidate);
        } else if (!existing) { blocked = true; continue; }
      } catch (error) {
        if (this.isAvailability(error)) { blocked = true; continue; }
      }

      for (const candidate of candidates.slice(0, 2)) {
        const result = await this.tryCandidate(entry, asset.id, asset.currencyCode, candidate, !covered);
        tried.push(`${entry.key}:${candidate.providerSymbol}=${result}`);
        if (result === 'OK') { covered = true; break; }
        if (result === 'BLOCKED') { blocked = true; break; }
      }
      if (existing && !covered && existing.active && existing.origin !== 'MANUAL') await this.repository.deactivateMapping(existing.id);
    }

    const outcome: ResolutionOutcome = covered ? 'RESOLVED' : blocked ? 'PENDING' : 'UNSUPPORTED';
    await this.repository.setResolution(asset.id, outcome);
    // SPEC-003 RF-07 (a): avisa a quienes tienen el activo cuando pasa a no tener precio.
    if (outcome === 'UNSUPPORTED' && asset.priceResolution !== 'UNSUPPORTED') {
      notifySafely(() => this.notifier.notifyAssetHolders(asset.id, { type: 'WARNING', title: `${asset.ticker} no tiene precio de mercado`, message: `Ningún proveedor configurado cotiza ${asset.name} (${asset.ticker}). Se valora al costo. Puedes corregir su símbolo en la tabla de posiciones.`, link: '/app/dashboard' }));
    }
    console.info(`[market-data] Resolución de ${asset.ticker}: ${outcome}${tried.length ? ` (${tried.join(', ')})` : ''}`);
    return outcome;
  }

  /** RF-06: tras registrar una operación, resuelve y cotiza el activo si todavía no está validado. */
  async ensurePriced(assetId: string) {
    const asset = await this.repository.findAssetForResolution(assetId);
    if (!asset) return;
    const validated = asset.providerSymbols.some((mapping) => mapping.active && (mapping.validatedAt || mapping.origin === 'MANUAL') && this.chain.byKey(mapping.provider));
    if (!validated) await this.resolve(assetId);
  }

  private async tryCandidate(entry: ProviderEntry, assetId: string, assetCurrency: string, candidate: Candidate, cacheQuote: boolean): Promise<'OK' | 'NOT_COVERED' | 'BLOCKED'> {
    try {
      const raw = await entry.provider.getQuote(candidate.providerSymbol);
      const quote = normalizeProviderQuote(raw, candidate.currency, assetCurrency);
      const saved = await this.repository.saveMapping(assetId, entry.key, { providerSymbol: candidate.providerSymbol, exchangeCode: candidate.exchange, origin: 'AUTO', validatedAt: new Date(), quoteCurrency: candidate.currency || raw.currency || null });
      if (!saved) return 'NOT_COVERED';
      if (cacheQuote) await this.repository.upsertLatestQuote(assetId, quote.currency, quote);
      return 'OK';
    } catch (error) {
      return this.isAvailability(error) ? 'BLOCKED' : 'NOT_COVERED';
    }
  }

  private isAvailability(error: unknown) {
    return error instanceof MarketDataProviderError && ['RATE_LIMIT_EXCEEDED', 'MARKET_DATA_TIMEOUT', 'PROVIDER_UNAVAILABLE'].includes(error.code);
  }
}

export const assetPriceResolver = new AssetPriceResolver();

/** RF-06: dispara la resolución en segundo plano, sin bloquear la respuesta del registro. */
export function schedulePriceResolution(assetId: string | null | undefined, delayMs = 1_500) {
  if (!assetId) return;
  const timer = setTimeout(() => {
    assetPriceResolver.ensurePriced(assetId).catch((error) => console.error('[market-data] No se pudo resolver el precio del activo', assetId, error instanceof Error ? error.message : error));
  }, delayMs);
  timer.unref?.();
}
