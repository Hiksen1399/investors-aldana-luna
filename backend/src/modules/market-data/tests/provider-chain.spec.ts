import { Decimal } from '@prisma/client/runtime/library';
import { describe, expect, it, vi } from 'vitest';
import { MarketDataProviderError } from '../market-data.errors.js';
import { MarketDataService } from '../market-data.service.js';
import type { MarketQuote, MarketSymbolSearchResult } from '../market-data.types.js';
import { AlphaVantageProvider } from '../providers/alpha-vantage.provider.js';
import { FinnhubProvider } from '../providers/finnhub.provider.js';
import { configuredOrder, createProviderChain, type ProviderEntry } from '../providers/provider-registry.js';
import { CreditLimiter, RateLimitedProvider } from '../providers/rate-limited.provider.js';
import { AssetPriceResolver, hintsFor, rankResults } from '../services/asset-price-resolver.service.js';
import { calculateLivePositions } from '../services/portfolio-valuation.service.js';
import { normalizeProviderQuote } from '../services/quote-normalizer.js';

// Ninguna prueba consume créditos reales (SPEC-001 RNF-05): HTTP y proveedores simulados.
const http = (data: unknown) => ({ get: vi.fn().mockResolvedValue({ data }) }) as never;
const httpError = (status: number) => ({ get: vi.fn().mockRejectedValue(Object.assign(new Error('http'), { isAxiosError: true, response: { status } })) }) as never;

const quote = (provider: string, price: string, currency = 'USD'): MarketQuote => ({ symbol: 'X', name: '', exchange: null, currency, price, openPrice: null, highPrice: null, lowPrice: null, previousClose: null, change: '1', percentChange: '0.5', marketStatus: 'OPEN', provider, providerTimestamp: new Date(), fetchedAt: new Date(), isDelayed: false, delayMinutes: 0 });

function fakeProvider(name: string, behaviour: { quote?: (symbol: string) => MarketQuote; search?: MarketSymbolSearchResult[]; fail?: MarketDataProviderError }) {
  return {
    name,
    getQuote: vi.fn(async (symbol: string) => { if (behaviour.fail) throw behaviour.fail; return behaviour.quote ? behaviour.quote(symbol) : quote(name, '10'); }),
    getQuotes: vi.fn(), getHistoricalPrices: vi.fn(),
    searchSymbols: vi.fn(async () => behaviour.search ?? []),
  };
}
const entry = (key: string, provider: ReturnType<typeof fakeProvider>, extra: Partial<ProviderEntry> = {}): ProviderEntry => ({ key: key as never, name: provider.name, provider, limiter: new CreditLimiter(0, 0), configured: true, redundant: false, minQuoteTtlSeconds: null, ...extra });

