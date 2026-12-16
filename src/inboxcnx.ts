import {
  bindOperations,
  type InboxcnxOperations,
  type InboxcnxOptions,
  VERSION,
} from './client.js';
import type { Message, MessageSummary } from './generated/types.gen.js';
import {
  can,
  folderOf,
  isSent,
  replaceCidLinks,
  sendWithFiles,
  type ThreadOptions,
  threadMessages,
  updateMany,
} from './mail.js';
import { type Page, paginate } from './paginate.js';
import { structureView } from './structure.js';
import { verifyWebhook } from './webhooks.js';

type Api = InboxcnxOperations;
type WithoutApi<F> = F extends (api: Api, ...rest: infer R) => infer T ? (...rest: R) => T : never;

/** The operations of the API, with the helpers in the namespaces of the operations they use. */
export type InboxcnxApi = Omit<Api, 'messages' | 'threads'> & {
  messages: Api['messages'] & {
    /** Changes messages of any number of mailboxes, split into as many batch requests as needed; `failed` collects every request's. */
    updateMany: WithoutApi<typeof updateMany>;
    /** Uploads each file, streamed, and sends the message with the uploads attached, so no file is held in memory. */
    sendWithFiles: WithoutApi<typeof sendWithFiles>;
  };
  threads: Api['threads'] & {
    /** A thread's messages, oldest first, a page fetched only when the previous one is used up; with `body: true` each one whole. */
    messages: {
      (
        threadId: string,
        options: ThreadOptions & { body: true },
      ): AsyncGenerator<Message, void, undefined>;
      (
        threadId: string,
        options?: ThreadOptions & { body?: false },
      ): AsyncGenerator<MessageSummary, void, undefined>;
    };
  };
};

// The operations are bound at runtime, one per generated function, so this
// class expression gets their types by a cast and `Inboxcnx` inherits them.
const Operations = class {
  constructor(options: InboxcnxOptions) {
    const api = bindOperations(options);
    Object.assign(this, api, {
      messages: {
        ...api.messages,
        updateMany: updateMany.bind(null, api),
        sendWithFiles: sendWithFiles.bind(null, api),
      },
      threads: { ...api.threads, messages: threadMessages.bind(null, api) },
    });
  }
} as new (
  options: InboxcnxOptions,
) => InboxcnxApi;

/**
 * The InboxCNX API client. Every operation of the API is a method in the
 * namespace of its tag that returns the response body and throws
 * `InboxcnxError` outside 2xx.
 *
 * ```ts
 * const inboxcnx = new Inboxcnx({ apiKey: process.env.INBOXCNX_API_KEY! });
 * const me = await inboxcnx.identity.getMe();
 * ```
 */
export class Inboxcnx extends Operations {
  static readonly VERSION = VERSION;
  static readonly verifyWebhook = verifyWebhook;
  static readonly structureView = structureView;
  static readonly can = can;
  static readonly replaceCidLinks = replaceCidLinks;
  static readonly isSent = isSent;
  static readonly folderOf = folderOf;

  /**
   * Iterates over the items of a cursor list, fetching the next page only when
   * the items of the current one are used up.
   *
   * ```ts
   * for await (const message of inboxcnx.paginate((cursor) => inboxcnx.messages.list({ query: { cursor } }))) { … }
   * ```
   */
  paginate<T>(
    call: (cursor: string | undefined) => Promise<Page<T>>,
  ): AsyncGenerator<T, void, undefined> {
    return paginate(call);
  }
}
