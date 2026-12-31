import type { InboxCNXOperations, OperationPath, RequestOptions } from './client.js';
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

/** A file `messages.sendWithFiles` attaches. */
export type OutgoingFile = {
  /** The bytes, read only while they upload. */
  file: Blob;
  /** The file name the recipient sees. */
  name: string;
  /** The Content-ID that `cid:` links in the HTML body point at. */
  cid?: string;
};

type SystemFolder = MessageSummary['labels']['system'][number];
type CustomLabel = ListMailboxLabelsResponse['custom'][number];

/** Options of `threads.messages`. */
export type ThreadOptions<B extends boolean = boolean> = RequestOptions & {
  /** Each message whole, with its body and attachments, instead of its summary. */
  body?: B;
  /** The body format with `body: true`, as `messages.list` takes it. */
  bodyFormat?: string;
  /** Messages per page. */
  limit?: number;
};

/** The helpers of the `messages` namespace, bound to a client's operations. */
export const messageHelpers = (api: InboxCNXOperations) => ({
  /**
   * Changes messages of any number of mailboxes. Sends one batch request per
   * mailbox and slice of ids the API takes at once, one after another, and
   * adds up their answers: `failed` collects every request's.
   */
  async updateMany(
    messages: readonly Pick<MessageSummary, 'id' | 'mailboxId'>[],
    change: MessageChange,
    options: RequestOptions = {},
  ): Promise<BatchUpdateMessagesResponse> {
    const byMailbox = new Map<string, string[]>();
    for (const m of messages) {
      const ids = byMailbox.get(m.mailboxId);
      if (ids) ids.push(m.id);
      else byMailbox.set(m.mailboxId, [m.id]);
    }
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
  },

  /**
   * Uploads each file and sends the message with the uploads attached after
   * any attachments the message already has. A file is streamed to the API,
   * never held in memory, so its size makes no difference. `options.headers`
   * go with the send only: an `Idempotency-Key` would make the uploads, which
   * are not idempotent, retryable.
   *
   * Each call uploads the files anew, so a second call with the same
   * `Idempotency-Key` fails with `idempotency_key_reused`. To repeat a send
   * across calls, upload once with `uploadAttachment`, keep the `uploadId`s
   * and call `messages.send`.
   */
  async sendWithFiles(
    mailboxId: string,
    message: SendMessageData['body'],
    files: readonly OutgoingFile[],
    options: RequestOptions = {},
  ): Promise<SendMessageResponse> {
    const { headers, ...uploadOptions } = options;
    const attachments = [...(message.attachments ?? [])];
    for (const { file, name, cid } of files) {
      const { uploadId } = await api.messages.uploadAttachment({
        ...uploadOptions,
        query: { mailboxId, name },
        body: file,
      });
      attachments.push(cid ? { uploadId, cid } : { uploadId });
    }
    return api.messages.send({
      ...options,
      path: { id: mailboxId },
      body: { ...message, attachments },
    });
  },
});

/** The helpers of the `threads` namespace, bound to a client's operations. */
export const threadHelpers = (api: InboxCNXOperations) => ({
  /**
   * A thread's messages, oldest first, fetching a page only when the previous
   * one is used up. With `body: true` each message comes whole, as
   * `messages.get` returns it.
   */
  messages<B extends boolean = false>(
    threadId: string,
    options: ThreadOptions<B> = {},
  ): AsyncGenerator<B extends true ? Message : MessageSummary, void, undefined> {
    // The flag decides the item type at runtime, which TypeScript cannot
    // follow into the generator.
    return threadMessages(api, threadId, options) as AsyncGenerator<
      B extends true ? Message : MessageSummary,
      void,
      undefined
    >;
  },
});

async function* threadMessages(
  api: InboxCNXOperations,
  threadId: string,
  { body = false, bodyFormat, limit, ...options }: ThreadOptions<boolean>,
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
    if (body && !('body' in message)) {
      throw new Error(`message ${message.id} came without its body`);
    }
    yield message;
  }
}

/**
 * Whether credentials with these scopes may call the operation, so a UI can
 * hide what would fail with 403. Pass the `scopes` that `identity.getMe`
 * returns. An operation that needs no scope is always allowed.
 */
export function can(scopes: readonly string[], operation: OperationPath): boolean {
  const [ns = '', method = ''] = operation.split('.');
  const table: Record<string, Record<string, string> | undefined> = NAMESPACES;
  const sets = OPERATION_SCOPES[table[ns]?.[method] ?? ''];
  if (!sets) return false;
  return sets.length === 0 || sets.some((set) => set.every((scope) => scopes.includes(scope)));
}

/**
 * Replaces each `cid:` link in the HTML with the URL `toUrl` returns for the
 * attachment with that `cid`, so inline images show from a route you serve.
 * A link without such an attachment stays as it is.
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

/** Whether the mailbox sent the message: its system labels include `sent`. */
export function isSent(message: Pick<MessageSummary, 'labels'>): boolean {
  return message.labels.system.includes('sent');
}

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
 * Of several system folders the first of trash, junk, drafts, inbox, sent and
 * archive wins: trashed sent mail lies in the trash, a mail to oneself in the
 * inbox.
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
