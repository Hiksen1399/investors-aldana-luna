import { z } from 'zod';
import { MarketDataError, MarketDataProviderError } from '../market-data.errors.js';
import { marketDataRepository, type MarketDataRepository } from '../market-data.repository.js';
import { PROVIDER_LABELS, providerChain, type ProviderChain } from '../providers/provider-registry.js';
import { hintsFor, providerSymbolFor, rankResults } from './asset-price-resolver.service.js';
import { normalizeProviderQuote } from './quote-normalizer.js';

/**
 * Corrección manual del símbolo de un activo (SPEC-001 RF-09, D-05).
 * El mapeo manual se valida cotizando, tiene prioridad sobre el automático y nunca se sobrescribe.
 */

export const updateMappingSchema = z.object({
  provider: z.string().trim().min(1).max(40),
  providerSymbol: z.string().trim().min(1).max(100),
  exchange: z.string().trim().max(80).optional().nullable(),
  quoteCurrency: z.string().trim().max(8).optional().nullable(),
});

export class SymbolMappingService {
  constructor(private readonly repository: MarketDataRepository = marketDataRepository, private readonly chain: ProviderChain = providerChain) {}

  private async requireAsset(userId: string, assetId: string) {
    const asset = await this.repository.findAccessibleAsset(userId, assetId);
    if (!asset) throw new MarketDataError(404, 'No encontramos el activo en tus portafolios activos.', 'ASSET_NOT_FOUND');
    return asset;
  }

  async get(userId: string, assetId: string) {
    const asset = await this.requireAsset(userId, assetId);
    const full = await this.repository.findAssetForResolution(assetId);
    return {
      asset: { id: asset.id, ticker: asset.ticker, name: asset.name, exchange: asset.exchange, currency: asset.currencyCode, priceResolution: asset.priceResolution },
      canEdit: await this.repository.canEditAsset(userId, assetId),
      providers: this.chain.entries().map((entry) => ({ key: entry.key, name: PROVIDER_LABELS[entry.key] ?? entry.name })),
      mappings: (full?.providerSymbols ?? []).filter((mapping) => this.chain.byKey(mapping.provider)).map((mapping) => ({
        provider: mapping.provider, providerName: PROVIDER_LABELS[mapping.provider] ?? mapping.provider, providerSymbol: mapping.providerSymbol, exchange: mapping.exchangeCode,
        origin: mapping.origin, validatedAt: mapping.validatedAt?.toISOString() ?? null, active: mapping.active, quoteCurrency: mapping.quoteCurrency,
      })),
    };
  }

  async candidates(userId: string, assetId: string, query?: string) {
    const asset = await this.requireAsset(userId, assetId);
    const full = await this.repository.findAssetForResolution(assetId);
    const hints = hintsFor(full ?? { ...asset, providerSymbols: [] });
    const term = query?.trim() || asset.ticker;
    const results = [];
    const errors = [];
    for (const entry of this.chain.entries()) {
      try {
        const found = await entry.provider.searchSymbols(term, 15);
        const ranked = new Map(rankResults(entry.key, { ...hints, ticker: term.toUpperCase() }, found).map((item) => [item.providerSymbol, item.score]));
        results.push(...found.slice(0, 10).map((item) => ({
          provider: entry.key, providerName: PROVIDER_LABELS[entry.key] ?? entry.name, providerSymbol: providerSymbolFor(entry.key, item), symbol: item.symbol, name: item.name,
          exchange: item.exchange, country: item.country, currency: item.currency, type: item.instrumentType, score: ranked.get(providerSymbolFor(entry.key, item)) ?? 0,
        })));
      } catch (error) {
        errors.push({ provider: entry.key, message: error instanceof MarketDataProviderError ? error.message : 'Error al buscar.' });
      }
    }
    return { query: term, candidates: results.sort((a, b) => b.score - a.score), errors };
  }

  async update(userId: string, assetId: string, raw: unknown) {
    const input = updateMappingSchema.parse(raw);
    const asset = await this.requireAsset(userId, assetId);
    if (!await this.repository.canEditAsset(userId, assetId)) throw new MarketDataError(403, 'Solo OWNER, ADMIN o EDITOR de un portafolio con este activo pueden corregir su símbolo.', 'FORBIDDEN');
    const entry = this.chain.byKey(input.provider);
    if (!entry) throw new MarketDataError(422, 'Ese proveedor no está configurado.', 'PROVIDER_NOT_CONFIGURED');
    let quote;
    try {
      quote = normalizeProviderQuote(await entry.provider.getQuote(input.providerSymbol), input.quoteCurrency, asset.currencyCode);
    } catch (error) {
      const reason = error instanceof MarketDataProviderError ? error.message : 'no respondió';
      throw new MarketDataError(422, `${PROVIDER_LABELS[entry.key]} no cotiza "${input.providerSymbol}": ${reason}`, 'MAPPING_NOT_QUOTABLE');
    }
    const previous = (await this.repository.findAssetForResolution(assetId))?.providerSymbols.find((mapping) => mapping.provider === entry.key);
    const saved = await this.repository.saveMapping(assetId, entry.key, { providerSymbol: input.providerSymbol, exchangeCode: input.exchange ?? null, origin: 'MANUAL', validatedAt: new Date(), quoteCurrency: input.quoteCurrency || quote.currency || null });
    if (!saved) throw new MarketDataError(409, 'Ese símbolo ya está asignado a otro activo.', 'MAPPING_CONFLICT');
    await this.repository.upsertLatestQuote(assetId, quote.currency, quote);
    await this.repository.setResolution(assetId, 'RESOLVED');
    await this.repository.audit(userId, 'market-data.mapping.update', assetId, {
      provider: entry.key,
      before: previous ? { providerSymbol: previous.providerSymbol, origin: previous.origin, active: previous.active } : null,
      after: { providerSymbol: input.providerSymbol, origin: 'MANUAL' },
    });
    return this.get(userId, assetId);
  }
}

export const symbolMappingService = new SymbolMappingService();
