import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Gyvar, GyvarError } from '../src/index.js';
import { KEY_ID, PRIVATE_KEY, fakeFetch } from './helpers.js';

test('rejects a key id that is not a Gyvar key', () => {
  assert.throws(() => new Gyvar({ keyId: 'sk_live_nope', privateKey: PRIVATE_KEY }), /gyv_k_live_ or gyv_k_sandbox_/);
});

test('whoami signs the request and unwraps the data envelope', async () => {
  const { fn, calls } = fakeFetch(() => ({ status: 200, body: { data: { key_id: KEY_ID, mode: 'sandbox' } } }));
  const gyvar = new Gyvar({ keyId: KEY_ID, privateKey: PRIVATE_KEY, fetch: fn });

  const me = await gyvar.whoami();

  assert.deepEqual(me, { key_id: KEY_ID, mode: 'sandbox' });
  assert.equal(calls[0]?.url, 'https://api.gyvar.com/v1/whoami');
  assert.equal(calls[0]?.method, 'GET');
  assert.equal(calls[0]?.headers['X-Gyvar-Key'], KEY_ID);
  assert.ok(calls[0]?.headers['X-Gyvar-Signature']);
  assert.equal(calls[0]?.body, undefined);
});

test('list query strings are part of the request target that is sent', async () => {
  const { fn, calls } = fakeFetch(() => ({ status: 200, body: { data: [], next_cursor: 'c2' } }));
  const gyvar = new Gyvar({ keyId: KEY_ID, privateKey: PRIVATE_KEY, fetch: fn });

  const page = await gyvar.transactions.list({ limit: 50, cursor: 'abc' });

  assert.equal(page.next_cursor, 'c2');
  assert.equal(calls[0]?.url, 'https://api.gyvar.com/v1/transactions?limit=50&cursor=abc');
});

test('POST sends the body once and labels it as JSON', async () => {
  const { fn, calls } = fakeFetch(() => ({ status: 200, body: { data: { id: 'addr_1' } } }));
  const gyvar = new Gyvar({ keyId: KEY_ID, privateKey: PRIVATE_KEY, fetch: fn });

  const addr = await gyvar.addresses.create({ chain: 'base', reference: 'customer-123' });

  assert.deepEqual(addr, { id: 'addr_1' });
  assert.equal(calls[0]?.body, '{"chain":"base","reference":"customer-123"}');
  assert.equal(calls[0]?.headers['Content-Type'], 'application/json');
});

test('checkout create forwards the idempotency key', async () => {
  const { fn, calls } = fakeFetch(() => ({ status: 200, body: { data: { id: 'ord_1' } } }));
  const gyvar = new Gyvar({ keyId: KEY_ID, privateKey: PRIVATE_KEY, fetch: fn });

  await gyvar.checkout.orders.create({ amount: '10.00' }, { idempotencyKey: 'store-order-42' });

  assert.equal(calls[0]?.headers['Idempotency-Key'], 'store-order-42');
});

test('error envelopes become GyvarError with the stable code', async () => {
  const { fn } = fakeFetch(() => ({
    status: 403,
    body: {
      status_code: 403,
      message: 'Request came from an address not on this key allowlist',
      details: { code: 'ip_not_allowed', observed_ip: '102.176.1.9' },
    },
  }));
  const gyvar = new Gyvar({ keyId: KEY_ID, privateKey: PRIVATE_KEY, fetch: fn });

  await assert.rejects(gyvar.whoami(), (err: unknown) => {
    assert.ok(err instanceof GyvarError);
    assert.equal(err.status, 403);
    assert.equal(err.code, 'ip_not_allowed');
    assert.equal(err.observedIp, '102.176.1.9');
    return true;
  });
});

test('customers update sends PATCH with only the changed fields', async () => {
  const { fn, calls } = fakeFetch(() => ({ status: 200, body: { data: { id: 'cus_1' } } }));
  const gyvar = new Gyvar({ keyId: KEY_ID, privateKey: PRIVATE_KEY, fetch: fn });

  const out = await gyvar.customers.update('cus_1', { name: 'Ama' });

  assert.deepEqual(out, { id: 'cus_1' });
  assert.equal(calls[0]?.method, 'PATCH');
  assert.equal(calls[0]?.url, 'https://api.gyvar.com/v1/customers/cus_1');
  assert.equal(calls[0]?.body, '{"name":"Ama"}');
});

test('customers list returns a keyset page', async () => {
  const { fn, calls } = fakeFetch(() => ({ status: 200, body: { data: [{ id: 'cus_1' }], next_cursor: 'n' } }));
  const gyvar = new Gyvar({ keyId: KEY_ID, privateKey: PRIVATE_KEY, fetch: fn });

  const page = await gyvar.customers.list({ limit: 10 });

  assert.equal(page.data.length, 1);
  assert.equal(page.next_cursor, 'n');
  assert.equal(calls[0]?.url, 'https://api.gyvar.com/v1/customers?limit=10');
});

test('lightning invoice create posts the amount and reference and unwraps the invoice', async () => {
  const { fn, calls } = fakeFetch(() => ({
    status: 201,
    body: { data: { invoice: 'lnbc1...', amount_sat: 2100, reference: 'order-9' } },
  }));
  const gyvar = new Gyvar({ keyId: KEY_ID, privateKey: PRIVATE_KEY, fetch: fn });

  const inv = await gyvar.lightning.createInvoice({ amount_sat: 2100, reference: 'order-9' });

  assert.equal(inv['invoice'], 'lnbc1...');
  assert.equal(calls[0]?.body, '{"amount_sat":2100,"reference":"order-9"}');
});

test('payouts.get is read-only and unwraps the payout', async () => {
  const { fn, calls } = fakeFetch(() => ({ status: 200, body: { data: { id: 'po_1', status: 'settled' } } }));
  const gyvar = new Gyvar({ keyId: KEY_ID, privateKey: PRIVATE_KEY, fetch: fn });

  const po = await gyvar.payouts.get('po_1');

  assert.equal(po['status'], 'settled');
  assert.equal(calls[0]?.method, 'GET');
  assert.equal(calls[0]?.url, 'https://api.gyvar.com/v1/payouts/po_1');
});

test('virtual account create forwards the idempotency key', async () => {
  const { fn, calls } = fakeFetch(() => ({ status: 201, body: { data: { id: 'va_1' } } }));
  const gyvar = new Gyvar({ keyId: KEY_ID, privateKey: PRIVATE_KEY, fetch: fn });

  await gyvar.virtualAccounts.create({ customer_id: 'cus_1', currency: 'NGN' }, { idempotencyKey: 'va-1' });

  assert.equal(calls[0]?.headers['Idempotency-Key'], 'va-1');
});

test('mode reflects the key handle', () => {
  const sandbox = new Gyvar({ keyId: KEY_ID, privateKey: PRIVATE_KEY, fetch: fakeFetch(() => ({ status: 200, body: {} })).fn });
  const live = new Gyvar({
    keyId: 'gyv_k_live_00000000000000000000000000000000',
    privateKey: PRIVATE_KEY,
    fetch: fakeFetch(() => ({ status: 200, body: {} })).fn,
  });
  assert.equal(sandbox.mode, 'sandbox');
  assert.equal(live.mode, 'live');
});
