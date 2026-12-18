import axios, { type AxiosInstance } from 'axios';
import { z } from 'zod';
import { env } from '../../../shared/config/env.js';
import { MarketDataProviderError } from '../market-data.errors.js';
import type { HistoricalMarketPrice, MarketQuote, MarketSymbolSearchResult } from '../market-data.types.js';
import type { MarketDataProvider } from './market-data-provider.interface.js';

/**
 * Adaptador de Finnhub (SPEC-001 RF-02). En el plan gratuito cubre acciones de EE. UU. en tiempo real (60 llamadas/min);
 * otros mercados e históricos responden 403, que se traduce a PLAN_RESTRICTED para que la cadena siga con otro proveedor.
 */

const TIMEOUT_MS = 8_000;
const quoteSchema = z.object({ c: z.number(), d: z.number().nullable().optional(), dp: z.number().nullable().optional(), h: z.number().nullable().optional(), l: z.number().nullable().optional(), o: z.number().nullable().optional(), pc: z.number().nullable().optional(), t: z.number().nullable().optional() });
const searchSchema = z.object({ result: z.array(z.object({ description: z.string(), displaySymbol: z.string(), symbol: z.string(), type: z.string().default('') })).default([]) });
const candleSchema = z.object({ s: z.string(), c: z.array(z.number()).optional(), h: z.array(z.number()).optional(), l: z.array(z.number()).optional(), o: z.array(z.number()).optional(), t: z.array(z.number()).optional(), v: z.array(z.number()).optional() });

/** Sufijo de Finnhub → país y bolsa. Sin sufijo = EE. UU. */
const SUFFIX: Record<string, { country: string; exchange: string }> = {
  DE: { country: 'Germany', exchange: 'XETRA' }, F: { country: 'Germany', exchange: 'FRANKFURT' }, L: { country: 'United Kingdom', exchange: 'LSE' },
  PA: { country: 'France', exchange: 'EURONEXT PARIS' }, AS: { country: 'Netherlands', exchange: 'EURONEXT AMSTERDAM' }, MC: { country: 'Spain', exchange: 'BME' },
  MI: { country: 'Italy', exchange: 'MIL' }, WA: { country: 'Poland', exchange: 'GPW' }, SW: { country: 'Switzerland', exchange: 'SIX' }, TO: { country: 'Canada', exchange: 'TSX' },
};

const str = (value: number | null | undefined) => value == null ? null : String(value);

export class FinnhubProvider implements MarketDataProvider {
  readonly name = 'FINNHUB';
  private readonly client: AxiosInstance;

  constructor(client?: AxiosInstance, private readonly apiKey = env.FINNHUB_API_KEY) {
    this.client = client ?? axios.create({ baseURL: env.FINNHUB_BASE_URL, timeout: TIMEOUT_MS });
  }

  async getQuote(symbol: string): Promise<MarketQuote> {
    const parsed = quoteSchema.safeParse(await this.request('/quote', { symbol }));
    if (!parsed.success) throw new MarketDataProviderError('INCOMPLETE_PROVIDER_RESPONSE', 'Finnhub devolvió una cotización incompleta.', false);
    const value = parsed.data;
    // Finnhub responde ceros para símbolos que no conoce.
    if (!value.c && !value.t) throw new MarketDataProviderError('SYMBOL_NOT_FOUND', 'Finnhub no encontró el símbolo solicitado.', false);
    const suffix = symbol.includes('.') ? SUFFIX[symbol.split('.').pop()!.toUpperCase()] : undefined;
    return {
      symbol, name: '', exchange: suffix?.exchange ?? (symbol.includes('.') ? null : 'US'),
      currency: symbol.includes('.') ? '' : 'USD',
      price: String(value.c), openPrice: str(value.o), highPrice: str(value.h), lowPrice: str(value.l), previousClose: str(value.pc),
      change: str(value.d), percentChange: str(value.dp), marketStatus: 'UNKNOWN', provider: this.name,
      providerTimestamp: value.t ? new Date(value.t * 1_000) : null, fetchedAt: new Date(), isDelayed: false, delayMinutes: 0,
      rawResponse: value as Record<string, unknown>,
    };
  }

