import { createHmac, timingSafeEqual } from 'node:crypto';
import { API_VERSION } from './generated/operations.gen.js';
import type { Webhooks } from './generated/types.gen.js';

/** An event InboxCNX delivers to a webhook endpoint, discriminated by `type`. */
export type WebhookEvent = Webhooks['body'];

/** Thrown by `verifyWebhook` for a delivery that must be rejected. */
export class WebhookError extends Error {
  /** `WebhookError`, also after bundling renames the class. */
  override readonly name = 'WebhookError';
}

const TOLERANCE_SECONDS = 300;

/**
 * Checks the `x-inboxcnx-signature` header of a webhook delivery and returns
 * its event. Throws `WebhookError` for a delivery to reject.
 *
 * Pass the body exactly as received, before any JSON parsing: the signature
 * covers the raw bytes. During a secret rotation the header carries a `v1` per
 * secret, and either matches. A timestamp more than 5 minutes off is refused,
 * so a captured delivery cannot be replayed later.
 *
 * `apiVersion` is the `x-inboxcnx-version` header. `WebhookEvent` describes one
 * version of the API, `API_VERSION`, so a delivery in another one is refused. A
 * delivery without the header passes.
 */
export function verifyWebhook(
  rawBody: string | Uint8Array,
  signatureHeader: string | null | undefined,
  secret: string,
  apiVersion: string | null | undefined,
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
    throw new WebhookError('malformed signature header');
  }
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) {
    throw new WebhookError(`timestamp more than ${TOLERANCE_SECONDS} seconds off`);
  }
  const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest();
  const matches = signatures.some((hex) => {
    const given = Buffer.from(hex, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!matches) throw new WebhookError('signature does not match');
  if (apiVersion && apiVersion !== API_VERSION) {
    throw new WebhookError(
      `webhook in API version ${apiVersion}, this library reads ${API_VERSION}: set apiVersion of the application or of the webhook endpoint to ${API_VERSION}`,
    );
  }
  const text = typeof rawBody === 'string' ? rawBody : new TextDecoder().decode(rawBody);
  return JSON.parse(text) as WebhookEvent;
}
