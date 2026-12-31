import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  API_VERSION,
  ApiError,
  can,
  type Download,
  folderOf,
  InboxCNX,
  isSent,
  paginate,
  replaceCidLinks,
  type Structure,
  structureView,
  verifyWebhook,
  WebhookError,
} from '../src/index.js';

// The batch limit comes from the spec. The cases split at a smaller one.
const { BATCH_MAX } = vi.hoisted(() => ({ BATCH_MAX: 2 }));
vi.mock('../src/generated/operations.gen.js', async (original) => ({
  ...(await original<object>()),
  MESSAGE_BATCH_MAX_IDS: BATCH_MAX,
}));

// Runs the language-neutral cases in test/cases/ (docs/helpers.md) against
// the helpers, with a fake fetch that answers from the case's responses.

const load = <T>(file: string): T[] =>
  JSON.parse(readFileSync(new URL(`./cases/${file}`, import.meta.url), 'utf8'));

type FakeResponse = {
  status?: number;
  headers?: Record<string, string>;
  body?: unknown;
  text?: string;
  networkError?: boolean;
  noResponse?: boolean;
  noBody?: boolean;
};
type ExpectedError = {
  status: number;
  code: string;
  message: string;
  requestId: string | null;
  details: Record<string, unknown>;
};

/** Rejects when the signal aborts, never resolves. */
const aborted = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });

function fakeFetch(responses: FakeResponse[]) {
  const requests: Request[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push(request);
    const next = responses[requests.length - 1];
    if (!next) throw new Error(`unexpected request ${requests.length}`);
    if (next.networkError) throw new TypeError('fetch failed');
    if (next.noResponse) return aborted(request.signal);
    if (next.noBody) {
      const body = new ReadableStream({ pull: () => aborted(request.signal) });
      return new Response(body, { status: next.status });
    }
    const body = next.text ?? JSON.stringify(next.body);
    return new Response(body, {
      status: next.status ?? 200,
      headers: { 'Content-Type': 'application/json', ...next.headers },
    });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, requests };
}

function expectError(error: unknown, expected: ExpectedError) {
  expect(error).toBeInstanceOf(ApiError);
  const e = error as ApiError;
  expect({
    status: e.status,
    code: e.code,
    message: e.message,
    requestId: e.requestId,
    details: e.details,
  }).toEqual(expected);
}

/** Runs a promise to completion while fake timers fire every pending delay. */
async function settle<T>(promise: Promise<T>): Promise<{ value?: T; error?: unknown }> {
  const outcome = promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await vi.runAllTimersAsync();
  return outcome;
}

