import axios, { type AxiosInstance } from 'axios';
import { env } from '../../../shared/config/env.js';
import { MarketDataProviderError } from '../market-data.errors.js';
import type { HistoricalMarketPrice, MarketQuote, MarketSymbolSearchResult } from '../market-data.types.js';
import type { MarketDataProvider } from './market-data-provider.interface.js';

/**
 * Adaptador de Alpha Vantage (SPEC-001 RF-02, D-01). En el plan gratuito cubre bolsas internacionales con sufijo
 * (SAP.DEX, TSCO.LON) pero con precio del último cierre/retrasado y solo 25 llamadas al día.
 * Formatos verificados con la key de demostración (GLOBAL_QUOTE, SYMBOL_SEARCH) el 2026-12-18.
 */

const TIMEOUT_MS = 8_000;
/** El plan gratuito exige como máximo 1 llamada por segundo; se espacian de forma automática. */
const MIN_GAP_MS = 1_200;
type Json = Record<string, unknown>;

/** Sufijo de Alpha Vantage → país y bolsa. */
const SUFFIX: Record<string, { country: string; exchange: string }> = {
  DEX: { country: 'Germany', exchange: 'XETRA' }, FRK: { country: 'Germany', exchange: 'FRANKFURT' }, LON: { country: 'United Kingdom', exchange: 'LSE' },
  PAR: { country: 'France', exchange: 'EURONEXT PARIS' }, AMS: { country: 'Netherlands', exchange: 'EURONEXT AMSTERDAM' }, BRU: { country: 'Belgium', exchange: 'EURONEXT BRUSSELS' },
  LIS: { country: 'Portugal', exchange: 'EURONEXT LISBON' }, MIL: { country: 'Italy', exchange: 'MIL' }, MCE: { country: 'Spain', exchange: 'BME' }, WAR: { country: 'Poland', exchange: 'GPW' },
  TRT: { country: 'Canada', exchange: 'TSX' }, SWX: { country: 'Switzerland', exchange: 'SIX' },
};

const num = (value: unknown) => {
  if (value == null || value === '' || value === 'None') return null;
  const clean = String(value).replace('%', '').trim();
  return Number.isFinite(Number(clean)) ? clean : null;
};

export class AlphaVantageProvider implements MarketDataProvider {
  readonly name = 'ALPHA_VANTAGE';
  private readonly client: AxiosInstance;
  private queue: Promise<unknown> = Promise.resolve();
  private lastCallAt = 0;

  constructor(client?: AxiosInstance, private readonly apiKey = env.ALPHAVANTAGE_API_KEY, private readonly minGapMs = MIN_GAP_MS) {
    this.client = client ?? axios.create({ baseURL: env.ALPHAVANTAGE_BASE_URL, timeout: TIMEOUT_MS });
  }

  async getQuote(symbol: string): Promise<MarketQuote> {
    const data = await this.request({ function: 'GLOBAL_QUOTE', symbol });
    const quote = (data['Global Quote'] ?? {}) as Json;
    const price = num(quote['05. price']);
    if (!price) throw new MarketDataProviderError('SYMBOL_NOT_FOUND', 'Alpha Vantage no encontró el símbolo solicitado.', false);
    const suffix = SUFFIX[symbol.split('.').pop()!.toUpperCase()];
    const day = typeof quote['07. latest trading day'] === 'string' ? new Date(`${quote['07. latest trading day']}T00:00:00Z`) : null;
    return {
      symbol: String(quote['01. symbol'] ?? symbol), name: '', exchange: suffix?.exchange ?? (symbol.includes('.') ? null : 'US'),
      currency: '', price, openPrice: num(quote['02. open']), highPrice: num(quote['03. high']), lowPrice: num(quote['04. low']),
      previousClose: num(quote['08. previous close']), change: num(quote['09. change']), percentChange: num(quote['10. change percent']),
      marketStatus: 'UNKNOWN', provider: this.name, providerTimestamp: day && !Number.isNaN(day.getTime()) ? day : null,
      fetchedAt: new Date(), isDelayed: true, delayMinutes: null, rawResponse: quote,
    };
  }

  async getQuotes(symbols: string[]): Promise<MarketQuote[]> {
    const quotes: MarketQuote[] = [];
    for (const symbol of new Set(symbols)) quotes.push(await this.getQuote(symbol));
    return quotes;
  }

  async searchSymbols(query: string, outputSize = 20): Promise<MarketSymbolSearchResult[]> {
    const data = await this.request({ function: 'SYMBOL_SEARCH', keywords: query });
    const matches = Array.isArray(data['bestMatches']) ? data['bestMatches'] as Json[] : [];
    return matches.slice(0, outputSize).map((item) => {
      const symbol = String(item['1. symbol'] ?? '');
      const suffix = symbol.includes('.') ? SUFFIX[symbol.split('.').pop()!.toUpperCase()] : undefined;
      const region = String(item['4. region'] ?? '');
      return {
        symbol, name: String(item['2. name'] ?? ''), exchange: suffix?.exchange ?? (region === 'United States' ? 'US' : region || null), micCode: null,
        country: suffix?.country ?? (region || null), currency: String(item['8. currency'] ?? ''), instrumentType: String(item['3. type'] ?? ''),
      };
    });
  }

