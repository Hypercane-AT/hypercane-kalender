import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { clientKey, matchesCode, open, seal } from '../lib/server.mjs';

process.env.APP_SESSION_SECRET = randomBytes(32).toString('hex');

test('Anmelde-Challenge ist authentifiziert und gegen Änderungen geschützt', () => {
  const payload = { code: '003261', user: 'test', revision: '2026-12-08' };
  const cookie = seal(payload);
  assert.deepEqual(open(cookie), payload);
  assert.ok(!cookie.includes(payload.code));
  assert.equal(open((cookie[0] === 'A' ? 'B' : 'A') + cookie.slice(1)), null);
  assert.equal(matchesCode('003261', payload.code), true);
  assert.equal(matchesCode('003260', payload.code), false);
  assert.equal(matchesCode('abc', undefined), false);
});

test('Vertrauenswürdige IP nur vom Vercel-Proxy verwenden', () => {
  delete process.env.VERCEL;
  const request = ip => new Request('https://example.test', { headers: { 'x-forwarded-for': ip } });
  assert.equal(clientKey(request('198.51.100.1')), clientKey(request('198.51.100.2')));
  process.env.VERCEL = '1';
  assert.notEqual(clientKey(request('198.51.100.1')), clientKey(request('198.51.100.2')));
});
