import { describe, expect, it, vi } from 'vitest';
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
    await new Inboxcnx({ apiKey: 'icnx_secret', fetch }).getMe();
    expect(requests[0]?.headers.get('authorization')).toBe('Bearer icnx_secret');
    expect(requests[0]?.headers.get('user-agent')).toBe(`inboxcnx-node/${Inboxcnx.VERSION}`);
    expect(Inboxcnx.VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('calls the production API unless told otherwise', async () => {
    const { fetch, requests } = recorder();
    await new Inboxcnx({ apiKey: 'k', fetch }).getMe();
    await new Inboxcnx({ apiKey: 'k', fetch, baseUrl: 'http://localhost:8080' }).getMe();
    expect(requests.map((r) => r.url)).toEqual([
      'https://api.inboxcnx.com/v1/me',
      'http://localhost:8080/v1/me',
    ]);
  });

  it('fills path and query and returns the parsed body', async () => {
    const message = { id: 'msg_1', subject: 'Hello' };
    const { fetch, requests } = recorder(() => Response.json(message));
    const result = await new Inboxcnx({ apiKey: 'k', fetch }).getMessage({
      path: { id: 'msg_1' },
      query: { bodyFormat: 'markdown' },
    });
    expect(result).toEqual(message);
    expect(requests[0]?.method).toBe('GET');
    expect(requests[0]?.url).toBe('https://api.inboxcnx.com/v1/messages/msg_1?bodyFormat=markdown');
  });

  it('sends a JSON body', async () => {
    const { fetch, requests } = recorder(() => Response.json({ id: 'drf_1' }, { status: 201 }));
    await new Inboxcnx({ apiKey: 'k', fetch }).createDraft({
      path: { id: 'mbx_1' },
      body: { subject: 'Hi' },
    });
    expect(requests[0]?.headers.get('content-type')).toBe('application/json');
    expect(await requests[0]?.json()).toEqual({ subject: 'Hi' });
  });

  it('streams a download', async () => {
    const { fetch } = recorder(
      () =>
        new Response('From: a@example.com\r\n\r\nHi', {
          headers: { 'Content-Type': 'message/rfc822' },
        }),
    );
    const body = await new Inboxcnx({ apiKey: 'k', fetch }).downloadRawMessage({
      path: { id: 'msg_1' },
      parseAs: 'stream',
    });
    expect(body).toBeInstanceOf(ReadableStream);
    expect(await new Response(body).text()).toBe('From: a@example.com\r\n\r\nHi');
  });

  it('aborts with TimeoutError after timeoutMs', async () => {
    const inboxcnx = new Inboxcnx({ apiKey: 'k', fetch: hanging, timeoutMs: 20 });
    await expect(inboxcnx.getMe()).rejects.toMatchObject({ name: 'TimeoutError' });
  });

  it('takes signal, headers, timeoutMs and maxRetries per request', async () => {
    const controller = new AbortController();
    const pending = new Inboxcnx({ apiKey: 'k', fetch: hanging }).getMe({
      signal: controller.signal,
    });
    controller.abort(new Error('stop'));
    await expect(pending).rejects.toThrow('stop');

    const { fetch, requests } = recorder();
    await new Inboxcnx({ apiKey: 'k', fetch }).getMe({ headers: { 'X-Trace': 't1' } });
    expect(requests[0]?.headers.get('x-trace')).toBe('t1');

    const slow = new Inboxcnx({ apiKey: 'k', fetch: hanging, timeoutMs: 60_000 });
    await expect(slow.getMe({ timeoutMs: 20 })).rejects.toMatchObject({ name: 'TimeoutError' });

    const failing = recorder(() =>
      Response.json({ error: { code: 'x', message: 'y' } }, { status: 503 }),
    );
    await expect(
      new Inboxcnx({ apiKey: 'k', fetch: failing.fetch, maxRetries: 2 }).getMe({ maxRetries: 0 }),
    ).rejects.toMatchObject({ status: 503 });
    expect(failing.requests).toHaveLength(1);
  });
});
