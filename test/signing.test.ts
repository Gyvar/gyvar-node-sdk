import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { canonicalString, loadSeed, signRequest, verifyWebhook, WebhookSignatureError } from '../src/index.js';

// Conformance vector. This is the one the Gyvar signing guide publishes and the server pins in
// gyvar-api/internal/modules/apikey/signing_vector_test.go. If this test fails, the server's
// vector has changed (or ours has), and every integrator implementing the published vector breaks.
const VECTOR = {
  keyId: 'gyv_k_sandbox_00000000000000000000000000000000',
  body: '{"chain":"base","reference":"customer-123"}',
  timestamp: 1756543200,
  nonce: '000102030405060708090a0b0c0d0e0f',
  seed: Buffer.from(Array.from({ length: 32 }, (_, i) => i)),
  publicKeyB64: 'A6EHv/POEL4dcN0Y50vAmWfk1jCbpQ1fHdyGZBJVMbg=',
  bodyHash: 'efbab3e3f2c0f586b7865ca1b5a2b33f76ab4835dbc7481bf773c6e873b77bbf',
  signatureB64:
    'YnynkTY23CmhX+pdO3jl2OM+qOxp9wp3oyVjV8KSVMxkEf6T+8y22L9D1YisXuuV3kC0UH/Z7L2SPIIjj8PCBQ==',
};

test('canonical string matches the published layout', () => {
  const canonical = canonicalString('post', '/v1/addresses', VECTOR.bodyHash, '1756543200', VECTOR.nonce, VECTOR.keyId);
  assert.equal(
    canonical,
    `POST\n/v1/addresses\n${VECTOR.bodyHash}\n1756543200\n${VECTOR.nonce}\n${VECTOR.keyId}`,
  );
});

test('signRequest reproduces the published signature for the published vector', () => {
  const headers = signRequest({
    method: 'POST',
    uri: '/v1/addresses',
    body: VECTOR.body,
    keyId: VECTOR.keyId,
    seed: VECTOR.seed,
    timestamp: VECTOR.timestamp,
    nonce: VECTOR.nonce,
  });
  assert.equal(headers['X-Gyvar-Key'], VECTOR.keyId);
  assert.equal(headers['X-Gyvar-Timestamp'], '1756543200');
  assert.equal(headers['X-Gyvar-Nonce'], VECTOR.nonce);
  assert.equal(headers['X-Gyvar-Signature'], VECTOR.signatureB64);
});

test('loadSeed accepts the 32-byte seed printed by gyvar-keygen', () => {
  const b64 = VECTOR.seed.toString('base64');
  assert.deepEqual(loadSeed(b64), VECTOR.seed);
});

test('loadSeed accepts the 64-byte seed||public form and keeps the seed', () => {
  const full = Buffer.concat([VECTOR.seed, Buffer.alloc(32, 0xaa)]).toString('base64');
  assert.deepEqual(loadSeed(full), VECTOR.seed);
});

test('loadSeed rejects other lengths with a clear message', () => {
  assert.throws(() => loadSeed(Buffer.alloc(31).toString('base64')), /32-byte seed/);
});

test('a fresh signature is produced when no timestamp or nonce is supplied', () => {
  const a = signRequest({ method: 'GET', uri: '/v1/whoami', body: '', keyId: VECTOR.keyId, seed: VECTOR.seed });
  const b = signRequest({ method: 'GET', uri: '/v1/whoami', body: '', keyId: VECTOR.keyId, seed: VECTOR.seed });
  assert.notEqual(a['X-Gyvar-Nonce'], b['X-Gyvar-Nonce'], 'nonce must be fresh per request');
  assert.match(a['X-Gyvar-Timestamp'] ?? '', /^\d{10}$/, 'timestamp must be unix seconds');
});

// ---- Webhooks -------------------------------------------------------------------------------

const SECRET = 'whsec_test_0123456789abcdef';
const BODY = '{"id":"evt_1","type":"deposit.success"}';

function sigHeader(ts: number, body: string, secret = SECRET): string {
  const mac = createHmac('sha256', secret).update(`${ts}.`).update(body).digest('hex');
  return `t=${ts},v1=${mac}`;
}

test('verifyWebhook returns the parsed event for a valid signature', () => {
  const now = 1756543200;
  const event = verifyWebhook<{ id: string }>({ secret: SECRET, signatureHeader: sigHeader(now, BODY), body: BODY, now });
  assert.equal(event.id, 'evt_1');
});

test('verifyWebhook accepts either secret during a rotation window', () => {
  const now = 1756543200;
  const header = `t=${now},v1=${createHmac('sha256', 'whsec_old').update(`${now}.`).update(BODY).digest('hex')},${sigHeader(now, BODY).split(',')[1]}`;
  assert.doesNotThrow(() => verifyWebhook({ secret: SECRET, signatureHeader: header, body: BODY, now }));
});

test('verifyWebhook rejects a tampered body', () => {
  const now = 1756543200;
  assert.throws(
    () => verifyWebhook({ secret: SECRET, signatureHeader: sigHeader(now, BODY), body: BODY.replace('evt_1', 'evt_2'), now }),
    WebhookSignatureError,
  );
});

test('verifyWebhook rejects a signature made with the wrong secret', () => {
  const now = 1756543200;
  assert.throws(
    () => verifyWebhook({ secret: SECRET, signatureHeader: sigHeader(now, BODY, 'whsec_other'), body: BODY, now }),
    /No signature matched/,
  );
});

test('verifyWebhook rejects a timestamp outside the five-minute window', () => {
  const now = 1756543200;
  const stale = now - 301;
  assert.throws(
    () => verifyWebhook({ secret: SECRET, signatureHeader: sigHeader(stale, BODY), body: BODY, now }),
    /outside the tolerance window/,
  );
});

test('verifyWebhook rejects a malformed header', () => {
  assert.throws(() => verifyWebhook({ secret: SECRET, signatureHeader: 'nope', body: BODY }), /Malformed/);
});
