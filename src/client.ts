import { loadSeed, signRequest } from './signing.js';

export const DEFAULT_BASE_URL = 'https://api.gyvar.com';

/** A JSON object as the API returns it. Field-level types are not yet pinned. */
export type Json = Record<string, unknown>;

/** One keyset page. `next_cursor` is present only when the page was full. */
export interface Page<T = Json> {
  data: T[];
  next_cursor?: string;
}

export interface ListParams {
  limit?: number;
  cursor?: string;
}

export interface GyvarOptions {
  /** Public key handle: gyv_k_live_... or gyv_k_sandbox_... */
  keyId: string;
  /** Base64 of the 32-byte Ed25519 seed, as printed by gyvar-keygen. Keep it secret. */
  privateKey: string;
  /** Defaults to https://api.gyvar.com. */
  baseUrl?: string;
  /** Custom transport, for tests or proxies. Defaults to the global fetch. */
  fetch?: typeof fetch;
}

/**
 * Error thrown for any non-2xx response. `code` is the stable contract; `message` is prose
 * and may change between releases, so branch on `code`, never on `message`.
 */
export class GyvarError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Json;
  /** Set on ip_not_allowed: the address the server saw. Add it to the key's allowlist. */
  readonly observedIp: string | undefined;

  constructor(status: number, code: string, message: string, details: Json = {}) {
    super(message);
    this.name = 'GyvarError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.observedIp = typeof details['observed_ip'] === 'string' ? details['observed_ip'] : undefined;
  }
}

/**
 * Parses a successful response body. A proxy can answer 200 with HTML, so a bad body must surface
 * as a GyvarError rather than a SyntaxError: callers should only ever catch one error type.
 */
function parseBody(text: string, status: number): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new GyvarError(status, 'invalid_response', `Response was not JSON (HTTP ${status}).`, {
      body_preview: text.slice(0, 200),
    });
  }
}

/** Reads an error envelope if there is one. Anything else yields an empty envelope. */
function safeEnvelope(text: string): { message?: string; details?: Json } {
  try {
    const parsed = text ? (JSON.parse(text) as unknown) : undefined;
    return parsed && typeof parsed === 'object' ? (parsed as { message?: string; details?: Json }) : {};
  } catch {
    return {};
  }
}

type QueryValue = string | number | undefined;

function withQuery(path: string, params?: Record<string, QueryValue>): string {
  if (!params) return path;
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) search.set(k, String(v));
  }
  const qs = search.toString();
  return qs ? `${path}?${qs}` : path;
}

/**
 * Entry point. Construct once per key and reuse it; the client holds no per-request state.
 *
 * Money-moving routes (transfers, payouts, buy orders, lightning pay) are intentionally not
 * wrapped. A receive-only key cannot call them, and nothing in this SDK should make them easy.
 */
export class Gyvar {
  readonly transactions: Transactions;
  readonly addresses: Addresses;
  readonly balances: Balances;
  readonly corridors: Corridors;
  readonly beneficiaries: Beneficiaries;
  readonly checkout: Checkout;
  readonly customers: Customers;
  readonly lightning: Lightning;
  readonly payouts: Payouts;
  readonly virtualAccounts: VirtualAccounts;

  readonly #keyId: string;
  readonly #seed: Buffer;
  readonly #baseUrl: string;
  readonly #fetch: typeof fetch;

  constructor(options: GyvarOptions) {
    if (!/^gyv_k_(live|sandbox)_/.test(options.keyId)) {
      throw new Error('keyId must start with gyv_k_live_ or gyv_k_sandbox_.');
    }
    this.#keyId = options.keyId;
    this.#seed = loadSeed(options.privateKey);
    this.#baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.#fetch = options.fetch ?? globalThis.fetch;

    this.transactions = new Transactions(this);
    this.addresses = new Addresses(this);
    this.balances = new Balances(this);
    this.corridors = new Corridors(this);
    this.beneficiaries = new Beneficiaries(this);
    this.checkout = new Checkout(this);
    this.customers = new Customers(this);
    this.lightning = new Lightning(this);
    this.payouts = new Payouts(this);
    this.virtualAccounts = new VirtualAccounts(this);
  }

