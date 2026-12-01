import { createHash, createPrivateKey, randomBytes, sign as edSign } from 'node:crypto';

/** The four headers every signed /v1 request carries. */
export const HEADER = {
  key: 'X-Gyvar-Key',
  timestamp: 'X-Gyvar-Timestamp',
  nonce: 'X-Gyvar-Nonce',
  signature: 'X-Gyvar-Signature',
} as const;

// Fixed PKCS#8 wrapper for an Ed25519 private key. Only the 32-byte seed after it varies.
const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

/**
 * Reads the private key the way gyvar-keygen prints it: base64 of the 32-byte seed.
 * A 64-byte seed||public form is also accepted and its first 32 bytes are used.
 */
export function loadSeed(privateKeyBase64: string): Buffer {
  const raw = Buffer.from(privateKeyBase64.trim(), 'base64');
  if (raw.length !== 32 && raw.length !== 64) {
    throw new Error('Gyvar private key must be base64 of a 32-byte seed (or 64-byte seed||public).');
  }
  return raw.subarray(0, 32);
}

export function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * The exact bytes that get signed. Six lines joined by "\n", no trailing newline.
 * `uri` is the request target as sent: path and query, verbatim, never normalised.
 */
export function canonicalString(
  method: string,
  uri: string,
  bodyHash: string,
  timestamp: string,
  nonce: string,
  keyId: string,
): string {
  return [method.toUpperCase(), uri, bodyHash, timestamp, nonce, keyId].join('\n');
}

export interface SignInput {
  method: string;
  /** Path and query exactly as they will be sent, e.g. "/v1/transactions?limit=50". */
  uri: string;
  /** The exact body bytes that will be sent. Empty string when there is no body. */
  body: string;
  keyId: string;
  seed: Buffer;
  /** Unix seconds. Defaults to now. */
  timestamp?: number;
  /** 16 to 128 characters. Defaults to 32 random hex characters. */
  nonce?: string;
}

/** Returns the four headers for one request. Call once per request; never reuse a nonce. */
export function signRequest(input: SignInput): Record<string, string> {
  const timestamp = String(input.timestamp ?? Math.floor(Date.now() / 1000));
  const nonce = input.nonce ?? randomBytes(16).toString('hex');
  const canonical = canonicalString(
    input.method,
    input.uri,
    sha256Hex(input.body),
    timestamp,
    nonce,
    input.keyId,
  );
  const key = createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, input.seed]),
    format: 'der',
    type: 'pkcs8',
  });
  const signature = edSign(null, Buffer.from(canonical, 'utf8'), key).toString('base64');
  return {
    [HEADER.key]: input.keyId,
    [HEADER.timestamp]: timestamp,
    [HEADER.nonce]: nonce,
    [HEADER.signature]: signature,
  };
}
