import {
  bindOperations,
  type InboxcnxOperations,
  type InboxcnxOptions,
  VERSION,
} from './client.js';
import { type Page, paginate } from './paginate.js';
import { structureView } from './structure.js';
import { verifyWebhook } from './webhooks.js';

// The operations are bound at runtime, one per generated function, so this
// class expression gets their types by a cast and `Inboxcnx` inherits them.
const Operations = class {
  constructor(options: InboxcnxOptions) {
    Object.assign(this, bindOperations(options));
  }
} as new (
  options: InboxcnxOptions,
) => InboxcnxOperations;

/**
 * The InboxCNX API client. Every operation of the API is a method that returns
 * the response body and throws `InboxcnxError` outside 2xx.
 *
 * ```ts
 * const inboxcnx = new Inboxcnx({ apiKey: process.env.INBOXCNX_API_KEY! });
 * const me = await inboxcnx.getMe();
 * ```
 */
export class Inboxcnx extends Operations {
  static readonly VERSION = VERSION;
  static readonly verifyWebhook = verifyWebhook;
  static readonly structureView = structureView;

  /**
   * Iterates over the items of a cursor list, fetching the next page only when
   * the items of the current one are used up.
   *
   * ```ts
   * for await (const message of inboxcnx.paginate((cursor) => inboxcnx.listMessages({ query: { cursor } }))) { … }
   * ```
   */
  paginate<T>(
    call: (cursor: string | undefined) => Promise<Page<T>>,
  ): AsyncGenerator<T, void, undefined> {
    return paginate(call);
  }
}
