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
export {
  can,
  folderOf,
  isSent,
  type MessageChange,
  type OutgoingFile,
  replaceCidLinks,
  type ThreadOptions,
} from './mail.js';
export { type Page, paginate } from './paginate.js';
export {
  type EmbeddedPart,
  type Structure,
  type StructureBlock,
  type StructurePart,
  type StructureView,
  structureView,
} from './structure.js';
export { VERSION } from './version.js';
export { InboxcnxWebhookError, verifyWebhook, type WebhookEvent } from './webhooks.js';
