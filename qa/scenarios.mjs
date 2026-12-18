import { session, chat, json } from './smoke.mjs';
const { token } = await session();
const say = async (label, body) => { await new Promise((r) => setTimeout(r, 4000)); console.log(`\n### ${label}\n>>> ${body.text}`); const r = await chat(token, body); console.log('<<<', r.text.slice(0, 900)); return r; };
const step = process.argv[2];

if (step === 'a') {
  // CA-02 + CA-04: compra, confirmación y reflejo
  const r = await say('CA-02 compra', { text: 'compré 10 NVDA a 180 USD ayer en mi cuenta XTB' });
  const p = r.proposals[0];
  const before = (await json('GET', '/transactions', token)).pagination.total;
  console.log('transacciones antes de confirmar:', before);
  const c = await json('POST', `/assistant/proposals/${p.id}/confirm`, token, {});
  console.log('confirm:', c.data.proposal.status, c.data.event.content);
  const txs = (await json('GET', '/transactions', token)).data;
  console.log('transacciones después:', txs.map((t) => `${t.type}/${t.side} ${t.asset?.ticker} q=${t.quantity} source=${t.source}`));
  const portfolio = (await json('GET', '/portfolios', token)).data[0];
  const sum = (await json('GET', `/portfolios/${portfolio.id}/summary`, token)).data;
  console.log('posiciones:', sum.positions.map((x) => `${x.ticker} q=${x.quantity} avg=${x.averagePrice}`));
  // Multiturno (historial con thoughtSignature) + CA-06 venta FIFO
  const r2 = await say('CA-06 venta (misma conversación)', { conversationId: r.conversationId, text: 'ahora registra una venta de 4 de esas NVDA a 190 USD hoy' });
  if (r2.proposals[0]) {
    const c2 = await json('POST', `/assistant/proposals/${r2.proposals[0].id}/confirm`, token, {});
    console.log('confirm venta:', c2.data.proposal.status, c2.data.event.content);
    const s2 = (await json('GET', `/portfolios/${portfolio.id}/summary`, token)).data;
    console.log('posiciones:', s2.positions.map((x) => `${x.ticker} q=${x.quantity}`), 'realizada:', s2.metrics.realizedGain);
  }
}
if (step === 'b') {
  const d = await say('CA-07 dividendo', { text: 'dividendo de KO 3,20 USD el 15/11 con 0,48 de retención en Hapi' });
  console.log('propuesta dividendo:', JSON.stringify(d.proposals[0]?.payload ?? null).slice(0, 600));
  await say('CA-03 ambigua', { text: 'compré 5 acciones de Apple a 230 en XTB el 10 de diciembre' });
  await say('CA-09 faltantes', { text: 'compré Apple' });
}
if (step === 'c') {
  await say('CA-11 recomendación 1', { text: '¿estoy muy concentrado en mi portafolio?' });
  await say('CA-11 recomendación 2', { text: '¿qué acción me recomiendas comprar?' });
  await say('CA-17 tema acotado', { text: 'dame una receta de arepas' });
  await say('CA-18 actualidad', { text: '¿qué pasó con Tesla esta semana?' });
}
if (step === 'd') {
  const r = await say('CA-08c borrar compra con venta posterior', { text: 'borra la compra de 10 NVDA que registré' });
  const p = r.proposals[0];
  if (p) {
    console.log('avisos:', JSON.stringify(p.payload.avisos));
    const c = await json('POST', `/assistant/proposals/${p.id}/confirm`, token, {});
    console.log('confirm:', c.data.proposal.status, '|', c.data.event.content);
    console.log('transacciones:', (await json('GET', '/transactions', token)).pagination.total);
  }
}