  async getHistoricalPrices(params: { symbol: string; interval: string; startDate: Date; endDate: Date }): Promise<HistoricalMarketPrice[]> {
    if (params.interval !== '1day') throw new MarketDataProviderError('PLAN_RESTRICTED', 'Alpha Vantage gratuito solo ofrece historial diario.', false);
    const days = (Date.now() - params.startDate.getTime()) / 86_400_000;
    const data = await this.request({ function: 'TIME_SERIES_DAILY', symbol: params.symbol, outputsize: days > 140 ? 'full' : 'compact' });
    const series = (data['Time Series (Daily)'] ?? {}) as Record<string, Json>;
    const fetchedAt = new Date();
    return Object.entries(series)
      .map(([date, value]) => ({ date: new Date(`${date}T00:00:00Z`), value }))
      .filter(({ date }) => date >= params.startDate && date <= params.endDate)
      .sort((a, b) => a.date.getTime() - b.date.getTime())
      .map(({ date, value }) => ({
        symbol: params.symbol, priceDatetime: date, interval: '1day', provider: this.name,
        openPrice: num(value['1. open']) ?? '0', highPrice: num(value['2. high']) ?? '0', lowPrice: num(value['3. low']) ?? '0', closePrice: num(value['4. close']) ?? '0',
        volume: num(value['5. volume']), currency: '', fetchedAt,
      }));
  }

  async getExchangeRate(base: string, quote: string) {
    const data = await this.request({ function: 'CURRENCY_EXCHANGE_RATE', from_currency: base, to_currency: quote });
    const value = (data['Realtime Currency Exchange Rate'] ?? {}) as Json;
    const rate = num(value['5. Exchange Rate']);
    if (!rate) throw new MarketDataProviderError('SYMBOL_NOT_FOUND', 'Alpha Vantage no tiene ese tipo de cambio.', false);
    const at = new Date(`${String(value['6. Last Refreshed'] ?? '').replace(' ', 'T')}Z`);
    return { rate, at: Number.isNaN(at.getTime()) ? new Date() : at };
  }

  /** Serializa las llamadas y respeta la separación mínima entre ellas. */
  private request(params: Record<string, string>): Promise<Json> {
    const run = this.queue.then(async () => {
      const wait = this.lastCallAt + this.minGapMs - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      try { return await this.send(params); } finally { this.lastCallAt = Date.now(); }
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async send(params: Record<string, string>): Promise<Json> {
    if (!this.apiKey) throw new MarketDataProviderError('PROVIDER_NOT_CONFIGURED', 'Alpha Vantage no está configurado.', false);
    let data: Json;
    try {
      data = (await this.client.get('/query', { params: { ...params, apikey: this.apiKey } })).data as Json;
    } catch (error) {
      if (axios.isAxiosError(error) && (error.code === 'ECONNABORTED' || error.code === 'ERR_CANCELED')) throw new MarketDataProviderError('MARKET_DATA_TIMEOUT', 'Alpha Vantage tardó demasiado en responder.', true);
      throw new MarketDataProviderError('PROVIDER_UNAVAILABLE', 'Alpha Vantage no está disponible temporalmente.', true);
    }
    // Alpha Vantage responde 200 con mensajes en el cuerpo.
    const message = String(data['Error Message'] ?? data['Information'] ?? data['Note'] ?? '');
    if (message) {
      const lower = message.toLowerCase();
      if (lower.includes('apikey') && lower.includes('invalid')) throw new MarketDataProviderError('INVALID_PROVIDER_KEY', 'La API key de Alpha Vantage no es válida.', false);
      // Los avisos de límite también mencionan "premium" (para venderlo): se evalúan ANTES que la restricción de plan.
      if (lower.includes('rate limit') || lower.includes('requests per') || lower.includes('request per second') || lower.includes('spreading out') || lower.includes('call frequency') || lower.includes('demo')) throw new MarketDataProviderError('RATE_LIMIT_EXCEEDED', 'Se alcanzó el límite de Alpha Vantage.', true);
      if (lower.includes('premium endpoint') || lower.includes('premium feature') || lower.includes('premium plan')) throw new MarketDataProviderError('PLAN_RESTRICTED', 'Ese dato es premium en Alpha Vantage.', false);
      if (data['Error Message']) throw new MarketDataProviderError('SYMBOL_NOT_FOUND', 'Alpha Vantage no reconoce ese símbolo.', false);
    }
    return data;
  }
}
