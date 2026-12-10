import { Inboxcnx, InboxcnxError } from '../src/index.js';

declare const messageId: string,
  mailboxId: string,
  draftId: string,
  etag: string,
  subject: string,
  signal: AbortSignal,
  secret: string,
  raw: Buffer;
const inboxcnx = new Inboxcnx({ apiKey: 'k', timeoutMs: 30_000, maxRetries: 3 });
export async function f() {
  const me = await inboxcnx.getMe();
  const message = await inboxcnx.getMessage({
    path: { id: messageId },
    query: { bodyFormat: 'markdown' },
  });
  for await (const thread of inboxcnx.paginate((cursor) =>
    inboxcnx.listThreads({ query: { mailboxId, cursor } }),
  )) {
    thread.subject;
  }
  try {
    await inboxcnx.updateDraft({ path: { id: draftId }, body: { etag, subject } });
  } catch (error) {
    if (error instanceof InboxcnxError && error.code === 'draft_etag_mismatch') error.details.etag;
  }
  await inboxcnx.listMessages({ query: { mailboxId }, timeoutMs: 5_000, signal });
  const rawMail = await inboxcnx.downloadRawMessage({ path: { id: messageId }, parseAs: 'stream' });
  const event = Inboxcnx.verifyWebhook(raw, 'h', secret);
  if (event.type === 'message.received') event.data.message;
  Inboxcnx.structureView(message.enrichment?.builtin?.structure, [message]);
  // @ts-expect-error a required path parameter is missing
  await inboxcnx.getMessage({});
  await inboxcnx.sendMessage({
    path: { id: mailboxId },
    body: { to: [{ email: 'a@example.com' }], subject: 's', body: { text: 't' } },
  });
  return { me, rawMail };
}
export async function g() {
  const s: ReadableStream<Uint8Array> = await inboxcnx.downloadRawMessage({
    path: { id: 'x' },
    parseAs: 'stream',
  });
  const m = await inboxcnx.getMessage({ path: { id: 'x' } });
  m.subject satisfies string | null;
  // @ts-expect-error a message is not a stream
  const n: ReadableStream = await inboxcnx.getMessage({ path: { id: 'x' } });
  return { s, n };
}
