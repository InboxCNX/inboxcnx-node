import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { NAMESPACES } from '../src/generated/operations.gen.js';
import * as generated from '../src/generated/sdk.gen.js';
import { Inboxcnx } from '../src/index.js';

function recorder(
  respond: (request: Request) => Response | Promise<Response> = () => Response.json({}),
) {
  const requests: Request[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push(request);
    return respond(request);
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, requests };
}

/** A fetch that never answers, only rejects when its signal aborts. */
const hanging: typeof fetch = (input, init) =>
  new Promise((_, reject) => {
    const signal = init?.signal ?? (input as Request).signal;
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });

describe('Inboxcnx', () => {
  it('sends the credential as Bearer and identifies itself', async () => {
    const { fetch, requests } = recorder();
    await new Inboxcnx({ apiKey: 'icnx_secret', fetch }).identity.getMe();
    expect(requests[0]?.headers.get('authorization')).toBe('Bearer icnx_secret');
    expect(requests[0]?.headers.get('user-agent')).toBe(`inboxcnx-node/${Inboxcnx.VERSION}`);
    expect(Inboxcnx.VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('reaches every operation through the namespace of its tag, once', () => {
    const inboxcnx = new Inboxcnx({ apiKey: 'k' });
    const table: Record<string, Record<string, string>> = NAMESPACES;
    const reached = Object.entries(table).flatMap(([ns, methods]) =>
      Object.entries(methods).map(([method, id]) => {
        expect(typeof Reflect.get(Reflect.get(inboxcnx, ns), method)).toBe('function');
        return id;
      }),
    );
    expect(reached.sort()).toEqual(Object.keys(generated).sort());
    expect(table.messages?.list).toBe('listMessages');
    expect(table.locks?.setMessageLock).toBe('setMessageLock');
    expect(table.templatesSignatures).toBeDefined();
    // The hand-written helpers must not hide a generated operation.
    expect(table.messages).not.toHaveProperty('updateMany');
    expect(table.messages).not.toHaveProperty('sendWithFiles');
    expect(table.threads).not.toHaveProperty('messages');
  });

  it('ships the version of its package.json', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    expect(Inboxcnx.VERSION).toBe(pkg.version);
  });

  it('calls the production API unless told otherwise', async () => {
    const { fetch, requests } = recorder();
    await new Inboxcnx({ apiKey: 'k', fetch }).identity.getMe();
    await new Inboxcnx({ apiKey: 'k', fetch, baseUrl: 'http://localhost:8080' }).identity.getMe();
    expect(requests.map((r) => r.url)).toEqual([
      'https://api.inboxcnx.com/v1/me',
      'http://localhost:8080/v1/me',
    ]);
  });

  it('fills path and query and returns the parsed body', async () => {
    const message = { id: 'msg_1', subject: 'Hello' };
    const { fetch, requests } = recorder(() => Response.json(message));
    const result = await new Inboxcnx({ apiKey: 'k', fetch }).messages.get({
      path: { id: 'msg_1' },
      query: { bodyFormat: 'markdown' },
    });
    expect(result).toEqual(message);
    expect(requests[0]?.method).toBe('GET');
    expect(requests[0]?.url).toBe('https://api.inboxcnx.com/v1/messages/msg_1?bodyFormat=markdown');
  });

  it('sends a JSON body', async () => {
    const { fetch, requests } = recorder(() => Response.json({ id: 'drf_1' }, { status: 201 }));
    await new Inboxcnx({ apiKey: 'k', fetch }).drafts.create({
      path: { id: 'mbx_1' },
      body: { subject: 'Hi' },
    });
    expect(requests[0]?.headers.get('content-type')).toBe('application/json');
    expect(await requests[0]?.json()).toEqual({ subject: 'Hi' });
  });

  it('takes signal, headers, timeoutMs and maxRetries per request', async () => {
    const controller = new AbortController();
    const pending = new Inboxcnx({ apiKey: 'k', fetch: hanging }).identity.getMe({
      signal: controller.signal,
    });
    controller.abort(new Error('stop'));
    await expect(pending).rejects.toThrow('stop');

    const { fetch, requests } = recorder();
    await new Inboxcnx({ apiKey: 'k', fetch }).identity.getMe({ headers: { 'X-Trace': 't1' } });
    expect(requests[0]?.headers.get('x-trace')).toBe('t1');

    const slow = new Inboxcnx({ apiKey: 'k', fetch: hanging, timeoutMs: 60_000 });
    await expect(slow.identity.getMe({ timeoutMs: 20 })).rejects.toMatchObject({
      name: 'TimeoutError',
    });

    const failing = recorder(() =>
      Response.json({ error: { code: 'x', message: 'y' } }, { status: 503 }),
    );
    await expect(
      new Inboxcnx({ apiKey: 'k', fetch: failing.fetch, maxRetries: 2 }).identity.getMe({
        maxRetries: 0,
      }),
    ).rejects.toMatchObject({ status: 503 });
    expect(failing.requests).toHaveLength(1);
  });
});
