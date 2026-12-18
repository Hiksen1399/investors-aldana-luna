import type { MarketQuote, MarketSymbolSearchResult } from '../../market-data/market-data.types.js';
import type { MarketDataProvider } from '../../market-data/providers/market-data-provider.interface.js';
import { sharedTwelveData } from '../../market-data/providers/provider-registry.js';

/**
 * Homologación de activos contra Twelve Data (SPEC-002 RF-08, SPEC-001 RF-03).
 * Mantiene cachés en memoria para no gastar créditos del plan gratuito.
 */

export interface AssetCandidate {
  ticker: string;
  nombre: string;
  bolsa: string | null;
  moneda: string;
  pais: string | null;
  tipoActivo: 'STOCK' | 'ETF' | 'FUND' | 'BOND' | 'CRYPTO' | 'FOREX' | 'COMMODITY' | 'CASH' | 'OTHER';
  simboloProveedor: string;
  puntaje: number;
}

const PREFERRED_EXCHANGES = ['NASDAQ', 'NYSE', 'NYSE ARCA', 'NYSE MKT', 'CBOE', 'BATS', 'XETR', 'XETRA', 'LSE', 'EURONEXT', 'BME', 'MIL', 'TSX'];
const legalWords = new Set(['the', 'inc', 'incorporated', 'corp', 'corporation', 'company', 'co', 'ltd', 'limited', 'plc', 'sa', 'spa', 'ag', 'nv', 'holding', 'holdings', 'group', 'class', 'a', 'b', 'c', 'common', 'stock', 'shares']);

function words(value: string) {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter((word) => word && !legalWords.has(word));
}

export function nameSimilarity(left: string, right: string) {
  const a = new Set(words(left));
  const b = new Set(words(right));
  if (!a.size || !b.size) return 0;
  const intersection = [...a].filter((word) => b.has(word)).length;
  return intersection / Math.min(a.size, b.size);
}

export function classifyInstrument(value: string): AssetCandidate['tipoActivo'] {
  const type = value.toLowerCase();
  if (type.includes('etf') || type.includes('exchange-traded')) return 'ETF';
  if (type.includes('fund')) return 'FUND';
  if (type.includes('bond')) return 'BOND';
  if (type.includes('crypto') || type.includes('digital currency')) return 'CRYPTO';
  if (type.includes('forex') || type.includes('physical currency')) return 'FOREX';
  if (type.includes('stock') || type.includes('depositary') || type.includes('reit')) return 'STOCK';
  return 'OTHER';
}

export function providerSymbolOf(result: Pick<MarketSymbolSearchResult, 'symbol' | 'exchange'>) {
  const symbol = result.symbol.toUpperCase();
  return result.exchange ? `${symbol}:${result.exchange}` : symbol;
}

export function rankCandidates(query: string, results: MarketSymbolSearchResult[], hints: { moneda?: string; bolsa?: string } = {}): AssetCandidate[] {
  const upper = query.trim().toUpperCase();
  const seen = new Set<string>();
  return results.map((result, index) => {
    const exactSymbol = result.symbol.toUpperCase() === upper;
    const similarity = nameSimilarity(query, result.name);
    const preferred = PREFERRED_EXCHANGES.indexOf((result.exchange ?? '').toUpperCase());
    const score = (exactSymbol ? 60 : 0) + similarity * 45
      + (preferred >= 0 ? 15 - preferred : 0)
      + (hints.moneda && result.currency.toUpperCase() === hints.moneda.toUpperCase() ? 12 : 0)
      + (hints.bolsa && (result.exchange ?? '').toUpperCase() === hints.bolsa.toUpperCase() ? 25 : 0)
      + Math.max(0, 8 - index);
    return {
      ticker: result.symbol.toUpperCase(), nombre: result.name, bolsa: result.exchange, moneda: result.currency.toUpperCase(), pais: result.country,
      tipoActivo: classifyInstrument(result.instrumentType), simboloProveedor: providerSymbolOf(result), puntaje: Math.round(score),
    };
  }).filter((candidate) => {
    if (seen.has(candidate.simboloProveedor)) return false;
    seen.add(candidate.simboloProveedor);
    return candidate.puntaje >= 20;
  }).sort((a, b) => b.puntaje - a.puntaje);
}

export class AssetLookupService {
  private readonly searchCache = new Map<string, { expiresAt: number; values: MarketSymbolSearchResult[] }>();
  private readonly quoteCache = new Map<string, { expiresAt: number; value: MarketQuote }>();

  constructor(private readonly provider: MarketDataProvider = sharedTwelveData) {}

  async search(query: string): Promise<MarketSymbolSearchResult[]> {
    const key = query.trim().toUpperCase();
    const cached = this.searchCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.values;
    const values = await this.provider.searchSymbols(query.trim(), 30);
    this.searchCache.set(key, { values, expiresAt: Date.now() + 60 * 60_000 });
    return values;
  }

  async candidates(query: string, hints: { moneda?: string; bolsa?: string } = {}) {
    return rankCandidates(query, await this.search(query), hints).slice(0, 6);
  }

  /** Confirma que un ticker (y su bolsa, si se indica) existe en Twelve Data. */
  async verify(ticker: string, simboloProveedor?: string): Promise<AssetCandidate | null> {
    const exchange = simboloProveedor?.includes(':') ? simboloProveedor.split(':')[1]?.toUpperCase() : undefined;
    const results = await this.search(ticker);
    const ranked = rankCandidates(ticker, results, { bolsa: exchange });
    return ranked.find((candidate) => candidate.ticker === ticker.toUpperCase() && (!exchange || (candidate.bolsa ?? '').toUpperCase() === exchange)) ?? null;
  }

  async quote(symbol: string): Promise<MarketQuote> {
    const key = symbol.toUpperCase();
    const cached = this.quoteCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    const value = await this.provider.getQuote(symbol);
    this.quoteCache.set(key, { value, expiresAt: Date.now() + 60_000 });
    return value;
  }
}

export const assetLookupService = new AssetLookupService();
