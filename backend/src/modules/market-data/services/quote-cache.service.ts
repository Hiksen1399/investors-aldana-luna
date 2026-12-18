import { env } from '../../../shared/config/env.js';

type CachedQuote = { fetchedAt: Date; marketStatus: string | null };

export class QuoteCacheService {
  constructor(
    private readonly openTtlSeconds = env.MARKET_QUOTE_CACHE_SECONDS,
    private readonly closedTtlSeconds = env.MARKET_CLOSED_CACHE_SECONDS,
  ) {}

  /** `minTtlSeconds`: vida mínima propia del proveedor (por ejemplo, Alpha Vantage, por su cupo diario). */
  isFresh(quote: CachedQuote, now = new Date(), minTtlSeconds: number | null = null): boolean {
    const ttl = Math.max(quote.marketStatus === 'CLOSED' ? this.closedTtlSeconds : this.openTtlSeconds, minTtlSeconds ?? 0);
    return now.getTime() - quote.fetchedAt.getTime() < ttl * 1_000;
  }
}

export const quoteCacheService = new QuoteCacheService();

