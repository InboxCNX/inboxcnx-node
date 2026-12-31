import { toInboxcnxError } from './errors.js';
import { createConfig, createClient as createGeneratedClient } from './generated/client/index.js';
import {
  API_VERSION,
  BINARY_OPERATIONS,
  IDEMPOTENT_OPERATIONS,
  type InboxCNXOperations,
  NAMESPACES,
  type OperationResponses,
} from './generated/operations.gen.js';
import * as operations from './generated/sdk.gen.js';
import { VERSION } from './version.js';

export type { InboxCNXOperations } from './generated/operations.gen.js';

/** Options of `new InboxCNX(…)`. */
export type InboxCNXOptions = {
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

/** A downloaded file: its bytes as they arrive, with the type and name the response names. */
export type Download = {
  /** The file's bytes, not yet read. */
  body: ReadableStream<Uint8Array>;
  /** The `Content-Type` of the response, as the sender of the mail declared it. */
  contentType: string | null;
  /** The file name from `Content-Disposition`. */
  filename: string | null;
};

/** Options every call takes besides its own parameters. */
export type RequestOptions = {
  /** Aborts the call, retries included. */
  signal?: AbortSignal;
  /** Sent with this call. An `Idempotency-Key` here replaces the generated one. */
  headers?: Record<string, string>;
  /** The client's `timeoutMs`, for this call. */
  timeoutMs?: number;
  /** The client's `maxRetries`, for this call. */
  maxRetries?: number;
};

type Operations = typeof operations;
type OperationName = keyof OperationResponses;
type BinaryOperation = (typeof BINARY_OPERATIONS)[number];

// Set by the client itself, so not part of a call's options. It also fills both
// header parameters, X-InboxCNX-Version and a missing Idempotency-Key.
type ClientManaged =
  'client' | 'throwOnError' | 'responseStyle' | 'fetch' | 'baseUrl' | 'auth' | 'meta';
type CallOptions<K extends OperationName> = Omit<
  NonNullable<Parameters<Operations[K]>[0]>,
  ClientManaged | keyof RequestOptions
> &
  RequestOptions &
  // A download always streams, so it takes no `parseAs`.
  (K extends BinaryOperation ? { parseAs?: never } : unknown);
type Result<K extends OperationName> = OperationResponses[K][keyof OperationResponses[K]];
type Output<K extends OperationName> = K extends BinaryOperation ? Download : Result<K>;
// A call with `parseAs: 'stream'` hands back the body unread.
type StreamOptions<K extends OperationName> = CallOptions<K> & { parseAs: 'stream' };
/**
 * The method of one operation: its options in, its response body out. Two
 * signatures without a type parameter, so an unknown name in the options does
 * not compile.
 */
export type Call<K extends OperationName> = undefined extends Parameters<Operations[K]>[0]
  ? {
      (options: StreamOptions<K>): Promise<ReadableStream<Uint8Array>>;
      (options?: CallOptions<K>): Promise<Output<K>>;
    }
  : {
      (options: StreamOptions<K>): Promise<ReadableStream<Uint8Array>>;
      (options: CallOptions<K>): Promise<Output<K>>;
    };

type Namespaces = typeof NAMESPACES;

/** An operation as `namespace.method`, such as `messages.send`. */
export type OperationPath = {
  [N in keyof Namespaces]: `${N & string}.${keyof Namespaces[N] & string}`;
}[keyof Namespaces];

const RETRY_STATUSES = new Set([408, 429, 502, 503, 504]);
const BASE_DELAY_MS = 500;
const MAX_DELAY_MS = 8_000;
const MAX_RETRY_AFTER_MS = 60_000;

/** Delay before retry number `attempt` (0-based): `Retry-After` when given, else exponential backoff with full jitter. */
function retryDelay(response: Response | null, attempt: number): number {
  const header = response?.headers.get('retry-after');
  if (header) {
    const seconds = Number(header);
    const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
    if (!Number.isNaN(ms)) return Math.max(0, ms);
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

// What can end a call, kept for as long as its response body is read. A combined
// signal and a Request hold their sources weakly: a collected one never aborts.
const sources = new WeakMap<ReadableStream, unknown>();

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
    return send(request, signals, input);
  };

  async function send(
    request: Request,
    signals: AbortSignal[],
    input: RequestInfo | URL,
  ): Promise<Response> {
    const signal = AbortSignal.any(signals);
    const retryable = request.method === 'GET' || request.headers.has('idempotency-key');
    for (let retry = 0; ; retry++) {
      const last = !retryable || retry >= maxRetries;
      let response: Response | null = null;
      try {
        response = await baseFetch(last ? request : request.clone(), { signal });
        if (response.body) sources.set(response.body, { input, request, signals });
      } catch (error) {
        if (signal.aborted || last) throw signal.aborted ? signal.reason : error;
      }
      if (response?.ok) return response;
      if (response && (last || !RETRY_STATUSES.has(response.status))) {
        throw await toInboxcnxError(response, signal);
      }
      const delay = retryDelay(response, retry);
      // Only Retry-After asks for more than the backoff gives, and only a response carries it.
      if (delay > MAX_RETRY_AFTER_MS && response) throw await toInboxcnxError(response, signal);
      await response?.body?.cancel();
      await sleep(delay, signal);
    }
  }
}

/** The file name of a `Content-Disposition` header: `filename*` (RFC 6266) first, else `filename`. */
function filenameOf(disposition: string | null): string | null {
  if (!disposition) return null;
  const extended = /filename\*\s*=\s*utf-8''([^;]+)/i.exec(disposition)?.[1];
  if (extended) {
    try {
      return decodeURIComponent(extended.trim());
    } catch {
      // A malformed escape falls back to the plain `filename`.
    }
  }
  const plain = /filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;\s]+))/i.exec(disposition);
  if (!plain) return null;
  return plain[1]?.replace(/\\(.)/g, '$1') ?? plain[2] ?? null;
}