describe('Adaptadores (RF-02)', () => {
  it('Alpha Vantage: GLOBAL_QUOTE con el formato real verificado', async () => {
    const provider = new AlphaVantageProvider(http({ 'Global Quote': { '01. symbol': 'SAP.DEX', '02. open': '200.1', '05. price': '201.50', '07. latest trading day': '2026-12-17', '08. previous close': '199.00', '09. change': '2.50', '10. change percent': '1.2563%' } }), 'key');
    const value = await provider.getQuote('SAP.DEX');
    expect(value).toMatchObject({ price: '201.50', percentChange: '1.2563', exchange: 'XETRA', isDelayed: true, provider: 'ALPHA_VANTAGE' });
  });

  it('Alpha Vantage: cuerpo vacío = símbolo no encontrado; mensaje de límite = RATE_LIMIT_EXCEEDED', async () => {
    await expect(new AlphaVantageProvider(http({ 'Global Quote': {} }), 'key').getQuote('NOPE')).rejects.toMatchObject({ code: 'SYMBOL_NOT_FOUND' });
    await expect(new AlphaVantageProvider(http({ Information: 'We have detected your API key and our standard API rate limit is 25 requests per day.' }), 'key').getQuote('IBM')).rejects.toMatchObject({ code: 'RATE_LIMIT_EXCEEDED' });
  });

  it('Alpha Vantage: el aviso de "1 request per second" (que menciona premium) es límite temporal, no falta de cobertura', async () => {
    const burst = 'Thank you for using Alpha Vantage! Please consider spreading out your free API requests more sparingly (1 request per second). You may subscribe to any of the premium plans at https://www.alphavantage.co/premium/ to lift the free key rate limit (25 requests per day).';
    await expect(new AlphaVantageProvider(http({ Information: burst }), 'key', 0).getQuote('VWCE.DEX')).rejects.toMatchObject({ code: 'RATE_LIMIT_EXCEEDED' });
    await expect(new AlphaVantageProvider(http({ Information: 'This is a premium endpoint. You may subscribe to any of the premium plans.' }), 'key', 0).getQuote('X')).rejects.toMatchObject({ code: 'PLAN_RESTRICTED' });
  });

  it('Alpha Vantage: espacia las llamadas (1 por segundo en el plan gratuito)', async () => {
    const client = http({ 'Global Quote': { '05. price': '10' } });
    const provider = new AlphaVantageProvider(client, 'key', 150);
    const start = Date.now();
    await Promise.all([provider.getQuote('A'), provider.getQuote('B')]);
    expect(Date.now() - start).toBeGreaterThanOrEqual(140);
  });

  it('Alpha Vantage: SYMBOL_SEARCH con moneda GBX de Londres', async () => {
    const provider = new AlphaVantageProvider(http({ bestMatches: [{ '1. symbol': 'TSCO.LON', '2. name': 'Tesco PLC', '3. type': 'Equity', '4. region': 'United Kingdom', '8. currency': 'GBX' }] }), 'key');
    expect(await provider.searchSymbols('tesco')).toEqual([expect.objectContaining({ symbol: 'TSCO.LON', country: 'United Kingdom', currency: 'GBX', exchange: 'LSE' })]);
  });

  it('Finnhub: cotización de EE. UU. y 403 (mercado no incluido) = PLAN_RESTRICTED', async () => {
    const value = await new FinnhubProvider(http({ c: 190.5, d: 1.2, dp: 0.63, h: 191, l: 188, o: 189, pc: 189.3, t: 1797600000 }), 'key').getQuote('NVDA');
    expect(value).toMatchObject({ price: '190.5', currency: 'USD', provider: 'FINNHUB' });
    await expect(new FinnhubProvider(httpError(403), 'key').getQuote('SAP.DE')).rejects.toMatchObject({ code: 'PLAN_RESTRICTED' });
    await expect(new FinnhubProvider(http({ c: 0, t: 0 }), 'key').getQuote('NOPE')).rejects.toMatchObject({ code: 'SYMBOL_NOT_FOUND' });
  });
});

describe('Limitador de créditos (RNF-03)', () => {
  it('respeta el límite por minuto y por día', () => {
    let now = Date.parse('2026-12-18T10:00:00Z');
    const limiter = new CreditLimiter(2, 3, () => now);
    expect(limiter.tryConsume()).toBe(true);
    expect(limiter.tryConsume()).toBe(true);
    expect(limiter.tryConsume()).toBe(false);
    now += 61_000;
    expect(limiter.tryConsume()).toBe(true);
    expect(limiter.tryConsume()).toBe(false); // cupo diario (3) agotado
    now = Date.parse('2026-12-19T00:00:01Z');
    expect(limiter.tryConsume()).toBe(true);
  });

  it('sin cupo, el proveedor envuelto responde RATE_LIMIT_EXCEEDED sin llamar al real', async () => {
    const inner = fakeProvider('TWELVE_DATA', {});
    const limited = new RateLimitedProvider(inner, new CreditLimiter(1, 0));
    await limited.getQuote('A');
    await expect(limited.getQuote('B')).rejects.toMatchObject({ code: 'RATE_LIMIT_EXCEEDED' });
    expect(inner.getQuote).toHaveBeenCalledTimes(1);
  });

  it('orden de la cadena: MARKET_DATA_PROVIDERS o la variable antigua', () => {
    expect(configuredOrder('twelve-data, finnhub ,alpha-vantage,desconocido')).toEqual(['twelve-data', 'finnhub', 'alpha-vantage']);
    expect(configuredOrder('twelve-data')).toEqual(['twelve-data']);
  });
});

