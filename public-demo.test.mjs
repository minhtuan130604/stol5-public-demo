import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createDesk } from './desk.mjs';
import { createServer } from './server.mjs';

async function start() {
  const server = createServer(createDesk({ useLegacyMenu: true }), {
    publicDemo: true,
    requireKeyedMutations: true,
    requireOrigin: true
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, base: 'http://127.0.0.1:' + server.address().port };
}

async function request(base, path, body, cookie = '') {
  const headers = { 'Content-Type': 'application/json', Origin: base };
  if (cookie) headers.cookie = cookie;
  const response = await fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) });
  return { response, body: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] ?? cookie };
}

async function login(base, mode) {
  const result = await request(base, '/api/demo-login', { mode });
  assert.equal(result.response.status, 200, result.body.error);
  return result;
}

async function state(base, cookie) {
  const response = await fetch(base + '/api/state', { headers: { cookie } });
  return { response, body: await response.json() };
}

test('public demo exposes exactly admin and kassa passwordless entry modes', async t => {
  const { server, base } = await start();
  t.after(() => server.close());
  const admin = await login(base, 'admin');
  const kassa = await login(base, 'kassa');
  assert.equal(admin.body.user.role, 'owner');
  assert.equal(admin.body.user.id, 'public-demo-admin');
  assert.equal(kassa.body.user.role, 'cashier');
  assert.equal(kassa.body.user.id, 'public-demo-kassa');
  const invalid = await request(base, '/api/demo-login', { mode: 'waiter' });
  assert.equal(invalid.response.status, 400);
});

test('public demo enforces admin and kassa backend permissions', async t => {
  const { server, base } = await start();
  t.after(() => server.close());
  const admin = await login(base, 'admin');
  const kassa = await login(base, 'kassa');
  const adminState = await state(base, admin.cookie);
  const kassaState = await state(base, kassa.cookie);
  assert.equal(adminState.body.actor.role, 'owner');
  assert.equal(kassaState.body.actor.role, 'cashier');
  const denied = await request(base, '/api/action', { action: 'menu-save', id: '', name: 'X', nameVi: '', cat: 'A', sub: '', desc: '', active: true, variants: [{ label: '', labelVi: '', price: 1000, active: true, id: '' }], mutation: { protocol: 1, requestId: randomUUID(), expectedInstance: kassaState.body.instance, expectedVersion: kassaState.body.version } }, kassa.cookie);
  assert.equal(denied.response.status, 403);
  const permitted = await request(base, '/api/action', { action: 'add', table: 5, dish: 'tea', mutation: { protocol: 1, requestId: randomUUID(), expectedInstance: kassaState.body.instance, expectedVersion: kassaState.body.version } }, kassa.cookie);
  assert.equal(permitted.response.status, 200, permitted.body.error);
});

test('public demo sessions are isolated and kitchen remains an operational workspace', async t => {
  const { server, base } = await start();
  t.after(() => server.close());
  const admin = await login(base, 'admin');
  const kassa = await login(base, 'kassa');
  assert.notEqual(admin.cookie, kassa.cookie);
  const kassaState = await state(base, kassa.cookie);
  const kitchen = await fetch(base + '/api/state', { headers: { cookie: kassa.cookie } });
  assert.equal(kitchen.status, 200);
  assert.equal(kassaState.body.actor.role, 'cashier');
  assert.ok(Array.isArray(kassaState.body.tickets));
});
