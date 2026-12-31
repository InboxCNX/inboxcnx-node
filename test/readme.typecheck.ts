// Type-checks the README's examples. Keep them in step with README.md by hand.
import { openAsBlob } from 'node:fs';
import {
  ApiError,
  can,
  folderOf,
  InboxCNX,
  isSent,
  paginate,
  replaceCidLinks,
  structureView,
  verifyWebhook,
} from '../src/index.js';

declare const messageId: string,
  attachmentId: string,
  mailboxId: string,
  draftId: string,
  etag: string,
  subject: string,
  signal: AbortSignal,
  threadId: string,
  messages: { id: string; mailboxId: string }[],
  secret: string,
  raw: Buffer;
const inboxcnx = new InboxCNX({ apiKey: 'k', timeoutMs: 30_000, maxRetries: 3 });
export async function readmeExamples() {
  const me = await inboxcnx.identity.getMe();
  const message = await inboxcnx.messages.get({
    path: { id: messageId },
    query: { bodyFormat: 'markdown' },
  });
  for await (const thread of paginate((cursor) =>
    inboxcnx.threads.list({ query: { mailboxId, cursor } }),
  )) {
    thread.subject;
  }
  try {
    await inboxcnx.drafts.update({ path: { id: draftId }, body: { etag, subject } });
  } catch (error) {
    if (error instanceof ApiError && error.code === 'draft_etag_mismatch') error.details.etag;
  }
  await inboxcnx.messages.list({ query: { mailboxId }, timeoutMs: 5_000, signal });
  const file = await openAsBlob('report.pdf', { type: 'application/pdf' });
  const { uploadId } = await inboxcnx.messages.uploadAttachment({
    query: { mailboxId, name: 'report.pdf' },
    body: file,
  });
  await inboxcnx.messages.send({
    path: { id: mailboxId },
    body: {
      to: [{ email: 'jane@example.com' }],
      subject: 'Report',
      body: { text: 'The report is attached.' },
      attachments: [{ uploadId }],
    },
  });
  const { body, contentType, filename } = await inboxcnx.messages.downloadAttachment({
    path: { id: attachmentId },
  });
  await inboxcnx.messages.sendWithFiles(
    mailboxId,
    {
      to: [{ email: 'jane@example.com' }],
      subject: 'Report',
      body: { text: 'The report is attached.' },
    },
    [{ file: await openAsBlob('report.pdf', { type: 'application/pdf' }), name: 'report.pdf' }],
  );
  for await (const whole of inboxcnx.threads.messages(threadId, { body: true })) {
    whole.body.text;
  }
  const { failed } = await inboxcnx.messages.updateMany(messages, { move: 'archive' });
  const { scopes } = await inboxcnx.identity.getMe();
  can(scopes, 'messages.send');
  const labels = await inboxcnx.mailboxes.listMailboxLabels({ path: { id: mailboxId } });
  folderOf(message, labels);
  isSent(message);
  replaceCidLinks(message.body.html ?? '', message.attachments, (a) => `/attachments/${a.id}`);
  const event = verifyWebhook(raw, 'h', secret, '2026-12-31');
  if (event.type === 'message.received') event.data.message;
  structureView(message.enrichment?.builtin?.structure, [message]);
  // @ts-expect-error an unknown query parameter, which the API refuses
  await inboxcnx.messages.list({ query: { mailboxid: mailboxId } });
  // @ts-expect-error a required path parameter is missing
  await inboxcnx.messages.get({});
  await inboxcnx.messages.send({
    path: { id: mailboxId },
    body: { to: [{ email: 'a@example.com' }], subject: 's', body: { text: 't' } },
  });
  return { me, body, contentType, filename, failed };
}
export async function outputTypes() {
  for await (const root of paginate((cursor) =>
    inboxcnx.seal.listSealRoots({ query: { cursor } }),
  )) {
    root.index satisfies number;
  }
  const { body: stream, filename } = await inboxcnx.messages.downloadRawMessage({
    path: { id: 'x' },
  });
  stream satisfies ReadableStream<Uint8Array>;
  filename satisfies string | null;
  // @ts-expect-error a download always streams
  await inboxcnx.messages.downloadAttachment({ path: { id: 'x' }, parseAs: 'blob' });
  const message = await inboxcnx.messages.get({ path: { id: 'x' } });
  message.subject satisfies string | null;
  // @ts-expect-error a message is not a stream
  const notAStream: ReadableStream = await inboxcnx.messages.get({ path: { id: 'x' } });
  for await (const summary of inboxcnx.threads.messages('t')) {
    // @ts-expect-error without `body: true` a message comes without its body
    summary.body;
  }
  // @ts-expect-error not an operation
  can([], 'messages.nope');
  return { stream, notAStream };
}