describe('Cadena de cotización (RF-04, RF-05, RF-07)', () => {
  const asset = (mappings: Array<{ provider: string; providerSymbol: string; origin?: string }>) => ({
    id: 'asset-1', ticker: 'SAP', name: 'SAP SE', exchange: 'XETR', currencyCode: 'EUR', priceResolution: 'RESOLVED', priceResolvedAt: new Date(),
    providerSymbols: mappings.map((mapping, index) => ({ id: `m${index}`, active: true, origin: 'AUTO', quoteCurrency: null, validatedAt: new Date(), ...mapping })),
  });
  const repo = (value: ReturnType<typeof asset>) => ({
    findAccessibleAsset: vi.fn().mockResolvedValue(value), findAccessibleAssetById: vi.fn().mockResolvedValue(value),
    getLatestQuote: vi.fn().mockResolvedValue(null), deactivateMapping: vi.fn(), setResolution: vi.fn(),
    upsertLatestQuote: vi.fn(async (_id: string, currency: string, q: MarketQuote) => ({ assetId: 'asset-1', price: new Decimal(q.price), currencyCode: currency, previousClose: null, change: null, percentChange: null, marketStatus: q.marketStatus, provider: q.provider, providerTimestamp: q.providerTimestamp, fetchedAt: q.fetchedAt, isDelayed: q.isDelayed, delayMinutes: q.delayMinutes })),
  });
  const cache = { isFresh: () => false };

  it('fallback por cobertura: Twelve Data sin plan → Alpha Vantage; el mapeo caído se desactiva', async () => {
    const twelve = fakeProvider('TWELVE_DATA', { fail: new MarketDataProviderError('PLAN_RESTRICTED', 'Grow', false) });
    const alpha = fakeProvider('ALPHA_VANTAGE', { quote: () => quote('ALPHA_VANTAGE', '201.5', '') });
    const repository = repo(asset([{ provider: 'twelve-data', providerSymbol: 'SAP:XETR' }, { provider: 'alpha-vantage', providerSymbol: 'SAP.DEX' }]));
    const chain = createProviderChain({ 'twelve-data': entry('twelve-data', twelve), 'alpha-vantage': entry('alpha-vantage', alpha) }, ['twelve-data', 'alpha-vantage']);
    const result = await new MarketDataService(repository as never, chain, cache as never, { resolve: vi.fn() }).tryGetQuote('user-1', 'asset-1');
    expect(result).toMatchObject({ priceStatus: 'PRICED', quote: { price: 201.5, provider: 'ALPHA_VANTAGE', currency: 'EUR' } });
    expect(repository.deactivateMapping).toHaveBeenCalledWith('m0');
  });

  it('fallback por disponibilidad: límite agotado en el principal → secundario, sin desactivar', async () => {
    const twelve = fakeProvider('TWELVE_DATA', { fail: new MarketDataProviderError('RATE_LIMIT_EXCEEDED', 'límite', true) });
    const finnhub = fakeProvider('FINNHUB', { quote: () => quote('FINNHUB', '190') });
    const repository = repo(asset([{ provider: 'twelve-data', providerSymbol: 'NVDA:NASDAQ' }, { provider: 'finnhub', providerSymbol: 'NVDA' }]));
    const chain = createProviderChain({ 'twelve-data': entry('twelve-data', twelve), finnhub: entry('finnhub', finnhub) }, ['twelve-data', 'finnhub']);
    const result = await new MarketDataService(repository as never, chain, cache as never, { resolve: vi.fn() }).tryGetQuote('user-1', 'asset-1');
    expect(result.quote?.provider).toBe('FINNHUB');
    expect(repository.deactivateMapping).not.toHaveBeenCalled();
  });

  it('un mapeo MANUAL tiene prioridad sobre el orden de la cadena (RF-09)', async () => {
    const twelve = fakeProvider('TWELVE_DATA', {});
    const alpha = fakeProvider('ALPHA_VANTAGE', { quote: () => quote('ALPHA_VANTAGE', '5', 'EUR') });
    const repository = repo(asset([{ provider: 'twelve-data', providerSymbol: 'SAP:XETR' }, { provider: 'alpha-vantage', providerSymbol: 'SAP.DEX', origin: 'MANUAL' }]));
    const chain = createProviderChain({ 'twelve-data': entry('twelve-data', twelve), 'alpha-vantage': entry('alpha-vantage', alpha) }, ['twelve-data', 'alpha-vantage']);
    await new MarketDataService(repository as never, chain, cache as never, { resolve: vi.fn() }).tryGetQuote('user-1', 'asset-1');
    expect(alpha.getQuote).toHaveBeenCalledWith('SAP.DEX');
    expect(twelve.getQuote).not.toHaveBeenCalled();
  });

  it('sin proveedores y sin caché: UNSUPPORTED sin lanzar (CA-04)', async () => {
    const value = { ...asset([]), priceResolution: 'UNSUPPORTED' };
    const repository = repo(value as never);
    const chain = createProviderChain({}, []);
    const result = await new MarketDataService(repository as never, chain, cache as never, { resolve: vi.fn() }).tryGetQuote('user-1', 'asset-1');
    expect(result).toEqual({ assetId: 'asset-1', quote: null, priceStatus: 'UNSUPPORTED' });
  });
});

