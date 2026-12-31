export type {
  Download,
  InboxCNXOperations,
  InboxCNXOptions,
  OperationPath,
  RequestOptions,
} from './client.js';
export { ApiError } from './errors.js';
export { API_VERSION } from './generated/operations.gen.js';
export type * from './generated/types.gen.js';
export { InboxCNX, type InboxCNXApi } from './inboxcnx.js';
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
export { verifyWebhook, WebhookError, type WebhookEvent } from './webhooks.js';
