// SPEC-003 en vivo (usuario de QA ficticio): sesiones, cambio de contraseña y notificaciones.
import fs from 'node:fs';
import crypto from 'node:crypto';
const API = 'http://localhost:3000/api';
const credFile = new URL('./usuario-prueba.local.json', import.meta.url);
const cred = JSON.parse(fs.readFileSync(credFile, 'utf8'));
const check = (ok, label) => console.log(`${ok ? '✅' : '❌'} ${label}`);

async function login(password) {
  const res = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36' }, body: JSON.stringify({ email: cred.email, password }) });
  const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0];
  const body = await res.json().catch(() => ({}));
  return { status: res.status, token: body.accessToken, cookie };
}
const call = (s, method, path, body) => fetch(`${API}${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.token}`, Cookie: s.cookie }, body: body ? JSON.stringify(body) : undefined });

const a = await login(cred.password);
const b = await login(cred.password);
check(a.status === 200 && b.status === 200, 'dos sesiones abiertas (A y B)');

const sessions = (await (await call(a, 'GET', '/auth/sessions')).json()).data;
const current = sessions.filter((s) => s.current);
check(current.length === 1 && current[0].browser === 'Chrome' && current[0].device === 'Computador · Windows', `sesiones listadas: ${sessions.length}; actual marcada = ${current[0]?.browser} · ${current[0]?.device}`);

const wrong = await call(a, 'POST', '/auth/change-password', { currentPassword: 'incorrecta-123', newPassword: 'OtraClave-2026!' });
check(wrong.status === 400, `contraseña actual incorrecta → ${wrong.status} (${(await wrong.json()).error?.message})`);

const newPassword = `Qa-${crypto.randomBytes(9).toString('base64url')}7!`;
const changed = await call(a, 'POST', '/auth/change-password', { currentPassword: cred.password, newPassword });
const changedBody = await changed.json();
check(changed.status === 200, `cambio de contraseña → ${changed.status}: ${changedBody.data?.message} (cerradas: ${changedBody.data?.revokedSessions})`);
if (changed.status === 200) { cred.password = newPassword; fs.writeFileSync(credFile, JSON.stringify(cred, null, 2)); }

const refreshB = await fetch(`${API}/auth/refresh`, { method: 'POST', headers: { Cookie: b.cookie } });
const refreshA = await fetch(`${API}/auth/refresh`, { method: 'POST', headers: { Cookie: a.cookie } });
check(refreshB.status === 401 && refreshA.status === 200, `sesión B cerrada (refresh ${refreshB.status}); sesión A sigue activa (refresh ${refreshA.status})`);
a.cookie = (refreshA.headers.get('set-cookie') ?? '').split(';')[0] || a.cookie;
check((await login('Qa-contraseña-vieja-no')).status === 401 && (await login(newPassword)).status === 200, 'login con la nueva contraseña OK');

// Notificación: activo que ningún proveedor cotiza → UNSUPPORTED → aviso (RF-07 a).
const before = (await (await call(a, 'GET', '/notifications/unread-count')).json()).data.unread;
const accounts = (await (await call(a, 'GET', '/broker-accounts')).json()).data;
await call(a, 'POST', '/transactions', { accountId: accounts[0].id, type: 'TRADE', side: 'BUY', tradeAt: '2026-12-17T15:00:00Z', quantity: '1', unitPrice: '10', currencyCode: 'USD', asset: { ticker: 'QZXQ', name: 'Activo inexistente de prueba QA', type: 'STOCK' }, notes: 'QA SPEC-003' });
let after = before;
for (let i = 0; i < 15 && after === before; i++) { await new Promise((r) => setTimeout(r, 2000)); after = (await (await call(a, 'GET', '/notifications/unread-count')).json()).data.unread; }
const list = (await (await call(a, 'GET', '/notifications')).json()).data;
const note = list.find((n) => n.title.includes('QZXQ'));
check(Boolean(note) && after === before + 1, `notificación creada: "${note?.title}" → ${note?.link} (no leídas ${before} → ${after})`);
const read = (await (await call(a, 'POST', `/notifications/${note?.id}/read`)).json()).data.unread;
check(read === after - 1, `marcar como leída → no leídas ${read}`);