describe('Resolución validada (RF-03, RF-06)', () => {
  const searchSap: MarketSymbolSearchResult[] = [
    { symbol: 'SAP', name: 'SAP SE', exchange: 'NYSE', micCode: null, country: 'United States', currency: 'USD', instrumentType: 'Depositary Receipt' },
    { symbol: 'SAP', name: 'SAP SE', exchange: 'XETR', micCode: 'XETR', country: 'Germany', currency: 'EUR', instrumentType: 'Common Stock' },
  ];
  const sapAsset = { id: 'asset-1', ticker: 'SAP', name: 'SAP SE', currencyCode: 'EUR', exchange: null, providerSymbols: [{ id: 'src', provider: 'xtb', providerSymbol: 'SAP.DE', origin: 'LEGACY', active: true, validatedAt: null, exchangeCode: null, quoteCurrency: null }] };

  it('usa el sufijo de XTB para preferir la bolsa correcta (SAP.DE → XETRA, no NYSE)', () => {
    const hints = hintsFor(sapAsset);
    expect(hints.country).toBe('Germany');
    expect(rankResults('twelve-data', hints, searchSap)[0]?.providerSymbol).toBe('SAP:XETR');
  });

  it('solo guarda el mapeo si el proveedor COTIZA: Twelve Data encuentra pero su plan no cubre → Alpha Vantage', async () => {
    const twelve = fakeProvider('TWELVE_DATA', { search: searchSap, fail: new MarketDataProviderError('PLAN_RESTRICTED', 'Grow', false) });
    const alpha = fakeProvider('ALPHA_VANTAGE', { search: [{ symbol: 'SAP.DEX', name: 'SAP SE', exchange: 'XETRA', micCode: null, country: 'Germany', currency: 'EUR', instrumentType: 'Equity' }], quote: () => quote('ALPHA_VANTAGE', '201.5', '') });
    const repository = { findAssetForResolution: vi.fn().mockResolvedValue(sapAsset), saveMapping: vi.fn().mockResolvedValue({ id: 'new' }), upsertLatestQuote: vi.fn(), setResolution: vi.fn(), deactivateMapping: vi.fn() };
    const chain = createProviderChain({ 'twelve-data': entry('twelve-data', twelve), 'alpha-vantage': entry('alpha-vantage', alpha) }, ['twelve-data', 'alpha-vantage']);
    const outcome = await new AssetPriceResolver(repository as never, chain, { notifyAssetHolders: vi.fn() }).resolve('asset-1');
    expect(outcome).toBe('RESOLVED');
    expect(repository.saveMapping).toHaveBeenCalledTimes(1);
    expect(repository.saveMapping).toHaveBeenCalledWith('asset-1', 'alpha-vantage', expect.objectContaining({ providerSymbol: 'SAP.DEX', origin: 'AUTO', validatedAt: expect.any(Date) }));
    expect(repository.upsertLatestQuote).toHaveBeenCalledWith('asset-1', 'EUR', expect.objectContaining({ price: '201.5' }));
    expect(repository.setResolution).toHaveBeenCalledWith('asset-1', 'RESOLVED');
  });

  it('ningún proveedor lo cubre → UNSUPPORTED; si fue por límite → PENDING', async () => {
    const none = fakeProvider('TWELVE_DATA', { search: [] });
    const repository = { findAssetForResolution: vi.fn().mockResolvedValue({ ...sapAsset, providerSymbols: [] }), saveMapping: vi.fn(), upsertLatestQuote: vi.fn(), setResolution: vi.fn(), deactivateMapping: vi.fn() };
    const notifier = { notifyAssetHolders: vi.fn().mockResolvedValue(1) };
    expect(await new AssetPriceResolver(repository as never, createProviderChain({ 'twelve-data': entry('twelve-data', none) }, ['twelve-data']), notifier).resolve('asset-1')).toBe('UNSUPPORTED');
    // SPEC-003 RF-07 (a): avisa a quienes tienen el activo.
    expect(notifier.notifyAssetHolders).toHaveBeenCalledWith('asset-1', expect.objectContaining({ type: 'WARNING', link: '/app/dashboard' }));
    const limited = fakeProvider('TWELVE_DATA', { search: searchSap, fail: new MarketDataProviderError('RATE_LIMIT_EXCEEDED', 'x', true) });
    expect(await new AssetPriceResolver(repository as never, createProviderChain({ 'twelve-data': entry('twelve-data', limited) }, ['twelve-data']), { notifyAssetHolders: vi.fn() }).resolve('asset-1')).toBe('PENDING');
  });
});