  /**
   * The mode this key belongs to, read from its handle. The server enforces it regardless; this
   * is for logs and for code that must not reach live data by accident.
   */
  get mode(): 'live' | 'sandbox' {
    return this.#keyId.startsWith('gyv_k_live_') ? 'live' : 'sandbox';
  }

  /** Confirms the key authenticates and reports which key it is. Moves nothing. */
  async whoami(): Promise<Json> {
    const res = await this.request<{ data: Json } | undefined>('GET', '/v1/whoami');
    return res?.data as Json;
  }

  /**
   * The egress address the server sees for this machine. Unauthenticated on purpose: you need
   * it before you can create a key that is IP-bound.
   */
  async myEgressIp(): Promise<string> {
    const res = await this.#fetch(`${this.#baseUrl}/api/ip`);
    if (!res.ok) throw new GyvarError(res.status, 'ip_lookup_failed', `GET /api/ip returned ${res.status}`);
    const body = parseBody(await res.text(), res.status) as { data?: { ip?: string } } | undefined;
    return body?.data?.ip ?? '';
  }

  /**
   * Signs and sends one request, returning the parsed body. `path` must include the query
   * string: that exact string is signed, so it is what gets sent. Internal to the SDK; resource
   * methods are the public surface.
   */
  async request<T>(
    method: string,
    path: string,
    options: { body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<T> {
    const body = options.body === undefined ? '' : JSON.stringify(options.body);
    const headers: Record<string, string> = {
      ...signRequest({ method, uri: path, body, keyId: this.#keyId, seed: this.#seed }),
      ...(options.headers ?? {}),
    };
    if (body) headers['Content-Type'] = 'application/json';

    const res = await this.#fetch(this.#baseUrl + path, {
      method,
      headers,
      ...(body ? { body } : {}),
    });
    const text = await res.text();

    if (!res.ok) {
      // An error body may be non-JSON (a proxy page). Keep the real HTTP status either way.
      const env = safeEnvelope(text);
      const details = env.details ?? {};
      const code = typeof details['code'] === 'string' ? details['code'] : 'http_error';
      throw new GyvarError(res.status, code, env.message ?? `Request failed with HTTP ${res.status}`, details);
    }
    return parseBody(text, res.status) as T;
  }
}

/** Base for resource groups. Single objects arrive wrapped as { data }; `one` unwraps them. */
abstract class Resource {
  protected readonly client: Gyvar;

  constructor(client: Gyvar) {
    this.client = client;
  }

  protected async one<T = Json>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
    const opts: { body?: unknown; headers?: Record<string, string> } = {};
    if (body !== undefined) opts.body = body;
    if (headers) opts.headers = headers;
    const res = await this.client.request<{ data: T } | undefined>(method, path, opts);
    return res?.data as T;
  }

  protected page<T = Json>(path: string, params?: ListParams): Promise<Page<T>> {
    return this.client.request<Page<T>>('GET', withQuery(path, params as Record<string, QueryValue>));
  }
}

export class Transactions extends Resource {
  /** Keyset-paginated feed of inbound and outbound transactions, newest first. */
  list(params: ListParams = {}): Promise<Page> {
    return this.page('/v1/transactions', params);
  }
  get(id: string): Promise<Json> {
    return this.one('GET', `/v1/transactions/${encodeURIComponent(id)}`);
  }
  getByReference(reference: string): Promise<Json> {
    return this.one('GET', `/v1/transactions/reference/${encodeURIComponent(reference)}`);
  }
}

export class Addresses extends Resource {
  /**
   * Addresses are per chain, never per asset. `reference` is your idempotency key: the same
   * reference returns the same address. Omit it for the standing per-chain address.
   */
  create(input: { chain: string; reference?: string; label?: string }): Promise<Json> {
    return this.one('POST', '/v1/addresses', input);
  }
  list(params: ListParams = {}): Promise<Page> {
    return this.page('/v1/addresses', params);
  }
}

export class Balances extends Resource {
  /** Balances, one entry per asset. */
  list(): Promise<Json[]> {
    return this.one<Json[]>('GET', '/v1/balances');
  }
}

export class Corridors extends Resource {
  /** Live payout corridors. Unwrapped from the { data } envelope. */
  list(): Promise<Json[]> {
    return this.one<Json[]>('GET', '/v1/corridors');
  }
  banks(country: string): Promise<Json[]> {
    return this.one<Json[]>('GET', `/v1/corridors/${encodeURIComponent(country)}/banks`);
  }
}

export class Beneficiaries extends Resource {
  list(params: ListParams = {}): Promise<Page> {
    return this.page('/v1/beneficiaries', params);
  }
  get(id: string): Promise<Json> {
    return this.one('GET', `/v1/beneficiaries/${encodeURIComponent(id)}`);
  }
}

export class Customers extends Resource {
  /** Creates a customer. Receive capability. Pass idempotencyKey so a retry cannot duplicate one. */
  create(input: Record<string, unknown>, opts: IdempotentOptions = {}): Promise<Json> {
    const headers = opts.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : undefined;
    return this.one('POST', '/v1/customers', input, headers);
  }
  list(params: ListParams = {}): Promise<Page> {
    return this.page('/v1/customers', params);
  }
  get(id: string): Promise<Json> {
    return this.one('GET', `/v1/customers/${encodeURIComponent(id)}`);
  }
  getByReference(reference: string): Promise<Json> {
    return this.one('GET', `/v1/customers/reference/${encodeURIComponent(reference)}`);
  }
  /** Partial update: send only the fields that change. */
  update(id: string, patch: Record<string, unknown>): Promise<Json> {
    return this.one('PATCH', `/v1/customers/${encodeURIComponent(id)}`, patch);
  }
}

export class Lightning extends Resource {
  /**
   * Creates a single-use Lightning invoice. `reference` is required and is the idempotency key:
   * a retry with the same reference returns the same invoice rather than minting a second one.
   */
  createInvoice(input: { amount_sat: number; reference: string; [field: string]: unknown }): Promise<Json> {
    return this.one('POST', '/v1/lightning/invoices', input);
  }
}

export class Payouts extends Resource {
  /**
   * Status of a payout. Read-only: creating, cancelling and re-routing payouts need the money
   * capability and are not part of this SDK.
   */
  get(id: string): Promise<Json> {
    return this.one('GET', `/v1/payouts/${encodeURIComponent(id)}`);
  }
}

export interface VirtualAccountInput {
  customer_id: string;
  currency: string;
  reference?: string;
  bvn?: string;
  date_of_birth?: string;
  registration_number?: string;
  representative?: { first_name: string; last_name: string };
}

export class VirtualAccounts extends Resource {
  /**
   * Requires the virtual_accounts capability on the key. A key without it gets a 403 with
   * code capability_required, which is the same error the receive routes return.
   */
  /** `currency` is required and is never defaulted, so name it explicitly (for example 'NGN'). */
  create(input: VirtualAccountInput, opts: IdempotentOptions = {}): Promise<Json> {
    const headers = opts.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : undefined;
    return this.one('POST', '/v1/virtual-accounts', input, headers);
  }
  list(params: ListParams = {}): Promise<Page> {
    return this.page('/v1/virtual-accounts', params);
  }
  get(id: string): Promise<Json> {
    return this.one('GET', `/v1/virtual-accounts/${encodeURIComponent(id)}`);
  }
}

export type CheckoutOrderInput = Record<string, unknown>;

export interface IdempotentOptions {
  /**
   * Makes a retried create safe: the same key returns the same order instead of a second one.
   * Never share a key between live and sandbox.
   */
  idempotencyKey?: string;
}

export class Checkout extends Resource {
  readonly orders: CheckoutOrders;

  constructor(client: Gyvar) {
    super(client);
    this.orders = new CheckoutOrders(client);
  }
}

export class CheckoutOrders extends Resource {
  create(input: CheckoutOrderInput, opts: IdempotentOptions = {}): Promise<Json> {
    const headers = opts.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : undefined;
    return this.one('POST', '/v1/checkout/orders', input, headers);
  }
  list(params: ListParams = {}): Promise<Page> {
    return this.page('/v1/checkout/orders', params);
  }
  get(id: string): Promise<Json> {
    return this.one('GET', `/v1/checkout/orders/${encodeURIComponent(id)}`);
  }
  getByReference(reference: string): Promise<Json> {
    return this.one('GET', `/v1/checkout/orders/reference/${encodeURIComponent(reference)}`);
  }
  cancel(id: string): Promise<Json> {
    return this.one('POST', `/v1/checkout/orders/${encodeURIComponent(id)}/cancel`);
  }
}
