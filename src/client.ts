import { readFileSync } from 'node:fs';
import { toInboxcnxError } from './errors.js';
import { createConfig, createClient as createGeneratedClient } from './generated/client/index.js';
import {
  BINARY_OPERATIONS,
  IDEMPOTENT_OPERATIONS,
  type OperationResponses,
} from './generated/operations.gen.js';
import * as operations from './generated/sdk.gen.js';

export const VERSION: string = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;

export type InboxcnxOptions = {
  /** An API key (`icnx_…`) or an access token (`icnxt_…`). */
  apiKey: string;
  /** Defaults to `https://api.inboxcnx.com`. */
  baseUrl?: string;
  /** Defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** Time for one call, retries included. No limit by default. */
  timeoutMs?: number;
  /** Retries after a retryable failure. Defaults to 2. */
  maxRetries?: number;
};

/** Options every call takes besides its own parameters. */
export type RequestOptions = {
  signal?: AbortSignal;
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxRetries?: number;
};

type Operations = typeof operations;
type OperationName = keyof OperationResponses;

// Set by the client itself, so not part of a call's options. The only header
// parameter, Idempotency-Key, is filled by the client when missing.
type ClientManaged =
  | 'client'
  | 'throwOnError'
  | 'responseStyle'
  | 'fetch'
  | 'baseUrl'
  | 'auth'
  | 'meta';
type CallOptions<K extends OperationName> = Omit<
  NonNullable<Parameters<Operations[K]>[0]>,
  ClientManaged | keyof RequestOptions
> &
  RequestOptions;
type Result<K extends OperationName> = OperationResponses[K][keyof OperationResponses[K]];
// `parseAs: 'stream'` hands back the body unread, whatever the operation returns.
type Output<K extends OperationName, O> = O extends { parseAs: 'stream' }
  ? ReadableStream<Uint8Array>
  : Result<K>;
type Call<K extends OperationName> = undefined extends Parameters<Operations[K]>[0]
  ? <O extends CallOptions<K> = CallOptions<K>>(options?: O) => Promise<Output<K, O>>
  : <O extends CallOptions<K>>(options: O) => Promise<Output<K, O>>;

/** Every operation of the API, each returning its response body and throwing `InboxcnxError` outside 2xx. */
export type InboxcnxOperations = { [K in OperationName]: Call<K> };

const RETRY_STATUSES = new Set([408, 429, 502, 503, 504]);
const BASE_DELAY_MS = 500;
const MAX_DELAY_MS = 8_000;
const MAX_RETRY_AFTER_MS = 60_000;

/** Delay before retry number `attempt` (0-based): `Retry-After` when given, else exponential backoff with full jitter. */
function retryDelay(response: Response | null, attempt: number): number | null {
  const header = response?.headers.get('retry-after');
  if (header) {
    const seconds = Number(header);
    const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
    if (!Number.isNaN(ms)) return ms > MAX_RETRY_AFTER_MS ? null : Math.max(0, ms);
  }
  return Math.random() * Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** attempt);
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * The transport under every call: timeout, retries and the error mapping.
 * Retries only what is safe to repeat: a GET, or a request with an
 * Idempotency-Key, which the server answers once however often it arrives.
 */
function transport(baseFetch: typeof fetch, timeoutMs: number | undefined, maxRetries: number) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const signals = [request.signal];
    if (timeoutMs !== undefined) signals.push(AbortSignal.timeout(timeoutMs));
    return send(request, AbortSignal.any(signals));
  };

  async function send(request: Request, signal: AbortSignal): Promise<Response> {
    const retryable = request.method === 'GET' || request.headers.has('idempotency-key');
    for (let retry = 0; ; retry++) {
      const last = !retryable || retry >= maxRetries;
      let response: Response | null = null;
      try {
        response = await baseFetch(last ? request : request.clone(), { signal });
      } catch (error) {
        if (signal.aborted || last) throw signal.aborted ? signal.reason : error;
      }
      if (response?.ok) return response;
      if (response && (last || !RETRY_STATUSES.has(response.status))) {
        throw await toInboxcnxError(response, signal);
      }
      const delay = retryDelay(response, retry);
      if (delay === null) throw await toInboxcnxError(response as Response, signal);
      await response?.body?.cancel();
      await sleep(delay, signal);
    }
  }
}

/** Binds every generated operation to one configured client. */
export function bindOperations(options: InboxcnxOptions): InboxcnxOperations {
  const client = createGeneratedClient(
    createConfig({
      baseUrl: options.baseUrl ?? 'https://api.inboxcnx.com',
      auth: options.apiKey,
      headers: { 'User-Agent': `inboxcnx-node/${VERSION}` },
      responseStyle: 'data',
      throwOnError: true,
    }),
  );
  const baseFetch = options.fetch ?? globalThis.fetch;
  const idempotent = new Set<string>(IDEMPOTENT_OPERATIONS);
  const binary = new Set<string>(BINARY_OPERATIONS);
  const bound: Record<string, unknown> = {};
  for (const [name, operation] of Object.entries(operations)) {
    if (typeof operation !== 'function') continue;
    bound[name] = (call: RequestOptions & { body?: unknown } = {}) => {
      const { timeoutMs, maxRetries, ...rest } = call;
      const headers = { ...rest.headers };
      const given = new Set(Object.keys(headers).map((h) => h.toLowerCase()));
      if (idempotent.has(name) && !given.has('idempotency-key')) {
        headers['Idempotency-Key'] = crypto.randomUUID();
      }
      // The generated upload operations default to a wildcard, which the API refuses.
      if (rest.body instanceof Blob && !given.has('content-type')) {
        headers['Content-Type'] = rest.body.type || 'application/octet-stream';
      }
      return (operation as (o: unknown) => Promise<unknown>)({
        // Otherwise the file's own content type decides how it is parsed.
        ...(binary.has(name) && { parseAs: 'blob' }),
        ...rest,
        headers,
        client,
        fetch: transport(
          baseFetch,
          timeoutMs ?? options.timeoutMs,
          maxRetries ?? options.maxRetries ?? 2,
        ),
      });
    };
  }
  return bound as InboxcnxOperations;
}
