import crypto from 'node:crypto';
import { session, json } from './smoke.mjs';
const API = 'http://localhost:3000/api';
const { token: tokenA } = await session();
const convA = (await json('GET', '/assistant/conversations', tokenA)).data[0];
const detailA = (await json('GET', `/assistant/conversations/${convA.id}`, tokenA)).data;
const proposalA = detailA.proposals[0];
const portfolioA = (await json('GET', '/portfolios', tokenA)).data[0];
// Usuario B ficticio (no se guarda: se descarta al terminar la prueba)
const reg = await json('POST', '/auth/register', null, { fullName: 'Usuario B', email: `qa.b.${Date.now()}@example.com`, password: `Qa-${crypto.randomBytes(9).toString('base64url')}9!`, timezone: 'America/Bogota' });
const tokenB = reg.accessToken;
const call = async (method, path, body) => { const r = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` }, body: body ? JSON.stringify(body) : undefined }); return r.status; };
console.log('B lista conversaciones de A:', (await json('GET', '/assistant/conversations', tokenB)).data.length, '(esperado 0)');
console.log('B abre conversación de A →', await call('GET', `/assistant/conversations/${convA.id}`), '(esperado 404)');
console.log('B borra conversación de A →', await call('DELETE', `/assistant/conversations/${convA.id}`), '(esperado 404)');
if (proposalA) console.log('B confirma propuesta de A →', await call('POST', `/assistant/proposals/${proposalA.id}/confirm`, {}), '(esperado 404)');
console.log('B lee resumen del portafolio de A →', await call('GET', `/portfolios/${portfolioA.id}/summary`), '(esperado 404)');
console.log('B chatea en la conversación de A →', await call('POST', '/assistant/chat', { conversationId: convA.id, text: 'hola' }), '(esperado 404)');
console.log('Sin token →', (await fetch(API + '/assistant/status')).status, '(esperado 401)');
