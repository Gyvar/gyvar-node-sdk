import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Gyvar, GyvarError } from '../src/index.js';
import { KEY_ID, PRIVATE_KEY, fakeFetch } from './helpers.js';

// Every code the API contract lists. If the server adds one, add it here.
const CONTRACT_CODES = [
  'missing_signature_headers', 'bad_timestamp', 'clock_skew', 'bad_nonce', 'nonce_replayed',
  'signature_invalid', 'key_not_found', 'key_revoked', 'key_disabled', 'key_expired',
  'ip_not_allowed', 'project_unavailable', 'rate_limited',
  'unsupported_chain', 'acceptance_unavailable', 'project_paused', 'address_limit_reached',
  'not_found', 'invalid_cursor', 'capability_required',
] as const;

function gyvarWith(reply: Parameters<typeof fakeFetch>[0]) {
  const { fn } = fakeFetch(reply);
  return new Gyvar({ keyId: KEY_ID, privateKey: PRIVATE_KEY, fetch: fn });
}

for (const code of CONTRACT_CODES) {
  test(`error code ${code} surfaces as GyvarError with that code and status`, async () => {
    const gyvar = gyvarWith(() => ({
      status: 403,
      body: { status_code: 403, message: `prose for ${code}`, details: { code } },
    }));

    await assert.rejects(gyvar.whoami(), (err: unknown) => {
      assert.ok(err instanceof GyvarError, 'must be a GyvarError');
      assert.equal(err.code, code);
      assert.equal(err.status, 403);
      assert.equal(err.message, `prose for ${code}`);
      return true;
    });
  });
}

test('ip_not_allowed exposes the observed address for the allowlist fix', async () => {
  const gyvar = gyvarWith(() => ({
    status: 403,
    body: { message: 'not allowed', details: { code: 'ip_not_allowed', observed_ip: '198.51.100.7' } },
  }));

  await assert.rejects(gyvar.whoami(), (err: unknown) => {
    assert.ok(err instanceof GyvarError);
    assert.equal(err.observedIp, '198.51.100.7');
    return true;
  });
});

test('an error with no details code falls back to http_error and keeps the status', async () => {
  const gyvar = gyvarWith(() => ({ status: 500, body: { message: 'boom' } }));

  await assert.rejects(gyvar.whoami(), (err: unknown) => {
    assert.ok(err instanceof GyvarError);
    assert.equal(err.code, 'http_error');
    assert.equal(err.status, 500);
    assert.equal(err.message, 'boom');
    return true;
  });
});

test('a non-JSON error page (proxy HTML) is still a GyvarError with the real status', async () => {
  const gyvar = gyvarWith(() => ({ status: 502, raw: '<html><body>Bad Gateway</body></html>' }));

  await assert.rejects(gyvar.whoami(), (err: unknown) => {
    assert.ok(err instanceof GyvarError, 'must not leak a SyntaxError');
    assert.equal(err.status, 502);
    assert.equal(err.code, 'http_error');
    return true;
  });
});

test('an empty error body is a GyvarError with the real status', async () => {
  const gyvar = gyvarWith(() => ({ status: 503, raw: '' }));

  await assert.rejects(gyvar.whoami(), (err: unknown) => {
    assert.ok(err instanceof GyvarError);
    assert.equal(err.status, 503);
    assert.equal(err.code, 'http_error');
    return true;
  });
});

test('a 200 with a non-JSON body is invalid_response, not a SyntaxError', async () => {
  const gyvar = gyvarWith(() => ({ status: 200, raw: '<html>maintenance</html>' }));

  await assert.rejects(gyvar.whoami(), (err: unknown) => {
    assert.ok(err instanceof GyvarError, 'must not leak a SyntaxError');
    assert.equal(err.code, 'invalid_response');
    assert.equal(err.status, 200);
    return true;
  });
});

test('a 200 with an empty body resolves to undefined rather than throwing', async () => {
  const gyvar = gyvarWith(() => ({ status: 200, raw: '' }));

  assert.equal(await gyvar.whoami(), undefined);
});

test('myEgressIp on a failed lookup throws ip_lookup_failed', async () => {
  const gyvar = gyvarWith(() => ({ status: 500, raw: 'nope' }));

  await assert.rejects(gyvar.myEgressIp(), (err: unknown) => {
    assert.ok(err instanceof GyvarError);
    assert.equal(err.code, 'ip_lookup_failed');
    assert.equal(err.status, 500);
    return true;
  });
});

test('myEgressIp on a non-JSON 200 throws invalid_response, not a SyntaxError', async () => {
  const gyvar = gyvarWith(() => ({ status: 200, raw: 'not json' }));

  await assert.rejects(gyvar.myEgressIp(), (err: unknown) => {
    assert.ok(err instanceof GyvarError);
    assert.equal(err.code, 'invalid_response');
    return true;
  });
});
