import type { InboxcnxOperations, OperationPath, RequestOptions } from './client.js';
import { MESSAGE_BATCH_MAX_IDS, NAMESPACES, OPERATION_SCOPES } from './generated/operations.gen.js';
import type {
  BatchUpdateMessagesData,
  BatchUpdateMessagesResponse,
  ListMailboxLabelsResponse,
  Message,
  MessageSummary,
  SendMessageData,
  SendMessageResponse,
} from './generated/types.gen.js';
import { paginate } from './paginate.js';

/** A change `batchUpdateMessages` applies: move, keywords, labels. */
export type MessageChange = Omit<BatchUpdateMessagesData['body'], 'ids'>;

/** A file to send: its bytes, the name the recipient sees, a `cid` to reference it from the HTML. */
export type OutgoingFile = { file: Blob; name: string; cid?: string };

type SystemFolder = MessageSummary['labels']['system'][number];
type CustomLabel = ListMailboxLabelsResponse['custom'][number];

/** Changes messages of any number of mailboxes, one request per mailbox and batch, one after another. */
export async function updateMany(
  api: InboxcnxOperations,
  messages: readonly Pick<MessageSummary, 'id' | 'mailboxId'>[],
  change: MessageChange,
  options: RequestOptions = {},
): Promise<BatchUpdateMessagesResponse> {
  const byMailbox = new Map<string, string[]>();
  for (const m of messages)
    byMailbox.set(m.mailboxId, [...(byMailbox.get(m.mailboxId) ?? []), m.id]);
  const total: BatchUpdateMessagesResponse = { updated: 0, failed: [] };
  for (const ids of byMailbox.values()) {
    for (let i = 0; i < ids.length; i += MESSAGE_BATCH_MAX_IDS) {
      const result = await api.messages.batchUpdateMessages({
        ...options,
        body: { ...change, ids: ids.slice(i, i + MESSAGE_BATCH_MAX_IDS) },
      });
      total.updated += result.updated;
      total.failed.push(...result.failed);
    }
  }
  return total;
}

export type ThreadOptions = RequestOptions & { bodyFormat?: string; limit?: number };

/** A thread's messages, oldest first, fetching a page only when the previous one is used up. */
export function threadMessages(
  api: InboxcnxOperations,
  threadId: string,
  options: ThreadOptions & { body: true },
): AsyncGenerator<Message, void, undefined>;
export function threadMessages(
  api: InboxcnxOperations,
  threadId: string,
  options?: ThreadOptions & { body?: false },
): AsyncGenerator<MessageSummary, void, undefined>;
export async function* threadMessages(
  api: InboxcnxOperations,
  threadId: string,
  { body = false, bodyFormat, limit, ...options }: ThreadOptions & { body?: boolean } = {},
): AsyncGenerator<Message | MessageSummary, void, undefined> {
  const pages = paginate((cursor) =>
    api.messages.list({
      ...options,
      query: {
        threadId,
        sort: 'receivedAt',
        order: 'asc',
        cursor,
        limit,
        ...(body && { include: 'body', bodyFormat }),
      },
    }),
  );
  for await (const message of pages) {
    if (body && !('body' in message))
      throw new Error(`message ${message.id} came without its body`);
    yield message;
  }
}

/** Uploads each file, streamed, and sends the message with the uploads attached. */
export async function sendWithFiles(
  api: InboxcnxOperations,
  mailboxId: string,
  message: SendMessageData['body'],
  files: readonly OutgoingFile[],
  options: RequestOptions = {},
): Promise<SendMessageResponse> {
  // The caller's headers go with the send only: an Idempotency-Key there would
  // make the uploads, which are not idempotent, retryable.
  const { headers, ...uploadOptions } = options;
  const attachments = [...(message.attachments ?? [])];
  for (const { file, name, cid } of files) {
    const { uploadId } = await api.messages.uploadAttachment({
      ...uploadOptions,
      query: { mailboxId, filename: name },
      body: file,
    });
    attachments.push(cid ? { uploadId, cid } : { uploadId });
  }
  return api.messages.send({
    ...options,
    path: { id: mailboxId },
    body: { ...message, attachments },
  });
}

/** Whether credentials with these scopes, as `identity.getMe` returns them, may call the operation. */
export function can(scopes: readonly string[], operation: OperationPath): boolean {
  const [ns = '', method = ''] = operation.split('.');
  const table: Record<string, Record<string, string> | undefined> = NAMESPACES;
  const sets = OPERATION_SCOPES[table[ns]?.[method] ?? ''];
  if (!sets) return false;
  return sets.length === 0 || sets.some((set) => set.every((scope) => scopes.includes(scope)));
}

/**
 * Replaces each `cid:` link in the HTML with the URL `toUrl` returns for the
 * attachment with that `cid`. A link without such an attachment stays as it is.
 */
export function replaceCidLinks<A extends { cid: string | null }>(
  html: string,
  attachments: readonly A[],
  toUrl: (attachment: A) => string,
): string {
  const bare = (cid: string) => cid.replace(/^<|>$/g, '');
  const byCid = new Map(attachments.flatMap((a) => (a.cid ? [[bare(a.cid), a] as const] : [])));
  return html.replace(/\bcid:([^"'\s)>]+)/gi, (link, cid: string) => {
    let key = cid;
    try {
      key = decodeURIComponent(cid);
    } catch {
      // A malformed escape is compared as written.
    }
    const attachment = byCid.get(bare(key));
    return attachment ? toUrl(attachment) : link;
  });
}

/** Whether the mailbox sent the message. */
export function isSent(message: Pick<MessageSummary, 'labels'>): boolean {
  return message.labels.system.includes('sent');
}

// When a message carries several, the first decides: trashed or junk sent mail
// lies in the trash or junk, a mail to oneself in the inbox.
const FOLDER_PRECEDENCE: readonly SystemFolder[] = [
  'trash',
  'junk',
  'drafts',
  'inbox',
  'sent',
  'archive',
];

/**
 * The folder a message lies in: the mailbox's own folder, from the labels
 * `mailboxes.listMailboxLabels` returns, else its system folder, else null.
 */
export function folderOf(
  message: Pick<MessageSummary, 'labels'>,
  labels: Pick<ListMailboxLabelsResponse, 'custom'>,
): { label: CustomLabel } | { role: SystemFolder } | null {
  const label = labels.custom.find(
    (l) => l.kind === 'folder' && message.labels.custom.includes(l.id),
  );
  if (label) return { label };
  const role = FOLDER_PRECEDENCE.find((f) => message.labels.system.includes(f));
  return role ? { role } : null;
}
