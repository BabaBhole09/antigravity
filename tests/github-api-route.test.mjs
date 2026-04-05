import assert from 'node:assert/strict';
import test from 'node:test';

const BASE_URL = 'http://127.0.0.1:4789';

test('POST /api/github/validate requires token', async () => {
  const res = await fetch(`${BASE_URL}/api/github/validate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.ok, false);
  assert.equal(body.error, 'token is required');
});

test('GET /api/github/validate returns 404', async () => {
  const res = await fetch(`${BASE_URL}/api/github/validate`);
  assert.equal(res.status, 404);
  const body = await res.json();
  assert.equal(body.ok, false);
  assert.equal(body.error, 'Not found');
});

test('POST /api/github/app/install-token rejects invalid installationId', async () => {
  const res = await fetch(`${BASE_URL}/api/github/app/install-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ installationId: 'abc' }),
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.ok, false);
  assert.equal(body.error, 'installationId must be a positive integer');
});

test('POST /api/github/app/validate resolves owner+repo inputs', async () => {
  const res = await fetch(`${BASE_URL}/api/github/app/validate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ owner: 'BabaBhole09', repo: 'antigravity' }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.mode, 'app');
  assert.equal(Number.isInteger(body.installationId), true);
  assert.equal(body.installationId > 0, true);
});
