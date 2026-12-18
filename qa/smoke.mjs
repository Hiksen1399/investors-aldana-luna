// Prueba de humo del asistente con un usuario FICTICIO (SPEC-002, medida D-08).
import fs from 'node:fs';
import crypto from 'node:crypto';
const API = 'http://localhost:3000/api';
const credFile = new URL('./usuario-prueba.local.json', import.meta.url);

async function json(method, path, token, body) {
  const res = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${text.slice(0, 300)}`);
  return data;
}

export async function session() {
  if (fs.existsSync(credFile)) {
    const cred = JSON.parse(fs.readFileSync(credFile, 'utf8'));
    const login = await json('POST', '/auth/login', null, { email: cred.email, password: cred.password });
    return { token: login.accessToken, cred };
  }
  const cred = { email: `qa.asistente.${Date.now()}@example.com`, password: `Qa-${crypto.randomBytes(9).toString('base64url')}9!`, fullName: 'Laura Prueba' };
  const reg = await json('POST', '/auth/register', null, { fullName: cred.fullName, email: cred.email, password: cred.password, timezone: 'America/Bogota' });
  const token = reg.accessToken;
  const brokers = (await json('GET', '/reference/brokers', token)).data;
  const portfolio = (await json('GET', '/portfolios', token)).data[0];
  const xtb = brokers.find((b) => /xtb/i.test(b.slug)); const hapi = brokers.find((b) => /hapi/i.test(b.slug));
  await json('POST', '/broker-accounts', token, { portfolioId: portfolio.id, brokerId: xtb.id, name: 'XTB Principal', currencyCode: 'USD', autoImportEnabled: false });
  await json('POST', '/broker-accounts', token, { portfolioId: portfolio.id, brokerId: hapi.id, name: 'Hapi Inversiones', currencyCode: 'USD', autoImportEnabled: false });
  fs.writeFileSync(credFile, JSON.stringify(cred, null, 2));
  return { token, cred };
}

export async function chat(token, body, { quiet = false } = {}) {
  const res = await fetch(API + '/assistant/chat', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`chat → ${res.status} ${await res.text()}`);
  const events = []; let text = ''; let buffer = '';
  const decoder = new TextDecoder();
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let index;
    while ((index = buffer.indexOf('\n\n')) >= 0) {
      const raw = buffer.slice(0, index); buffer = buffer.slice(index + 2);
      const event = /^event: (.+)$/m.exec(raw)?.[1]; const data = /^data: (.+)$/m.exec(raw)?.[1];
      if (!event) continue;
      const parsed = JSON.parse(data);
      events.push({ event, data: parsed });
      if (event === 'delta') text += parsed.text;
      else if (!quiet) console.log(`  [${event}]`, event === 'proposal' ? JSON.stringify({ id: parsed.id, kind: parsed.kind, payload: parsed.payload }).slice(0, 900) : JSON.stringify(parsed).slice(0, 300));
    }
  }
  return { events, text, conversationId: events.find((e) => e.event === 'conversation')?.data.id, proposals: events.filter((e) => e.event === 'proposal').map((e) => e.data) };
}

export { json };

if (process.argv[2] === 'run') {
  const { token } = await session();
  console.log('status:', JSON.stringify((await json('GET', '/assistant/status', token)).data).slice(0, 300));
  for (const text of process.argv.slice(3)) {
    console.log(`\n>>> ${text}`);
    const r = await chat(token, { text });
    console.log('<<<', r.text);
  }
}
