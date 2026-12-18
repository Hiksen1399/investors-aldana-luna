import { MarketDataProviderError } from '../market-data.errors.js';
import type { HistoricalMarketPrice, MarketQuote, MarketSymbolSearchResult } from '../market-data.types.js';
import type { MarketDataProvider } from './market-data-provider.interface.js';

/**
 * Limitador de créditos por proveedor (SPEC-001 RNF-03): ventana deslizante de 1 minuto y cupo diario (UTC).
 * Vive en memoria del proceso: si el backend se reinicia, el conteo vuelve a cero.
 */
export class CreditLimiter {
  private minute: number[] = [];
  private day = '';
  private dayUsed = 0;

  constructor(private readonly perMinute: number, private readonly perDay: number, private readonly now: () => number = Date.now) {}

  private refresh() {
    const now = this.now();
    this.minute = this.minute.filter((at) => now - at < 60_000);
    const today = new Date(now).toISOString().slice(0, 10);
    if (today !== this.day) { this.day = today; this.dayUsed = 0; }
  }

  canConsume(cost = 1) {
    this.refresh();
    return (!this.perMinute || this.minute.length + cost <= this.perMinute) && (!this.perDay || this.dayUsed + cost <= this.perDay);
  }

  tryConsume(cost = 1) {
    if (!this.canConsume(cost)) return false;
    const now = this.now();
    for (let i = 0; i < cost; i++) this.minute.push(now);
    this.dayUsed += cost;
    return true;
  }

  status() {
    this.refresh();
    return { perMinute: this.perMinute, usedThisMinute: this.minute.length, perDay: this.perDay, usedToday: this.dayUsed };
  }
}

/** Envuelve un proveedor para que TODOS sus usos (precios, importaciones, asistente) cuenten contra el mismo cupo. */
export class RateLimitedProvider implements MarketDataProvider {
  readonly name: string;
  readonly getExchangeRate?: (base: string, quote: string) => Promise<{ rate: string; at: Date }>;

  constructor(private readonly inner: MarketDataProvider, readonly limiter: CreditLimiter) {
    this.name = inner.name;
    if (inner.getExchangeRate) this.getExchangeRate = (base, quote) => this.guard(1, () => inner.getExchangeRate!(base, quote));
  }

  getQuote(symbol: string): Promise<MarketQuote> { return this.guard(1, () => this.inner.getQuote(symbol)); }
  getQuotes(symbols: string[]): Promise<MarketQuote[]> { return this.guard(new Set(symbols).size, () => this.inner.getQuotes(symbols)); }
  searchSymbols(query: string, outputSize?: number): Promise<MarketSymbolSearchResult[]> { return this.guard(1, () => this.inner.searchSymbols(query, outputSize)); }
  getHistoricalPrices(params: { symbol: string; interval: string; startDate: Date; endDate: Date }): Promise<HistoricalMarketPrice[]> { return this.guard(1, () => this.inner.getHistoricalPrices(params)); }

  private async guard<T>(cost: number, call: () => Promise<T>): Promise<T> {
    if (!this.limiter.tryConsume(cost)) {
      throw new MarketDataProviderError('RATE_LIMIT_EXCEEDED', `Se agotó el cupo interno de ${this.name}; se usa el siguiente proveedor.`, true);
    }
    return call();
  }
}
