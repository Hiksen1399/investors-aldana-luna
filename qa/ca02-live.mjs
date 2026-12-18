// SPEC-001 CA-02 en vivo: activo europeo no cubierto por el principal → Alpha Vantage. Usuario de QA ficticio.
import { session, json } from './smoke.mjs';
const { token } = await session();
const status = (await json('GET', '/market-data/providers', token)).data;
console.log('cadena:', status.map((p) => `${p.key}${p.configured ? '' : '(sin key)'}`).join(' → '));
const xtb = (await json('GET', '/broker-accounts', token)).data.find((a) => /xtb/i.test(a.broker.slug));
const tx = (await json('POST', '/transactions', token, { accountId: xtb.id, type: 'TRADE', side: 'BUY', tradeAt: '2026-12-16T15:00:00Z', quantity: '5', unitPrice: '130', currencyCode: 'EUR', asset: { ticker: 'VWCE', name: 'Vanguard FTSE All-World UCITS ETF', type: 'ETF', exchange: 'XETR' }, notes: 'QA SPEC-001 CA-02' })).data;
console.log('compra registrada:', tx.asset.ticker, tx.asset.id);
let mapping;
for (let i = 0; i < 12; i++) {
  await new Promise((r) => setTimeout(r, 3000));
  mapping = (await json('GET', `/market-data/assets/${tx.asset.id}/mapping`, token)).data;
  if (mapping.asset.priceResolution !== 'PENDING') break;
}
console.log('resolución:', mapping.asset.priceResolution);
for (const m of mapping.mappings) console.log(`  ${m.providerName}: ${m.providerSymbol} · ${m.origin} · validado=${Boolean(m.validatedAt)} · moneda=${m.quoteCurrency} · activo=${m.active}`);
const portfolio = (await json('GET', '/portfolios', token)).data[0];
const live = (await json('GET', `/portfolios/${portfolio.id}/live-summary`, token)).data;
const p = live.positions.find((x) => x.symbol === 'VWCE');
console.log(`dashboard: VWCE ${p.priceStatus} · ${p.provider} · precio=${p.currentPrice} ${p.currency} (original ${p.originalCurrency}) · retrasado=${p.isDelayed} · var=${p.percentChange}% · sin precio en el portafolio=${live.unpricedPositions}`);
console.log('cupo:', JSON.stringify((await json('GET', '/market-data/providers', token)).data.map((x) => ({ k: x.key, hoy: x.usedToday }))));
