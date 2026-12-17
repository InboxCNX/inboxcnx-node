/** Thrown for every response outside 2xx, after any retries. */
export class InboxcnxError extends Error {
  /** `InboxcnxError`, also after bundling renames the class. */
  override readonly name = 'InboxcnxError';

  constructor(
    /** The HTTP status. */
    readonly status: number,
    /** The stable error code to branch on, such as `draft_etag_mismatch`. `unexpected_response` when the body is not an InboxCNX error. */
    readonly code: string,
    message: string,
    /** Identifies the request; quote it to support. */
    readonly requestId: string | null,
    /** The further fields of `error`, such as the current `etag` of `draft_etag_mismatch`. */
    readonly details: Record<string, unknown>,
  ) {
    super(message);
  }
}

/** Reads an error response into an InboxcnxError. Throws the signal's reason when it aborts the read. */
export async function toInboxcnxError(
  response: Response,
  signal: AbortSignal,
): Promise<InboxcnxError> {
  const headerId = response.headers.get('x-request-id');
  const text = await response.text().catch(() => {
    if (signal.aborted) throw signal.reason;
    return '';
  });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    // Not JSON, such as a proxy's HTML page: reported as unexpected_response below.
  }
  const error = (body as { error?: unknown } | undefined)?.error;
  if (error && typeof error === 'object') {
    const { code, message, requestId, ...details } = error as Record<string, unknown>;
    if (typeof code === 'string' && typeof message === 'string') {
      return new InboxcnxError(
        response.status,
        code,
        message,
        typeof requestId === 'string' ? requestId : headerId,
        details,
      );
    }
  }
  return new InboxcnxError(
    response.status,
    'unexpected_response',
    `HTTP ${response.status}${text ? `: ${text.slice(0, 200)}` : ''}`,
    headerId,
    {},
  );
}