describe('requests', () => {
  type Case = {
    name: string;
    client?: { maxRetries?: number; timeoutMs?: number };
    call: {
      operation: string;
      options: Record<string, unknown>;
      file?: { content: string; type?: string };
    };
    responses: FakeResponse[];
    expect: {
      result?: unknown;
      error?: ExpectedError;
      networkError?: boolean;
      timeout?: boolean;
      download?: { body: string; contentType: string | null; filename: string | null };
      contentType?: string;
      requests: number;
      delaysMs?: number[];
      delaysMaxMs?: number[];
      idempotencyKey?: 'absent' | 'generated' | string;
    };
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  for (const c of load<Case>('requests.json')) {
    it(c.name, async () => {
      const { fetch, requests } = fakeFetch(c.responses);
      const delays: number[] = [];
      const realSetTimeout = globalThis.setTimeout;
      vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
        delays.push(ms ?? 0);
        return realSetTimeout(fn, ms);
      }) as typeof setTimeout);
      const client = new InboxCNX({ apiKey: 'icnx_test', fetch, ...c.client }) as unknown as Record<
        string,
        Record<string, (o: unknown) => Promise<unknown>>
      >;
      const [ns = '', method = ''] = c.call.operation.split('.');
      const call = client[ns]?.[method];
      if (!call) throw new Error(`no operation ${c.call.operation}`);
      const { value, error } = await settle(
        call(
          c.call.file
            ? {
                ...c.call.options,
                body: new Blob([c.call.file.content], { type: c.call.file.type }),
              }
            : c.call.options,
        ),
      );

      if (c.expect.error) expectError(error, c.expect.error);
      else if (c.expect.networkError) expect(error).toBeInstanceOf(TypeError);
      else if (c.expect.timeout) expect(error).toMatchObject({ name: 'TimeoutError' });
      else if (c.expect.download) {
        expect(error).toBeUndefined();
        const { body, ...meta } = value as Download;
        expect(body).toBeInstanceOf(ReadableStream);
        expect({ body: await new Response(body).text(), ...meta }).toEqual(c.expect.download);
      } else {
        expect(error).toBeUndefined();
        expect(value).toEqual(c.expect.result);
      }
      expect(requests).toHaveLength(c.expect.requests);
      if (c.expect.delaysMs) expect(delays).toEqual(c.expect.delaysMs);
      if (c.expect.delaysMaxMs) {
        expect(delays).toHaveLength(c.expect.delaysMaxMs.length);
        delays.forEach((d, i) => {
          expect(d).toBeGreaterThanOrEqual(0);
          expect(d).toBeLessThanOrEqual(c.expect.delaysMaxMs?.[i] ?? 0);
        });
      }
      if (c.expect.contentType) {
        expect(requests[0]?.headers.get('content-type')).toBe(c.expect.contentType);
      }
      if (c.call.file) expect(await requests[0]?.text()).toBe(c.call.file.content);
      const keys = requests.map((r) => r.headers.get('idempotency-key'));
      if (c.expect.idempotencyKey === 'absent') expect(keys.every((k) => k === null)).toBe(true);
      else if (c.expect.idempotencyKey === 'generated') {
        expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
        expect(new Set(keys).size).toBe(1);
      } else if (c.expect.idempotencyKey) {
        expect(keys.every((k) => k === c.expect.idempotencyKey)).toBe(true);
      }
    });
  }
});

describe('paginate', () => {
  type Case = {
    name: string;
    pages: FakeResponse[];
    expect: { items: unknown[]; cursors: (string | null)[]; error?: ExpectedError };
  };

  for (const c of load<Case>('paginate.json')) {
    it(c.name, async () => {
      const { fetch, requests } = fakeFetch(c.pages);
      const inboxcnx = new InboxCNX({ apiKey: 'icnx_test', fetch, maxRetries: 0 });
      const items: unknown[] = [];
      let error: unknown;
      try {
        for await (const item of paginate((cursor) =>
          inboxcnx.messages.list({ query: cursor ? { cursor } : {} }),
        )) {
          items.push(item);
        }
      } catch (e) {
        error = e;
      }
      expect(items).toEqual(c.expect.items);
      expect(requests.map((r) => new URL(r.url).searchParams.get('cursor'))).toEqual(
        c.expect.cursors,
      );
      if (c.expect.error) expectError(error, c.expect.error);
      else expect(error).toBeUndefined();
    });
  }
});

describe('verifyWebhook', () => {
  type Case = {
    name: string;
    now: number;
    secret: string;
    body: string;
    header: string | null;
    version?: string;
    expect: { event?: unknown; error?: boolean };
  };

  afterEach(() => {
    vi.useRealTimers();
  });

  for (const c of load<Case>('webhooks.json')) {
    it(c.name, () => {
      vi.useFakeTimers({ toFake: ['Date'], now: c.now * 1000 });
      const version = c.version?.replace('{apiVersion}', API_VERSION);
      const run = () => verifyWebhook(c.body, c.header, c.secret, version);
      if (c.expect.error) expect(run).toThrow(WebhookError);
      else {
        expect(run()).toEqual(c.expect.event);
        expect(
          verifyWebhook(new TextEncoder().encode(c.body), c.header, c.secret, version),
        ).toEqual(c.expect.event);
      }
    });
  }
});

