import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Gyvar } from '../src/index.js';
import { KEY_ID, PRIVATE_KEY, fakeFetch, type Captured, type Reply } from './helpers.js';

// One row per public method. Each row names the exact request the SDK must send, and the value
// the method must return for the server reply. Every row is checked the same way, so adding a
// route means adding one row here.

interface RouteCase {
  name: string;
  call: (g: Gyvar) => Promise<unknown>;
  method: string;
  /** Path plus query, exactly as the server must receive it. */
  target: string;
  /** Expected JSON body, when the request carries one. */
  body?: unknown;
  /** Extra headers the request must carry. */
  headers?: Record<string, string>;
  /** What the server replies with. Single objects arrive wrapped in { data }. */
  reply: Reply;
  /** What the method must return for that reply. */
  expect: unknown;
}

const ONE = { id: 'x_1', status: 'ok' };
const LIST = { data: [{ id: 'x_1' }], next_cursor: 'next-1' };

const ROUTES: RouteCase[] = [
  { name: 'whoami', call: (g) => g.whoami(), method: 'GET', target: '/v1/whoami',
    reply: { status: 200, body: { data: { key_id: KEY_ID } } }, expect: { key_id: KEY_ID } },

  { name: 'transactions.list', call: (g) => g.transactions.list({ limit: 50, cursor: 'c1' }),
    method: 'GET', target: '/v1/transactions?limit=50&cursor=c1', reply: { status: 200, body: LIST }, expect: LIST },
  { name: 'transactions.list with no params', call: (g) => g.transactions.list(),
    method: 'GET', target: '/v1/transactions', reply: { status: 200, body: LIST }, expect: LIST },
  { name: 'transactions.get escapes the id', call: (g) => g.transactions.get('t/1 2'),
    method: 'GET', target: '/v1/transactions/t%2F1%202', reply: { status: 200, body: { data: ONE } }, expect: ONE },
  { name: 'transactions.getByReference escapes the reference', call: (g) => g.transactions.getByReference('inv 881'),
    method: 'GET', target: '/v1/transactions/reference/inv%20881', reply: { status: 200, body: { data: ONE } }, expect: ONE },

  { name: 'addresses.create', call: (g) => g.addresses.create({ chain: 'base', reference: 'cust-1', label: 'Ama' }),
    method: 'POST', target: '/v1/addresses', body: { chain: 'base', reference: 'cust-1', label: 'Ama' },
    reply: { status: 200, body: { data: ONE } }, expect: ONE },
  { name: 'addresses.list', call: (g) => g.addresses.list({ limit: 5 }),
    method: 'GET', target: '/v1/addresses?limit=5', reply: { status: 200, body: LIST }, expect: LIST },

  { name: 'balances.list returns the array', call: (g) => g.balances.list(),
    method: 'GET', target: '/v1/balances', reply: { status: 200, body: { data: [{ asset: 'USDT' }] } },
    expect: [{ asset: 'USDT' }] },

  { name: 'corridors.list returns the array', call: (g) => g.corridors.list(),
    method: 'GET', target: '/v1/corridors', reply: { status: 200, body: { data: [{ country: 'GH' }] } },
    expect: [{ country: 'GH' }] },
  { name: 'corridors.banks', call: (g) => g.corridors.banks('GH'),
    method: 'GET', target: '/v1/corridors/GH/banks', reply: { status: 200, body: { data: [{ code: '044' }] } },
    expect: [{ code: '044' }] },

  { name: 'beneficiaries.list', call: (g) => g.beneficiaries.list({ limit: 10, cursor: 'b' }),
    method: 'GET', target: '/v1/beneficiaries?limit=10&cursor=b', reply: { status: 200, body: LIST }, expect: LIST },
  { name: 'beneficiaries.get', call: (g) => g.beneficiaries.get('ben_1'),
    method: 'GET', target: '/v1/beneficiaries/ben_1', reply: { status: 200, body: { data: ONE } }, expect: ONE },

  { name: 'checkout.orders.create with idempotency key',
    call: (g) => g.checkout.orders.create({ amount: '25.00', currency: 'GHS' }, { idempotencyKey: 'ord-1' }),
    method: 'POST', target: '/v1/checkout/orders', body: { amount: '25.00', currency: 'GHS' },
    headers: { 'Idempotency-Key': 'ord-1' }, reply: { status: 201, body: { data: ONE } }, expect: ONE },
  { name: 'checkout.orders.create without idempotency key sends no such header',
    call: (g) => g.checkout.orders.create({ amount: '1.00', currency: 'GHS' }),
    method: 'POST', target: '/v1/checkout/orders', body: { amount: '1.00', currency: 'GHS' },
    reply: { status: 201, body: { data: ONE } }, expect: ONE },
  { name: 'checkout.orders.list', call: (g) => g.checkout.orders.list({ limit: 3 }),
    method: 'GET', target: '/v1/checkout/orders?limit=3', reply: { status: 200, body: LIST }, expect: LIST },
  { name: 'checkout.orders.get', call: (g) => g.checkout.orders.get('ord_1'),
    method: 'GET', target: '/v1/checkout/orders/ord_1', reply: { status: 200, body: { data: ONE } }, expect: ONE },
  { name: 'checkout.orders.getByReference', call: (g) => g.checkout.orders.getByReference('order-1042'),
    method: 'GET', target: '/v1/checkout/orders/reference/order-1042', reply: { status: 200, body: { data: ONE } }, expect: ONE },
  { name: 'checkout.orders.cancel', call: (g) => g.checkout.orders.cancel('ord_1'),
    method: 'POST', target: '/v1/checkout/orders/ord_1/cancel', reply: { status: 200, body: { data: ONE } }, expect: ONE },

  { name: 'customers.create', call: (g) => g.customers.create({ reference: 'c-1', type: 'individual' }, { idempotencyKey: 'cus-1' }),
    method: 'POST', target: '/v1/customers', body: { reference: 'c-1', type: 'individual' },
    headers: { 'Idempotency-Key': 'cus-1' }, reply: { status: 201, body: { data: ONE } }, expect: ONE },
  { name: 'customers.list', call: (g) => g.customers.list({ cursor: 'k' }),
    method: 'GET', target: '/v1/customers?cursor=k', reply: { status: 200, body: LIST }, expect: LIST },
  { name: 'customers.get', call: (g) => g.customers.get('cus_1'),
    method: 'GET', target: '/v1/customers/cus_1', reply: { status: 200, body: { data: ONE } }, expect: ONE },
  { name: 'customers.getByReference', call: (g) => g.customers.getByReference('c-1'),
    method: 'GET', target: '/v1/customers/reference/c-1', reply: { status: 200, body: { data: ONE } }, expect: ONE },
  { name: 'customers.update sends PATCH', call: (g) => g.customers.update('cus_1', { phone: '+233' }),
    method: 'PATCH', target: '/v1/customers/cus_1', body: { phone: '+233' }, reply: { status: 200, body: { data: ONE } }, expect: ONE },

  { name: 'lightning.createInvoice', call: (g) => g.lightning.createInvoice({ amount_sat: 2100, reference: 'inv-1' }),
    method: 'POST', target: '/v1/lightning/invoices', body: { amount_sat: 2100, reference: 'inv-1' },
    reply: { status: 201, body: { data: ONE } }, expect: ONE },

  { name: 'payouts.get', call: (g) => g.payouts.get('po_1'),
    method: 'GET', target: '/v1/payouts/po_1', reply: { status: 200, body: { data: ONE } }, expect: ONE },

  { name: 'virtualAccounts.create with idempotency key',
    call: (g) => g.virtualAccounts.create({ customer_id: 'cus_1', currency: 'NGN' }, { idempotencyKey: 'va-1' }),
    method: 'POST', target: '/v1/virtual-accounts', body: { customer_id: 'cus_1', currency: 'NGN' },
    headers: { 'Idempotency-Key': 'va-1' }, reply: { status: 201, body: { data: ONE } }, expect: ONE },
  { name: 'virtualAccounts.list', call: (g) => g.virtualAccounts.list({ limit: 2 }),
    method: 'GET', target: '/v1/virtual-accounts?limit=2', reply: { status: 200, body: LIST }, expect: LIST },
  { name: 'virtualAccounts.get', call: (g) => g.virtualAccounts.get('va_1'),
    method: 'GET', target: '/v1/virtual-accounts/va_1', reply: { status: 200, body: { data: ONE } }, expect: ONE },
];

