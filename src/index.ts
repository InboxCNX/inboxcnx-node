export type {
  Download,
  InboxcnxOperations,
  InboxcnxOptions,
  OperationPath,
  RequestOptions,
} from './client.js';
export { InboxcnxError } from './errors.js';
export type * from './generated/types.gen.js';
export { Inboxcnx, type InboxcnxApi } from './inboxcnx.js';
export type { MessageChange, OutgoingFile, ThreadOptions } from './mail.js';
export type { Page } from './paginate.js';
export type {
  EmbeddedPart,
  Structure,
  StructureBlock,
  StructurePart,
  StructureView,
} from './structure.js';
export { InboxcnxWebhookError, type WebhookEvent } from './webhooks.js';
