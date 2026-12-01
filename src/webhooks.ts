import { createHmac, timingSafeEqual } from 'node:crypto';

/** Header carrying the webhook signature. */
export const WEBHOOK_SIGNATURE_HEADER = 'X-Gyvar-Signature';

/** Largest allowed gap between the signed timestamp and now, in seconds. Matches the server. */
export const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;

export class WebhookSignatureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebhookSignatureError';
  }
}

export interface VerifyWebhookInput {
  /** The signing secret, whsec_... The whole string is the HMAC key, prefix included. */
  secret: string;
  /** Raw value of the X-Gyvar-Signature header. */
  signatureHeader: string;
  /** The raw request body, exactly as received. Do not parse or re-serialise it first. */
  body: string | Buffer;
  /** Unix seconds. Defaults to now. */
  now?: number;
  toleranceSeconds?: number;
}

/**
 * Verifies a webhook and returns the parsed event. Verification runs before parsing, because
 * an unverified body is attacker input. Accepts any v1= that matches, so a rotation window
 * with two live secrets works with either.
 */
export function verifyWebhook<T = Record<string, unknown>>(input: VerifyWebhookInput): T {
  const parts = input.signatureHeader.split(',').map((p) => p.trim());
  const ts = parts.find((p) => p.startsWith('t='))?.slice(2);
  const sigs = parts.filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  if (!ts || sigs.length === 0) throw new WebhookSignatureError('Malformed signature header.');

  const secs = Number(ts);
  if (!Number.isInteger(secs)) throw new WebhookSignatureError('Bad timestamp in signature header.');
  const now = input.now ?? Math.floor(Date.now() / 1000);
  const tolerance = input.toleranceSeconds ?? WEBHOOK_TOLERANCE_SECONDS;
  if (secs < now - tolerance || secs > now + tolerance) {
    throw new WebhookSignatureError('Signature timestamp is outside the tolerance window.');
  }

  const bodyBuf = typeof input.body === 'string' ? Buffer.from(input.body, 'utf8') : input.body;
  const want = createHmac('sha256', input.secret)
    .update(`${ts}.`)
    .update(bodyBuf)
    .digest();

  const ok = sigs.some((hex) => {
    if (!/^[0-9a-f]{64}$/i.test(hex)) return false;
    return timingSafeEqual(Buffer.from(hex, 'hex'), want);
  });
  if (!ok) throw new WebhookSignatureError('No signature matched.');

  return JSON.parse(bodyBuf.toString('utf8')) as T;
}