describe('Moneda y valoración', () => {
  it('normaliza peniques de Londres (GBX) a libras (RNF-09)', () => {
    const value = normalizeProviderQuote({ ...quote('ALPHA_VANTAGE', '7520', ''), previousClose: '7500', change: '20' }, 'GBX', 'GBP');
    expect(value).toMatchObject({ currency: 'GBP', price: '75.2', previousClose: '75', change: '0.2' });
    expect(normalizeProviderQuote(quote('TWELVE_DATA', '310.5', 'GBp'), null, 'GBP')).toMatchObject({ currency: 'GBP', price: '3.105' });
  });

  it('una posición sin precio se valora al costo y no desaparece del resumen (CA-04)', async () => {
    const lot = { assetId: 'asset-1', remainingQuantity: new Decimal(3), unitCost: new Decimal(100), asset: { id: 'asset-1', ticker: 'VWCE', name: 'Vanguard FTSE All-World', currencyCode: 'EUR' }, purchaseTransaction: { exchangeRate: new Decimal(1) } };
    const [position] = await calculateLivePositions({ baseCurrency: 'USD', lots: [lot] as never, allocations: [], transactions: [], quotes: [], exchangeRate: async () => ({ rate: 1, stale: false }), unpriced: new Map([['asset-1', 'UNSUPPORTED']]) });
    expect(position).toMatchObject({ symbol: 'VWCE', priceStatus: 'UNSUPPORTED', marketValue: 300, unrealizedGain: 0, provider: null });
  });
});