describe('structureView', () => {
  type Case = {
    name: string;
    structure: Structure | null;
    threadMessages: { id: string; internetMessageId: string | null }[];
    expect: {
      view?: null;
      own?: unknown[];
      embedded?: { partId: number; depth: number; messageId: string | null }[];
    };
  };

  for (const c of load<Case>('structure.json')) {
    it(c.name, () => {
      const view = structureView(c.structure, c.threadMessages);
      if (c.expect.view === null) {
        expect(view).toBeNull();
        return;
      }
      expect(view?.own).toEqual(c.expect.own);
      expect(
        view?.embedded.map((e) => ({
          partId: e.part.id,
          depth: e.depth,
          messageId: e.message?.id ?? null,
        })),
      ).toEqual(c.expect.embedded);
    });
  }
});

describe('mail helpers', () => {
  type Case = {
    name: string;
    helper: string;
    args: unknown[];
    batchMax?: number;
    files?: { content: string; type: string; name: string; cid?: string }[];
    toUrl?: string;
    responses?: FakeResponse[];
    expect: {
      result?: unknown;
      items?: unknown[];
      thrown?: boolean;
      error?: ExpectedError;
      requests?: {
        method: string;
        url: string;
        body?: unknown;
        text?: string;
        contentType?: string;
      }[];
    };
  };

  for (const c of load<Case>('mail.json')) {
    it(c.name, async () => {
      if (c.batchMax !== undefined) expect(c.batchMax).toBe(BATCH_MAX);
      const { fetch, requests } = fakeFetch(c.responses ?? []);
      const inboxcnx = new InboxCNX({ apiKey: 'icnx_test', fetch, maxRetries: 0 });
      const args = [...c.args];
      if (c.files) {
        args.push(
          c.files.map(({ content, type, ...f }) => ({ ...f, file: new Blob([content], { type }) })),
        );
      }
      if (c.toUrl) {
        const pattern = c.toUrl;
        args.push((a: { id: string }) => pattern.replace('{id}', a.id));
      }
      const helpers: Record<string, (...a: unknown[]) => unknown> = {
        'messages.updateMany': (...a) => Reflect.apply(inboxcnx.messages.updateMany, null, a),
        'messages.sendWithFiles': (...a) => Reflect.apply(inboxcnx.messages.sendWithFiles, null, a),
        'threads.messages': (...a) => Reflect.apply(inboxcnx.threads.messages, null, a),
        can: (...a) => Reflect.apply(can, null, a),
        replaceCidLinks: (...a) => Reflect.apply(replaceCidLinks, null, a),
        isSent: (...a) => Reflect.apply(isSent, null, a),
        folderOf: (...a) => Reflect.apply(folderOf, null, a),
      };
      const run = helpers[c.helper];
      if (!run) throw new Error(`no helper ${c.helper}`);
      const out = run(...args);

      let value: unknown;
      let error: unknown;
      const items: unknown[] = [];
      try {
        if (c.expect.items)
          for await (const item of out as AsyncIterable<unknown>) items.push(item);
        else value = await out;
      } catch (e) {
        error = e;
      }
      if (c.expect.error) expectError(error, c.expect.error);
      else if (c.expect.thrown) expect(error).toBeInstanceOf(Error);
      else expect(error).toBeUndefined();
      if (c.expect.items) expect(items).toEqual(c.expect.items);
      else if (!c.expect.error) expect(value).toEqual(c.expect.result);

      const sent = await Promise.all(
        requests.map(async (r, i) => {
          const want = c.expect.requests?.[i];
          const url = new URL(r.url);
          return {
            method: r.method,
            url: url.pathname + url.search,
            ...(want?.body !== undefined && { body: await r.json() }),
            ...(want?.text !== undefined && { text: await r.text() }),
            ...(want?.contentType !== undefined && { contentType: r.headers.get('content-type') }),
          };
        }),
      );
      expect(sent).toEqual(c.expect.requests ?? []);
    });
  }
});
