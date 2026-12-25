import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createDesk } from './desk.mjs';
import { createServer } from './server.mjs';

async function serverWith(options) {
  const server = createServer(createDesk({ useLegacyMenu: true }), options).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, base: 'http://127.0.0.1:' + server.address().port };
}

async function post(base, body, headers = {}) {
  const response = await fetch(base + '/api/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body)
  });
  return { response, body: await response.json() };
}

test('M3-B: unknown actions fail closed and security headers are emitted', async t => {
  const { server, base } = await serverWith({ unsafeTestOnly: true });
  t.after(() => server.close());
  const unknown = await post(base, { action: 'future-operation', table: 5 });
  assert.equal(unknown.response.status, 403);
  assert.equal(unknown.body.error, 'Недостаточно прав');
  assert.equal(unknown.response.headers.get('content-security-policy'), "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'");
  assert.equal(unknown.response.headers.get('x-frame-options'), 'DENY');
  assert.equal(unknown.response.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(unknown.response.headers.get('cross-origin-resource-policy'), 'same-origin');
});

test('M3-B: strict keyed mode rejects legacy mutation and accepts a valid envelope', async t => {
  const { server, base } = await serverWith({ unsafeTestOnly: true, requireKeyedMutations: true });
  t.after(() => server.close());
  const legacy = await post(base, { action: 'add', table: 5, dish: 'tea' });
  assert.equal(legacy.response.status, 428);
  assert.equal(legacy.body.code, 'KEYED_MUTATION_REQUIRED');
  const state = await (await fetch(base + '/api/state')).json();
  const keyed = await post(base, {
    action: 'add', table: 5, dish: 'tea',
    mutation: { protocol: 1, requestId: crypto.randomUUID(), expectedInstance: state.instance, expectedVersion: state.version }
  });
  assert.equal(keyed.response.status, 200, keyed.body.error);
  assert.equal(keyed.body.mutationAck.replayed, false);
});

test('M3-B: strict origin mode rejects missing and foreign origins, accepts same-origin', async t => {
  const { server, base } = await serverWith({ unsafeTestOnly: true, requireOrigin: true });
  t.after(() => server.close());
  const missing = await post(base, { action: 'add', table: 5, dish: 'tea' });
  assert.equal(missing.response.status, 403);
  assert.equal(missing.body.code, 'ORIGIN_REQUIRED');
  const foreign = await post(base, { action: 'add', table: 5, dish: 'tea' }, { Origin: 'https://evil.example' });
  assert.equal(foreign.response.status, 403);
  const host = new URL(base).host;
  const same = await post(base, { action: 'add', table: 5, dish: 'tea' }, { Origin: 'http://' + host });
  assert.equal(same.response.status, 200, same.body.error);
});