function toDownload(result: { data: ReadableStream<Uint8Array>; response: Response }): Download {
  return {
    body: result.data,
    contentType: result.response.headers.get('content-type'),
    filename: filenameOf(result.response.headers.get('content-disposition')),
  };
}

/** The query with each object value JSON-encoded, the only form the API reads an object filter in. */
function encodeObjects(query: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(query).map(([name, value]) => {
      const plain = value && typeof value === 'object' && !Array.isArray(value);
      return [name, plain && !(value instanceof Date) ? JSON.stringify(value) : value];
    }),
  );
}

/** Binds every generated operation to one configured client, grouped into the namespaces of their tags. */
export function bindOperations(options: InboxCNXOptions): InboxCNXOperations {
  const client = createGeneratedClient(
    createConfig({
      baseUrl: options.baseUrl ?? 'https://api.inboxcnx.com',
      auth: options.apiKey,
      headers: { 'User-Agent': `inboxcnx-node/${VERSION}`, 'X-InboxCNX-Version': API_VERSION },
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
    bound[name] = (
      call: RequestOptions & { body?: unknown; query?: Record<string, unknown> } = {},
    ) => {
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
      const download = binary.has(name);
      const result = (operation as (o: unknown) => Promise<unknown>)({
        ...rest,
        ...(rest.query && { query: encodeObjects(rest.query) }),
        // A file is streamed to the caller, never read into memory first, and
        // its type and name come from the response headers.
        ...(download && { parseAs: 'stream', responseStyle: 'fields' }),
        headers,
        client,
        fetch: transport(
          baseFetch,
          timeoutMs ?? options.timeoutMs,
          maxRetries ?? options.maxRetries ?? 2,
        ),
      });
      return download
        ? result.then((r) => toDownload(r as Parameters<typeof toDownload>[0]))
        : result;
    };
  }
  const table: Record<string, Record<string, string>> = NAMESPACES;
  const grouped = Object.fromEntries(
    Object.entries(table).map(([ns, methods]) => [
      ns,
      Object.fromEntries(Object.entries(methods).map(([method, id]) => [method, bound[id]])),
    ]),
  );
  return grouped as InboxCNXOperations;
}