  async getQuotes(symbols: string[]): Promise<MarketQuote[]> {
    return Promise.all([...new Set(symbols)].map((symbol) => this.getQuote(symbol)));
  }

  async searchSymbols(query: string, outputSize = 20): Promise<MarketSymbolSearchResult[]> {
    const parsed = searchSchema.safeParse(await this.request('/search', { q: query }));
    if (!parsed.success) throw new MarketDataProviderError('INCOMPLETE_PROVIDER_RESPONSE', 'Finnhub devolvió una búsqueda incompleta.', false);
    return parsed.data.result.slice(0, outputSize).map((item) => {
      const suffixKey = item.symbol.includes('.') ? item.symbol.split('.').pop()!.toUpperCase() : null;
      const suffix = suffixKey ? SUFFIX[suffixKey] : undefined;
      return {
        symbol: item.symbol, name: item.description, exchange: suffix?.exchange ?? (suffixKey ? suffixKey : 'US'), micCode: null,
        country: suffix?.country ?? (suffixKey ? null : 'United States'), currency: suffixKey ? '' : 'USD', instrumentType: item.type,
      };
    });
  }

  async getHistoricalPrices(params: { symbol: string; interval: string; startDate: Date; endDate: Date }): Promise<HistoricalMarketPrice[]> {
    const resolution = ({ '1day': 'D', '1week': 'W', '1month': 'M', '1h': '60', '30min': '30', '15min': '15', '5min': '5', '1min': '1' } as Record<string, string>)[params.interval];
    if (!resolution) throw new MarketDataProviderError('PLAN_RESTRICTED', 'Finnhub no ofrece ese intervalo.', false);
    const parsed = candleSchema.safeParse(await this.request('/stock/candle', { symbol: params.symbol, resolution, from: String(Math.floor(params.startDate.getTime() / 1_000)), to: String(Math.floor(params.endDate.getTime() / 1_000)) }));
    if (!parsed.success) throw new MarketDataProviderError('INCOMPLETE_PROVIDER_RESPONSE', 'Finnhub devolvió un historial incompleto.', false);
    if (parsed.data.s !== 'ok' || !parsed.data.t?.length) return [];
    const fetchedAt = new Date();
    const data = parsed.data;
    return data.t!.map((time, index) => ({
      symbol: params.symbol, priceDatetime: new Date(time * 1_000), interval: params.interval, provider: this.name,
      openPrice: String(data.o?.[index] ?? data.c![index]), highPrice: String(data.h?.[index] ?? data.c![index]), lowPrice: String(data.l?.[index] ?? data.c![index]),
      closePrice: String(data.c![index]), volume: data.v?.[index] == null ? null : String(data.v[index]), currency: params.symbol.includes('.') ? '' : 'USD', fetchedAt,
    }));
  }

  private async request(path: string, params: Record<string, string>): Promise<unknown> {
    if (!this.apiKey) throw new MarketDataProviderError('PROVIDER_NOT_CONFIGURED', 'Finnhub no está configurado.', false);
    try {
      const response = await this.client.get(path, { params: { ...params, token: this.apiKey } });
      return response.data;
    } catch (error) {
      if (!axios.isAxiosError(error)) throw new MarketDataProviderError('PROVIDER_UNAVAILABLE', 'Finnhub no está disponible temporalmente.', true);
      const status = error.response?.status;
      if (error.code === 'ECONNABORTED' || error.code === 'ERR_CANCELED') throw new MarketDataProviderError('MARKET_DATA_TIMEOUT', 'Finnhub tardó demasiado en responder.', true);
      if (status === 401) throw new MarketDataProviderError('INVALID_PROVIDER_KEY', 'La API key de Finnhub no es válida.', false);
      if (status === 403) throw new MarketDataProviderError('PLAN_RESTRICTED', 'El plan gratuito de Finnhub no incluye ese mercado o dato.', false);
      if (status === 429) throw new MarketDataProviderError('RATE_LIMIT_EXCEEDED', 'Se alcanzó el límite de Finnhub.', true);
      throw new MarketDataProviderError('PROVIDER_UNAVAILABLE', 'Finnhub no está disponible temporalmente.', true);
    }
  }
}
