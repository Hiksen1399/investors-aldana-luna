// SPEC-001 · D-01: prueba de cobertura de proveedores de precios (spike).
// Uso:  node qa/spike-proveedores.mjs [archivo-activos.json]
// Lee las API keys de backend/.env (TWELVE_DATA_API_KEY y, si existen, FINNHUB_API_KEY, ALPHAVANTAGE_API_KEY, EODHD_API_KEY).
// Respeta los límites gratuitos: Twelve Data 8 créditos/min; Alpha Vantage 25/día; EODHD 20/día.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const envText = fs.readFileSync(path.join(here, '../backend/.env'), 'utf8');
const env = Object.fromEntries(envText.split(/\r?\n/).filter((line) => /^[A-Z_]+=/.test(line)).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]));

// Muestra representativa: Hapi (EE. UU.) y XTB (sufijo de país, bolsas europeas). Se reemplaza con la lista real del usuario.
const DEFAULT_ASSETS = [
  { xtb: 'AAPL.US', ticker: 'AAPL', country: 'United States', currency: 'USD', name: 'Apple' },
  { xtb: 'NVDA.US', ticker: 'NVDA', country: 'United States', currency: 'USD', name: 'NVIDIA' },
  { xtb: 'KO.US', ticker: 'KO', country: 'United States', currency: 'USD', name: 'Coca-Cola' },
  { xtb: 'VOO.US', ticker: 'VOO', country: 'United States', currency: 'USD', name: 'Vanguard S&P 500 ETF' },
  { xtb: 'QQQ.US', ticker: 'QQQ', country: 'United States', currency: 'USD', name: 'Invesco QQQ' },
  { xtb: 'SAP.DE', ticker: 'SAP', country: 'Germany', currency: 'EUR', name: 'SAP SE' },
  { xtb: 'VWCE.DE', ticker: 'VWCE', country: 'Germany', currency: 'EUR', name: 'Vanguard FTSE All-World UCITS ETF' },
  { xtb: 'EUNL.DE', ticker: 'EUNL', country: 'Germany', currency: 'EUR', name: 'iShares Core MSCI World UCITS ETF' },
  { xtb: 'CSPX.UK', ticker: 'CSPX', country: 'United Kingdom', currency: 'USD', name: 'iShares Core S&P 500 UCITS ETF' },
  { xtb: 'VUSA.UK', ticker: 'VUSA', country: 'United Kingdom', currency: 'GBP', name: 'Vanguard S&P 500 UCITS ETF' },
  { xtb: 'ASML.NL', ticker: 'ASML', country: 'Netherlands', currency: 'EUR', name: 'ASML Holding' },
  { xtb: 'MC.FR', ticker: 'MC', country: 'France', currency: 'EUR', name: 'LVMH' },
  { xtb: 'ITX.ES', ticker: 'ITX', country: 'Spain', currency: 'EUR', name: 'Inditex' },
  { xtb: 'ENI.IT', ticker: 'ENI', country: 'Italy', currency: 'EUR', name: 'Eni' },
  { xtb: 'CDR.PL', ticker: 'CDR', country: 'Poland', currency: 'PLN', name: 'CD Projekt' },
];
const assets = process.argv[2] ? JSON.parse(fs.readFileSync(process.argv[2], 'utf8')) : DEFAULT_ASSETS;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];

