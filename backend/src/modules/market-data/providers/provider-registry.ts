import { env } from '../../../shared/config/env.js';
import { AlphaVantageProvider } from './alpha-vantage.provider.js';
import { FinnhubProvider } from './finnhub.provider.js';
import type { MarketDataProvider } from './market-data-provider.interface.js';
import { CreditLimiter, RateLimitedProvider } from './rate-limited.provider.js';
import { TwelveDataProvider } from './twelve-data.provider.js';

/**
 * Registro único de proveedores de precios (SPEC-001 RF-01, RNF-03).
 * Todas las partes del backend (precios, importaciones, asistente) usan estas instancias, así los créditos se cuentan una sola vez.
 */

export type ProviderKey = 'twelve-data' | 'finnhub' | 'alpha-vantage';

export interface ProviderEntry {
  /** Clave del proveedor en `asset_provider_symbols.provider`. */
  key: ProviderKey;
  /** Nombre que se guarda en las cotizaciones (`latest_market_quotes.provider`). */
  name: string;
  provider: MarketDataProvider;
  limiter: CreditLimiter;
  configured: boolean;
  /** Se mapea también aunque otro proveedor ya cubra el activo, para tener respaldo por disponibilidad (RF-05). */
  redundant: boolean;
  /** Vida mínima de una cotización de este proveedor en caché (null = la del caché general). */
  minQuoteTtlSeconds: number | null;
}

function entry(key: ProviderKey, inner: MarketDataProvider, limits: { perMinute: number; perDay: number }, apiKey: string, options: { redundant: boolean; minQuoteTtlSeconds: number | null }): ProviderEntry {
  const limiter = new CreditLimiter(limits.perMinute, limits.perDay);
  return { key, name: inner.name, provider: new RateLimitedProvider(inner, limiter), limiter, configured: Boolean(apiKey), ...options };
}

export const PROVIDERS: Record<ProviderKey, ProviderEntry> = {
  'twelve-data': entry('twelve-data', new TwelveDataProvider(), { perMinute: env.TWELVE_DATA_LIMIT_PER_MINUTE, perDay: env.TWELVE_DATA_LIMIT_PER_DAY }, env.TWELVE_DATA_API_KEY, { redundant: false, minQuoteTtlSeconds: null }),
  finnhub: entry('finnhub', new FinnhubProvider(), { perMinute: env.FINNHUB_LIMIT_PER_MINUTE, perDay: env.FINNHUB_LIMIT_PER_DAY }, env.FINNHUB_API_KEY, { redundant: true, minQuoteTtlSeconds: null }),
  'alpha-vantage': entry('alpha-vantage', new AlphaVantageProvider(), { perMinute: env.ALPHAVANTAGE_LIMIT_PER_MINUTE, perDay: env.ALPHAVANTAGE_LIMIT_PER_DAY }, env.ALPHAVANTAGE_API_KEY, { redundant: false, minQuoteTtlSeconds: env.ALPHAVANTAGE_MIN_REFRESH_MINUTES * 60 }),
};

const ALIASES: Record<string, ProviderKey> = { 'twelve-data': 'twelve-data', twelvedata: 'twelve-data', twelve_data: 'twelve-data', finnhub: 'finnhub', 'alpha-vantage': 'alpha-vantage', alphavantage: 'alpha-vantage', alpha_vantage: 'alpha-vantage' };

/** Orden configurado (MARKET_DATA_PROVIDERS, o MARKET_DATA_PROVIDER por compatibilidad), sin duplicados ni claves desconocidas. */
export function configuredOrder(raw = env.MARKET_DATA_PROVIDERS || env.MARKET_DATA_PROVIDER): ProviderKey[] {
  const keys = raw.split(',').map((item) => ALIASES[item.trim().toLowerCase()]).filter((item): item is ProviderKey => Boolean(item));
  return [...new Set(keys.length ? keys : ['twelve-data' as ProviderKey])];
}

export interface ProviderChain {
  entries(): ProviderEntry[];
  byKey(key: string): ProviderEntry | undefined;
  byName(name: string): ProviderEntry | undefined;
}

/** Cadena activa: proveedores en el orden configurado que tienen API key. */
export function createProviderChain(registry: Record<string, ProviderEntry> = PROVIDERS, order: string[] = configuredOrder()): ProviderChain {
  const list = () => order.map((key) => registry[key]).filter((item): item is ProviderEntry => Boolean(item?.configured));
  return {
    entries: list,
    byKey: (key) => list().find((item) => item.key === key),
    byName: (name) => Object.values(registry).find((item) => item.name === name),
  };
}

export const providerChain = createProviderChain();

/** Instancia compartida de Twelve Data (con límite) para quien la use directamente (importaciones, asistente). */
/** Nombre legible para mensajes y UI. */
export const PROVIDER_LABELS: Record<string, string> = { 'twelve-data': 'Twelve Data', finnhub: 'Finnhub', 'alpha-vantage': 'Alpha Vantage', TWELVE_DATA: 'Twelve Data', FINNHUB: 'Finnhub', ALPHA_VANTAGE: 'Alpha Vantage' };

export const sharedTwelveData = PROVIDERS['twelve-data'].provider;

export function providerStatus() {
  return configuredOrder().map((key) => ({ key, name: PROVIDERS[key].name, configured: PROVIDERS[key].configured, ...PROVIDERS[key].limiter.status() }));
}
