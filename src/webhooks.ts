import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Webhooks } from './generated/types.gen.js';

/** An event InboxCNX delivers to a webhook endpoint, discriminated by `type`. */
export type WebhookEvent = Webhooks['body'];

/** Thrown by `verifyWebhook` for a delivery that must be rejected. */
export class InboxcnxWebhookError extends Error {
  /** `InboxcnxWebhookError`, also after bundling renames the class. */
  override readonly name = 'InboxcnxWebhookError';
}

const TOLERANCE_SECONDS = 300;

/**
 * Checks the `x-inboxcnx-signature` header of a webhook delivery and returns
 * its event. Throws `InboxcnxWebhookError` for a delivery to reject.
 *
 * Pass the body exactly as received, before any JSON parsing: the signature
 * covers the raw bytes. During a secret rotation the header carries a `v1` per
 * secret, and either matches. A timestamp more than 5 minutes off is refused,
 * so a captured delivery cannot be replayed later.
 */
export function verifyWebhook(
  rawBody: string | Uint8Array,
  signatureHeader: string | null | undefined,
  secret: string,
): WebhookEvent {
  let timestamp: string | undefined;
  const signatures: string[] = [];
  for (const field of (signatureHeader ?? '').split(',')) {
    const eq = field.indexOf('=');
    const key = field.slice(0, eq).trim();
    const value = field.slice(eq + 1).trim();
    if (key === 't') timestamp = value;
    else if (key === 'v1') signatures.push(value);
  }
  if (!timestamp || !/^\d+$/.test(timestamp) || signatures.length === 0) {
    throw new InboxcnxWebhookError('malformed signature header');
  }
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) {
    throw new InboxcnxWebhookError(`timestamp more than ${TOLERANCE_SECONDS} seconds off`);
  }
  const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest();
  const matches = signatures.some((hex) => {
    const given = Buffer.from(hex, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!matches) throw new InboxcnxWebhookError('signature does not match');
  const text = typeof rawBody === 'string' ? rawBody : new TextDecoder().decode(rawBody);
  return JSON.parse(text) as WebhookEvent;
}
