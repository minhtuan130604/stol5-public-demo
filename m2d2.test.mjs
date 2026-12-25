import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createDesk } from './desk.mjs';
import { createServer } from './server.mjs';

const envelope = (state, action = 'add', values = {}) => ({
  action,
  ...values,
  mutation: { protocol: 1, requestId: randomUUID(), expectedInstance: state.instance, expectedVersion: state.version }
});

async function runningServer(options = {}) {
  const server = createServer(createDesk({ useLegacyMenu: true }), options).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, base: 'http://127.0.0.1:' + server.address().port };
}

async function post(base, path, body, actor = 'test') {
  const response = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Stol5-Actor': actor },
    body: JSON.stringify(body)
  });
  return { response, body: await response.json() };
}

test('M2-D2: exact applied request is reconciled read-only', async t => {
  const { server, base } = await runningServer({ unsafeTestOnly: true });
  t.after(() => server.close());
  const before = await (await fetch(base + '/api/state')).json();
  const mutation = envelope(before, 'add', { table: before.tables[0].id, dish: 'tea' });
  const applied = await post(base, '/api/action', mutation);
  assert.equal(applied.response.status, 200, applied.body.error);
  const afterMutation = applied.body;
  const status = await post(base, '/api/mutation-status', mutation);
  assert.equal(status.response.status, 200);
  assert.deepEqual(status.body, {
    status: 'APPLIED', requestId: mutation.mutation.requestId,
    appliedVersion: afterMutation.mutationAck.appliedVersion,
    instance: afterMutation.instance, revision: afterMutation.version
  });
  const afterStatus = await (await fetch(base + '/api/state')).json();
  assert.equal(afterStatus.version, afterMutation.version);
  assert.deepEqual(afterStatus.receipts, afterMutation.receipts);
  assert.deepEqual(afterStatus.tickets, afterMutation.tickets);
});

test('M2-D2: unknown, changed, invalid, foreign and unauthorized lookups fail closed', async t => {
  let actor = { id: 'actor-a', role: 'owner', refund: true, active: true };
  const auth = { current: () => actor, needsSetup: () => false };
  const desk = createDesk({ useLegacyMenu: true });
  const server = createServer(desk, { auth }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const mutation = envelope(desk.snapshot(), 'add', { table: desk.snapshot().tables[0].id, dish: 'tea' });
  const applied = await post(base, '/api/action', mutation, actor.id);
  assert.equal(applied.response.status, 200, applied.body.error);
  actor = { id: 'actor-b', role: 'owner', refund: true, active: true };
  const foreign = await post(base, '/api/mutation-status', mutation, actor.id);
  assert.equal(foreign.response.status, 200);
  assert.equal(foreign.body.status, 'UNKNOWN');
  assert.equal(foreign.body.requestId, undefined);
  actor = { id: 'actor-a', role: 'owner', refund: true, active: true };
  const changed = structuredClone(mutation);
  changed.table = 6;
  const conflict = await post(base, '/api/mutation-status', changed, actor.id);
  assert.equal(conflict.response.status, 200);
  assert.equal(conflict.body.status, 'CONFLICT');
  const invalid = await post(base, '/api/mutation-status', { action: 'add' }, actor.id);
  assert.equal(invalid.response.status, 400);
  assert.equal(invalid.body.code, 'INVALID_MUTATION');
  actor = { id: 'actor-a', role: 'waiter', refund: false, active: true };
  const denied = await post(base, '/api/mutation-status', { ...mutation, action: 'menu-edit' }, actor.id);
  assert.equal(denied.response.status, 403);
  const mismatch = await post(base, '/api/mutation-status', mutation, 'different-actor');
  assert.equal(mismatch.response.status, 409);
  assert.equal(mismatch.body.code, 'ACTOR_CHANGED');
});

test('M2-D2: missing request stays UNKNOWN after status lookup without persistence changes', async t => {
  const { server, base } = await runningServer({ unsafeTestOnly: true });
  t.after(() => server.close());
  const before = await (await fetch(base + '/api/state')).json();
  const missing = envelope(before, 'add', { dish: 'tea' });
  const result = await post(base, '/api/mutation-status', missing);
  assert.equal(result.response.status, 200);
  assert.equal(result.body.status, 'UNKNOWN');
  const after = await (await fetch(base + '/api/state')).json();
  assert.deepEqual(after, before);
});
