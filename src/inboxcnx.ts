import { bindOperations, type InboxCNXOperations, type InboxCNXOptions } from './client.js';
import { messageHelpers, threadHelpers } from './mail.js';

/** The operations of the API, with the helpers in the namespaces of the operations they use. */
export type InboxCNXApi = InboxCNXOperations & {
  messages: ReturnType<typeof messageHelpers>;
  threads: ReturnType<typeof threadHelpers>;
};

// The operations are bound at runtime, one per generated function, so this
// class expression gets their types by a cast and `InboxCNX` inherits them.
const Operations = class {
  constructor(options: InboxCNXOptions) {
    const api = bindOperations(options);
    Object.assign(this, api, {
      messages: { ...api.messages, ...messageHelpers(api) },
      threads: { ...api.threads, ...threadHelpers(api) },
    });
  }
} as new (
  options: InboxCNXOptions,
) => InboxCNXApi;

/**
 * The InboxCNX API client. Every operation of the API is a method in the
 * namespace of its tag that returns the response body and throws
 * `ApiError` outside 2xx. Helpers that need no client, such as
 * `verifyWebhook` or `paginate`, are exported on their own.
 *
 * ```ts
 * const inboxcnx = new InboxCNX({ apiKey: process.env.INBOXCNX_API_KEY! });
 * const me = await inboxcnx.identity.getMe();
 * ```
 */
export class InboxCNX extends Operations {}