// ── Twelve Data ── 1 crédito por búsqueda y 1 por cotización; 8 créditos/min → una llamada cada 8 s.
async function twelve(pathname, params) {
  const url = new URL(`https://api.twelvedata.com${pathname}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const response = await fetch(url, { headers: { Authorization: `apikey ${env.TWELVE_DATA_API_KEY}` } });
  await sleep(8_000);
  return response.json();
}

for (const asset of assets) {
  const row = { activo: `${asset.xtb} · ${asset.name}`, twelveData: '—', detalle: '' };
  try {
    const search = await twelve('/symbol_search', { symbol: asset.ticker, outputsize: '30' });
    const match = (search.data ?? []).find((item) => item.symbol.toUpperCase() === asset.ticker && item.country === asset.country);
    if (!match) {
      row.twelveData = '❌ no encontrado';
      row.detalle = `búsqueda sin ${asset.country}`;
    } else {
      const quote = await twelve('/quote', { symbol: `${match.symbol}:${match.exchange}` });
      if (quote.status === 'error' || quote.code) {
        row.twelveData = '❌ sin acceso';
        row.detalle = `${match.symbol}:${match.exchange} → ${String(quote.message ?? quote.code).slice(0, 110)}`;
      } else {
        row.twelveData = '✅';
        row.detalle = `${match.symbol}:${match.exchange} ${quote.close} ${quote.currency ?? match.currency} · mercado ${quote.is_market_open ? 'abierto' : 'cerrado'}`;
      }
    }
  } catch (error) {
    row.twelveData = '⚠️ error';
    row.detalle = String(error.message).slice(0, 100);
  }

  // ── Candidatos (solo si el usuario agregó su key) ──
  const suffix = { 'United States': '', Germany: '.DEX', 'United Kingdom': '.LON', Netherlands: '.AMS', France: '.PAR', Spain: '.MCE', Italy: '.MIL', Poland: '.WAR' }[asset.country] ?? '';
  if (env.ALPHAVANTAGE_API_KEY) {
    try {
      const response = await fetch(`https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=${asset.ticker}${suffix}&apikey=${env.ALPHAVANTAGE_API_KEY}`);
      const data = await response.json();
      row.alphaVantage = data['Global Quote']?.['05. price'] ? `✅ ${data['Global Quote']['05. price']} (${data['Global Quote']['07. latest trading day']})` : `❌ ${String(data.Note ?? data.Information ?? 'sin dato').slice(0, 60)}`;
      await sleep(13_000);
    } catch (error) { row.alphaVantage = `⚠️ ${error.message}`; }
  }
  const eodSuffix = { 'United States': '.US', Germany: '.XETRA', 'United Kingdom': '.LSE', Netherlands: '.AS', France: '.PA', Spain: '.MC', Italy: '.MI', Poland: '.WAR' }[asset.country];
  if (env.EODHD_API_KEY && eodSuffix) {
    try {
      const response = await fetch(`https://eodhd.com/api/real-time/${asset.ticker}${eodSuffix}?api_token=${env.EODHD_API_KEY}&fmt=json`);
      const data = await response.json().catch(() => null);
      row.eodhd = data?.close && data.close !== 'NA' ? `✅ ${data.close}` : `❌ ${response.status}`;
    } catch (error) { row.eodhd = `⚠️ ${error.message}`; }
  }
  if (env.FINNHUB_API_KEY) {
    try {
      const response = await fetch(`https://finnhub.io/api/v1/quote?symbol=${asset.country === 'United States' ? asset.ticker : asset.xtb}&token=${env.FINNHUB_API_KEY}`);
      const data = await response.json().catch(() => null);
      row.finnhub = data?.c ? `✅ ${data.c}` : `❌ ${response.status} ${String(data?.error ?? '').slice(0, 50)}`;
    } catch (error) { row.finnhub = `⚠️ ${error.message}`; }
  }

  results.push(row);
  console.log(`${row.twelveData.padEnd(16)} ${row.activo.padEnd(48)} ${row.detalle}${row.alphaVantage ? ` | AV ${row.alphaVantage}` : ''}${row.eodhd ? ` | EODHD ${row.eodhd}` : ''}${row.finnhub ? ` | Finnhub ${row.finnhub}` : ''}`);
}

fs.writeFileSync(path.join(here, 'spike-proveedores.resultado.json'), JSON.stringify({ fecha: new Date().toISOString(), results }, null, 2));
const covered = results.filter((row) => row.twelveData.startsWith('✅')).length;
console.log(`\nTwelve Data (plan actual) cubre ${covered}/${results.length} activos.`);
