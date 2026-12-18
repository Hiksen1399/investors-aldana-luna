/** SPEC-001 RF-07: PRICED (vigente), STALE (último conocido), UNSUPPORTED (sin proveedor), PENDING (resolución en curso). */
export type PriceStatus = 'PRICED' | 'STALE' | 'UNSUPPORTED' | 'PENDING';

export interface MarketQuote {
  assetId: string;
  symbol: string;
  providerSymbol: string;
  name: string;
  exchange: string | null;
  currency: string;
  price: number;
  previousClose: number | null;
  change: number | null;
  percentChange: number | null;
  marketStatus: string | null;
  provider: string;
  providerTimestamp: string | null;
  fetchedAt: string;
  isDelayed: boolean;
  delayMinutes: number | null;
  stale: boolean;
  priceStatus: PriceStatus;
}

export interface HistoricalMarketPrice {
  assetId: string;
  priceDatetime: string;
  interval: string;
  provider: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
  currency: string;
  fetchedAt: string;
  stale: boolean;
}

export interface LivePosition {
  assetId: string;
  symbol: string;
  name: string;
  quantity: number;
  averageCost: number;
  currentPrice: number;
  marketValue: number;
  originalMarketValue: number;
  remainingCostBasis: number;
  unrealizedGain: number;
  unrealizedReturnPercentage: number;
  realizedGain: number;
  dividends: number;
  currency: string;
  originalCurrency: string;
  exchangeRateToBase: number;
  providerTimestamp: string | null;
  fetchedAt: string;
  stale: boolean;
  priceStatus: PriceStatus;
  provider: string | null;
  isDelayed: boolean;
  delayMinutes: number | null;
  percentChange: number | null;
}

export interface LivePortfolioSummary {
  portfolioId: string;
  baseCurrency: string;
  investedCapital: number;
  marketValue: number;
  cashBalance: number;
  realizedGain: number;
  unrealizedGain: number;
  dividends: number;
  totalReturn: number;
  totalReturnPercentage: number;
  updatedAt: string;
  stale: boolean;
  unpricedPositions: number;
  positions: LivePosition[];
}

/** SPEC-001 RF-09: mapeo de símbolos por proveedor. */
export interface AssetMapping {
  asset: { id: string; ticker: string; name: string; exchange: string | null; currency: string; priceResolution: 'PENDING' | 'RESOLVED' | 'UNSUPPORTED' };
  canEdit: boolean;
  providers: Array<{ key: string; name: string }>;
  mappings: Array<{ provider: string; providerName: string; providerSymbol: string; exchange: string | null; origin: 'AUTO' | 'MANUAL' | 'LEGACY'; validatedAt: string | null; active: boolean; quoteCurrency: string | null }>;
}

export interface MappingCandidate {
  provider: string; providerName: string; providerSymbol: string; symbol: string; name: string;
  exchange: string | null; country: string | null; currency: string; type: string; score: number;
}

