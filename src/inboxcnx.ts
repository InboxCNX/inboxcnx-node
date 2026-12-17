import { bindOperations, type InboxcnxOperations, type InboxcnxOptions } from './client.js';
import { messageHelpers, threadHelpers } from './mail.js';

/** The operations of the API, with the helpers in the namespaces of the operations they use. */
export type InboxcnxApi = InboxcnxOperations & {
  messages: ReturnType<typeof messageHelpers>;
  threads: ReturnType<typeof threadHelpers>;
};

// The operations are bound at runtime, one per generated function, so this
// class expression gets their types by a cast and `Inboxcnx` inherits them.
const Operations = class {
  constructor(options: InboxcnxOptions) {
    const api = bindOperations(options);
    Object.assign(this, api, {
      messages: { ...api.messages, ...messageHelpers(api) },
      threads: { ...api.threads, ...threadHelpers(api) },
    });
  }
} as new (
  options: InboxcnxOptions,
) => InboxcnxApi;

/**
 * The InboxCNX API client. Every operation of the API is a method in the
 * namespace of its tag that returns the response body and throws
 * `InboxcnxError` outside 2xx. Helpers that need no client, such as
 * `verifyWebhook` or `paginate`, are exported on their own.
 *
 * ```ts
 * const inboxcnx = new Inboxcnx({ apiKey: process.env.INBOXCNX_API_KEY! });
 * const me = await inboxcnx.identity.getMe();
 * ```
 */
export class Inboxcnx extends Operations {}