for (const route of ROUTES) {
  test(`${route.name}: ${route.method} ${route.target}`, async () => {
    const { fn, calls } = fakeFetch(() => route.reply);
    const gyvar = new Gyvar({ keyId: KEY_ID, privateKey: PRIVATE_KEY, fetch: fn });

    const result = await route.call(gyvar);

    assert.equal(calls.length, 1, 'exactly one HTTP request');
    const sent = calls[0] as Captured;
    assert.equal(sent.method, route.method);
    assert.equal(sent.url, `https://api.gyvar.com${route.target}`);
    assert.equal(sent.headers['X-Gyvar-Key'], KEY_ID, 'every /v1 call is signed with the key id');
    assert.ok(sent.headers['X-Gyvar-Signature'], 'every /v1 call carries a signature');

    if (route.body !== undefined) {
      assert.deepEqual(JSON.parse(sent.body ?? 'null'), route.body);
      assert.equal(sent.headers['Content-Type'], 'application/json');
    } else {
      assert.equal(sent.body, undefined, 'no body for this route');
    }

    for (const [k, v] of Object.entries(route.headers ?? {})) {
      assert.equal(sent.headers[k], v, `header ${k}`);
    }
    if (!route.headers?.['Idempotency-Key']) {
      assert.equal(sent.headers['Idempotency-Key'], undefined, 'no idempotency header unless asked');
    }

    assert.deepEqual(result, route.expect);
  });
}

test('myEgressIp: unauthenticated GET /api/ip returns the address', async () => {
  const { fn, calls } = fakeFetch(() => ({ status: 200, body: { data: { ip: '203.0.113.10' } } }));
  const gyvar = new Gyvar({ keyId: KEY_ID, privateKey: PRIVATE_KEY, fetch: fn });

  assert.equal(await gyvar.myEgressIp(), '203.0.113.10');
  assert.equal(calls[0]?.url, 'https://api.gyvar.com/api/ip');
  assert.equal(calls[0]?.headers['X-Gyvar-Key'], undefined, 'no key is sent to the IP endpoint');
});

test('baseUrl with trailing slashes does not produce double slashes', async () => {
  const { fn, calls } = fakeFetch(() => ({ status: 200, body: { data: {} } }));
  const gyvar = new Gyvar({ keyId: KEY_ID, privateKey: PRIVATE_KEY, baseUrl: 'https://staging.example.test//', fetch: fn });

  await gyvar.whoami();

  assert.equal(calls[0]?.url, 'https://staging.example.test/v1/whoami');
});
