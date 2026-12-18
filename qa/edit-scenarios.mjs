import { session, chat, json } from './smoke.mjs';
const { token } = await session();
const show = (r) => { console.log('<<<', r.text.slice(0, 400)); for (const p of r.proposals) console.log('  propuesta', p.kind, JSON.stringify(p.kind === 'UPDATE' ? { antes: { precio: p.payload.antes.precio, monto: p.payload.antes.montoBruto }, despues: { precio: p.payload.despues.precio, monto: p.payload.despues.montoBruto } } : p.kind === 'REPLACE' ? { antes: p.payload.antes.cuenta, nueva: p.payload.nueva.cuenta.nombre, ticker: p.payload.nueva.activo?.ticker } : p.payload).slice(0, 300)); };
console.log('>>> la compra de MSFT fue a 405 dólares, no a 410,50');
let r = await chat(token, { text: 'la compra de MSFT fue a 405 dólares, no a 410,50' }, { quiet: true }); show(r);
const upd = r.proposals.find((p) => p.kind === 'UPDATE');
if (upd) { const c = await json('POST', `/assistant/proposals/${upd.id}/confirm`, token, {}); console.log('  confirm:', c.data.proposal.status, c.data.event.content); }
await new Promise((res) => setTimeout(res, 4000));
console.log('\n>>> esa compra de MSFT en realidad la hice en mi cuenta Hapi, muévela');
r = await chat(token, { conversationId: r.conversationId, text: 'esa compra de MSFT en realidad la hice en mi cuenta Hapi, muévela' }, { quiet: true }); show(r);
const rep = r.proposals.find((p) => p.kind === 'REPLACE');
if (rep) { const c = await json('POST', `/assistant/proposals/${rep.id}/confirm`, token, {}); console.log('  confirm:', c.data.proposal.status, c.data.event.content); }
const txs = (await json('GET', '/transactions?ticker=MSFT', token)).data;
console.log('MSFT en BD:', txs.map((t) => `${t.account.name} q=${t.quantity} p=${t.unitPrice} source=${t.source}`));
