// Type-checks the README's examples. Keep them in step with README.md by hand.
import { openAsBlob } from 'node:fs';
import { Inboxcnx, InboxcnxError } from '../src/index.js';

declare const messageId: string,
  attachmentId: string,
  mailboxId: string,
  draftId: string,
  etag: string,
  subject: string,
  signal: AbortSignal,
  secret: string,
  raw: Buffer;
const inboxcnx = new Inboxcnx({ apiKey: 'k', timeoutMs: 30_000, maxRetries: 3 });
export async function readmeExamples() {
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
  const file = await openAsBlob('report.pdf', { type: 'application/pdf' });
  const { uploadId } = await inboxcnx.uploadAttachment({
    query: { mailboxId, filename: 'report.pdf' },
    body: file,
  });
  await inboxcnx.sendMessage({
    path: { id: mailboxId },
    body: {
      to: [{ email: 'jane@example.com' }],
      subject: 'Report',
      body: { text: 'The report is attached.' },
      attachments: [{ uploadId }],
    },
  });
  const { body, contentType, filename } = await inboxcnx.downloadAttachment({
    path: { id: attachmentId },
  });
  const event = Inboxcnx.verifyWebhook(raw, 'h', secret);
  if (event.type === 'message.received') event.data.message;
  Inboxcnx.structureView(message.enrichment?.builtin?.structure, [message]);
  // @ts-expect-error a required path parameter is missing
  await inboxcnx.getMessage({});
  await inboxcnx.sendMessage({
    path: { id: mailboxId },
    body: { to: [{ email: 'a@example.com' }], subject: 's', body: { text: 't' } },
  });
  return { me, body, contentType, filename };
}
export async function outputTypes() {
  const { body: stream, filename } = await inboxcnx.downloadRawMessage({ path: { id: 'x' } });
  stream satisfies ReadableStream<Uint8Array>;
  filename satisfies string | null;
  // @ts-expect-error a download always streams
  await inboxcnx.downloadAttachment({ path: { id: 'x' }, parseAs: 'blob' });
  const message = await inboxcnx.getMessage({ path: { id: 'x' } });
  message.subject satisfies string | null;
  // @ts-expect-error a message is not a stream
  const notAStream: ReadableStream = await inboxcnx.getMessage({ path: { id: 'x' } });
  return { stream, notAStream };
}
