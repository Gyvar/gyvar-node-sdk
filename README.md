# @gyvar/node-sdk

The official Node.js SDK for the Gyvar payments API. Use it to receive Bitcoin and stablecoin
payments, read your transactions and balances, and check payout status from your own server.

- Requires **Node.js 18.18** or later. No runtime dependencies.
- Written in TypeScript; ships type declarations.
- **Pre-release.** Not yet published to npm. See [Install](#install).

> Gyvar is a Bitcoin and stablecoin payments product. Money moves from a Bitcoin or stablecoin balance
> to a local destination. This SDK covers the receiving side and status reads. Creating payouts is not
> part of it yet.

---

## Contents

- [Install](#install)
- [Get started](#get-started) (five steps, sandbox first)
- [Core concepts](#core-concepts): keys, modes, capabilities, idempotency, amounts, pagination
- [Usage](#usage): resources and examples
- [Errors](#errors)
- [Webhooks](#webhooks)
- [Configuration](#configuration)
- [Going live](#going-live)
- [Development](#development)

---

## Install

The package is not on npm yet. Until the first release, install it from the repository:

```sh
npm install git+https://github.com/Gyvar/gyvar-node-sdk.git
```

Once it is published, the install is:

```sh
npm install @gyvar/node-sdk
```

---

## Get started

Follow these five steps in order. Use a **sandbox** key for all of them.

### 1. Generate a keypair

Gyvar uses Ed25519 keys. You keep the private key. We only ever see the public key.

```js
// generate-key.mjs
import { generateKeyPairSync } from 'node:crypto';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');

console.log('PUBLIC KEY (upload this to Gyvar):');
console.log(publicKey.export({ type: 'spki', format: 'pem' }));

const der = privateKey.export({ type: 'pkcs8', format: 'der' });
console.log('PRIVATE KEY (keep this secret):');
console.log(der.subarray(der.length - 32).toString('base64'));
```

Store the private key the way you store a database password. Never commit it to git.

### 2. Find your server's egress address

A key that only reads and receives works from any address, so you can skip this step. A key with
`virtual_accounts` authenticates only from the IP addresses you list against it. To find the address
your server uses:

```sh
curl https://api.gyvar.com/v1/ip
# {"data":{"ip":"203.0.113.10", ...}}
```

This call needs no key. Run it from the machine that will make API calls. If your server sits behind
a NAT or a shared pool, the address can change. Check it again before you go live.

### 3. Create a sandbox key

In the Gyvar dashboard, open your project's **API keys** and create a key with:

- the **public key** from step 1,
- the **IP address** from step 2, if your key needs one,
- the **capabilities** you need (see [Keys and capabilities](#keys-and-capabilities)).

Gyvar gives you a key id that starts with `gyv_k_sandbox_`.

### 4. Set your environment variables

```sh
export GYVAR_KEY_ID="gyv_k_sandbox_..."
export GYVAR_PRIVATE_KEY="base64-private-key-from-step-1"
```

### 5. Make your first call

```js
import { Gyvar } from '@gyvar/node-sdk';

const gyvar = new Gyvar({
  keyId: process.env.GYVAR_KEY_ID,
  privateKey: process.env.GYVAR_PRIVATE_KEY,
});

const me = await gyvar.whoami();
console.log(me); // which key you authenticated as, and its capabilities
```

`whoami()` moves no money. If it works, your key, signing and any IP allowlist are all correct, and you
can move on. If it fails, read the [error code](#errors): most first-run failures are
`ip_not_allowed` (step 2) or `signature_invalid` (a wrong private key).

---

## Core concepts

### Keys and capabilities

A key has an **id** (`gyv_k_sandbox_...` or `gyv_k_live_...`), a **private key** you hold, and a set
of **capabilities** that decide what it may do. Capabilities are set when the key is created.

| Capability | What it allows |
|---|---|
| `read` | Read transactions, balances, corridors, beneficiaries and payouts. Every key has this. |
| `receive` | Create receive addresses, customers, Lightning invoices and store orders. |
| `virtual_accounts` | Create and read virtual accounts. Granted separately. |
| `money` | Move money out. Not used by this SDK. |

A call that needs a capability the key lacks returns `403` with code `capability_required`. Grant
the capability on the key in the dashboard. You do not need to create a new key.

### Modes: sandbox and live

Each key belongs to exactly one mode. The mode is part of the key id.

```js
gyvar.mode; // 'sandbox' or 'live'
```

Sandbox and live use the same host and the same signing. The server enforces the mode, so a sandbox
key cannot reach live data, whatever your code sends. Read [Going live](#going-live) before you switch.

### Idempotency

Retrying a request is safe if you give it an idempotency key. The same key returns the same result,
not a second object. You will see this option on the create methods:

```js
await gyvar.checkout.orders.create(
  { amount: '25.00', currency: 'GHS' },
  { idempotencyKey: 'order-1042' },
);
```

Some creates take a `reference` in the body instead. `addresses.create({ chain, reference })` and
`lightning.createInvoice({ amount_sat, reference })` treat the reference as the idempotency key.

Rules:

- Use a value that is unique to the thing you are creating, such as your order id.
- Use separate idempotency keys for sandbox and live. Never share one between modes.
- Reusing a key for a different request is a mistake. Don't do it.

### Amounts

Money amounts come in two forms:

- `amount`: a **string** in major units, with the asset's full decimal places. For example,
  `"23.500000"` is 23.5 USDT.
- `amount_minor`: a string of integer minor units.

**Use `amount` for display. Do not parse it as an integer.** Parse it as a decimal, or use
`amount_minor` for arithmetic. Fees are deducted from `amount`. What the recipient gets is
`amount - fee`, and that subtraction is yours to do. There is no `net` field.

### Pagination

Lists return one page at a time, newest first. Each page has a `next_cursor` when more results exist.
Pass it back to get the next page. Don't build cursors yourself.

```js
let cursor;
do {
  const page = await gyvar.transactions.list({ limit: 100, cursor });
  for (const tx of page.data) {
    // handle each transaction
  }
  cursor = page.next_cursor;
} while (cursor);
```

### Responses

Responses are plain JavaScript objects. Field types are not pinned yet, so treat fields as `unknown`
and check them before use.

---

## Usage

Every method returns a promise. Resources are grouped on the client.

### Transactions

```js
const page = await gyvar.transactions.list({ limit: 50 });
const tx = await gyvar.transactions.get('txn_...');
const byRef = await gyvar.transactions.getByReference('invoice-881');
```

Transactions are the one feed for everything that moves in or out.

### Receive addresses

Addresses are per chain, not per asset. The same address accepts any asset on that chain.

```js
const address = await gyvar.addresses.create({
  chain: 'tron',
  reference: 'customer-123', // same reference, same address
  label: 'Ama, monthly plan',
});
```

Omit `reference` to get the standing address for that chain.

### Checkout orders

Store orders are created with the `receive` capability.

```js
const order = await gyvar.checkout.orders.create(
  { amount: '25.00', currency: 'GHS', reference: 'order-1042' },
  { idempotencyKey: 'order-1042' },
);
await gyvar.checkout.orders.get(order.id);
await gyvar.checkout.orders.cancel(order.id);
```

### Customers

```js
const customer = await gyvar.customers.create({
  reference: 'cust-77',
  type: 'individual',       // or 'business'
  first_name: 'Ama',
  last_name: 'Mensah',
  email: 'ama@example.com',
  country: 'GH',
});
await gyvar.customers.update(customer.id, { phone: '+233200000000' }); // send only changed fields
await gyvar.customers.getByReference('cust-77');
```

### Lightning invoices

```js
const invoice = await gyvar.lightning.createInvoice({
  amount_sat: 2100,
  reference: 'order-1042',
});
// invoice.invoice is the bolt11 string to show the payer
```

### Payouts (status only)

```js
const payout = await gyvar.payouts.get('po_...');
console.log(payout.status);
```

Payouts are created and changed in the dashboard for now. This SDK reads their status only.

### Virtual accounts

Requires the `virtual_accounts` capability.

```js
const va = await gyvar.virtualAccounts.create({
  customer_id: customer.id,
  currency: 'NGN', // required; the server never assumes a currency
  reference: 'va-cust-77',
  // Naira accounts also take identity fields (bvn, date_of_birth) and, for
  // businesses, registration_number and representative. Send the fields your
  // customer type needs.
});
const all = await gyvar.virtualAccounts.list({ limit: 20 });
```

### Balances, corridors and beneficiaries

```js
const balances = await gyvar.balances.list();
const corridors = await gyvar.corridors.list();
const banks = await gyvar.corridors.banks('GH');
const saved = await gyvar.beneficiaries.list();
```

Beneficiaries are read-only here. Saving a new beneficiary needs a person to confirm it in the
dashboard.

### Not in this SDK

These routes move money, so they are not wrapped. Use the dashboard for them:

- creating, cancelling or re-routing payouts,
- transfers and Lightning payments,
- buy orders and quotes,
- creating or deleting beneficiaries,
- account lookup.

Payment links are also dashboard-only in v1.

---

## Errors

Every non-2xx response throws `GyvarError`. Branch on `code`, not on `message`. The message is prose
and can change. The code is a stable contract.

```js
import { GyvarError } from '@gyvar/node-sdk';

try {
  await gyvar.transactions.list();
} catch (err) {
  if (err instanceof GyvarError) {
    switch (err.code) {
      case 'ip_not_allowed':
        console.error(`Approve ${err.observedIp} on this key, then retry.`);
        break;
      case 'capability_required':
        console.error('This key lacks a capability. Grant it in the dashboard.');
        break;
      case 'rate_limited':
        // back off and retry later
        break;
      default:
        console.error(err.status, err.code, err.message);
    }
  }
  throw err;
}
```

| Code | Meaning and fix |
|---|---|
| `ip_not_allowed` | Your address isn't on the key's allowlist. `err.observedIp` is the address to add. |
| `signature_invalid` | The signature doesn't match. Usually a wrong private key, or the body changed after signing. |
| `clock_skew` | Your server's clock is more than five minutes off. Sync it with NTP. |
| `nonce_replayed` | A request reused a nonce. The SDK avoids this; if you see it, check for custom signing code. |
| `key_expired` | Renew the key's expiry in the dashboard. The key and private key stay the same. |
| `key_revoked`, `key_disabled` | The key is no longer valid. Create a new key. |
| `capability_required` | The key lacks a capability the call needs. |
| `not_found` | The id doesn't exist for this key's project. |
| `invalid_cursor` | The pagination cursor is malformed. Don't build cursors yourself. |
| `rate_limited` | Too many requests. Back off and retry. |

The full list is in the API contract.

---

## Webhooks

Gyvar sends signed webhook events to your endpoint. Verify each one before you trust it. Verification
needs the **raw** request body, so read the body before any JSON parser touches it.

```js
import express from 'express';
import { verifyWebhook, WebhookSignatureError } from '@gyvar/node-sdk';

const app = express();

app.post('/webhooks/gyvar', express.raw({ type: 'application/json' }), (req, res) => {
  let event;
  try {
    event = verifyWebhook({
      secret: process.env.GYVAR_WEBHOOK_SECRET, // whsec_..., from the dashboard
      signatureHeader: req.get('X-Gyvar-Signature') ?? '',
      body: req.body, // a Buffer: the exact bytes received
    });
  } catch (err) {
    if (err instanceof WebhookSignatureError) return res.status(400).end();
    throw err;
  }

  // event is now trusted. Handle it, then acknowledge.
  res.status(200).end();
});
```

- Return a `2xx` only after you have stored or handled the event. Gyvar retries on other responses.
- Events can arrive more than once. Make your handler idempotent, keyed on the event id.
- During a secret rotation, both the old and the new secret sign. The SDK accepts either.
- Verification rejects timestamps more than five minutes from your clock. Keep your server's clock synced.

---

## Configuration

```js
const gyvar = new Gyvar({
  keyId: process.env.GYVAR_KEY_ID,
  privateKey: process.env.GYVAR_PRIVATE_KEY,
  baseUrl: 'https://api.gyvar.com', // default
  fetch: customFetch,               // optional: your own fetch, for proxies or tests
});
```

`gyvar.mode` is read from the key id. Use it in logs or guard clauses. It does not change what the
server allows.

---

## Going live

Test everything in sandbox first. Then:

1. **Create a live key** in the dashboard. It needs its own public key, and its own IP allowlist if it uses one. A live key
   doesn't inherit anything from your sandbox key.
2. **Set live environment variables** in a separate environment. Don't reuse sandbox secrets.
3. **Use separate idempotency keys** for live. Never share one with sandbox.
4. **Check your egress address again** from the live server. A new address fails with `ip_not_allowed`
   until you approve it.
5. **Start with small amounts.** Tron is the first live corridor and the one sandbox can't fully
   rehearse, so check it closely.

What sandbox does differently:

- **Bitcoin and Tron acceptance is simulated.** The payment provider's sandbox can't fulfil them, so
  sandbox returns mock addresses. You won't exercise the real provider path until you're live.
- **Every other chain uses the provider's real sandbox.**
- **Sandbox balances are funded from the dashboard.** The SDK has no method to fund a sandbox
  balance.
- **For on-chain testing,** Circle's faucet sends testnet USDC to a test wallet on supported test
  networks: https://faucet.circle.com/. It doesn't fund a Gyvar sandbox balance.

---

## Development

```sh
npm ci
npm run typecheck   # type check
npm test            # unit tests, including the published signing vector
npm run build       # emits dist/
npm run pack:check  # lists exactly what the package would publish
```

Tests run against a fake fetch, so no network or key is needed. The signing test checks the
published test vector: if it fails, the server's vector or ours has changed, and every integration
built on the published vector is affected.

Changes are recorded in [CHANGELOG.md](./CHANGELOG.md).

---

## License

Not yet licensed. The package is `UNLICENSED` until a licence is chosen. Don't copy or redistribute
it until then.
