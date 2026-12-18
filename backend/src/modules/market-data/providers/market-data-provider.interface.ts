import type { HistoricalMarketPrice, MarketQuote, MarketSymbolSearchResult } from '../market-data.types.js';

export interface MarketDataProvider {
  /** Nombre que se guarda en las cotizaciones (por ejemplo, TWELVE_DATA). */
  readonly name: string;
  getQuote(symbol: string): Promise<MarketQuote>;
  getQuotes(symbols: string[]): Promise<MarketQuote[]>;
  searchSymbols(query: string, outputSize?: number): Promise<MarketSymbolSearchResult[]>;
  getHistoricalPrices(params: { symbol: string; interval: string; startDate: Date; endDate: Date }): Promise<HistoricalMarketPrice[]>;
  /** Tipo de cambio (opcional; SPEC-001 RF-11). */
  getExchangeRate?(base: string, quote: string): Promise<{ rate: string; at: Date }>;
}
