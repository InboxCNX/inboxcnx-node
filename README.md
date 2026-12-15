# inboxcnx-node

Node.js and TypeScript client for the [InboxCNX API](https://api.inboxcnx.com/openapi.json):
connect your users' mailboxes, read their mail and threads, send and receive
webhooks. Every API operation is a typed method, generated from the API's
OpenAPI spec with [Hey API](https://github.com/hey-api/hey-api). No runtime
dependencies.

Requires Node.js 22.12 or later. ESM, loadable from CommonJS through
`require()`.

## Install

```sh
npm install @inboxcnx/inboxcnx-node
```

## Use

```ts
import { Inboxcnx, InboxcnxError } from '@inboxcnx/inboxcnx-node';

const inboxcnx = new Inboxcnx({ apiKey: process.env.INBOXCNX_API_KEY! });

const me = await inboxcnx.getMe();

const message = await inboxcnx.getMessage({
  path: { id: messageId },
  query: { bodyFormat: 'markdown' },
});
```

Each method is named after the operation's `operationId` in the API reference.
It returns the response body and throws for any status outside 2xx.

### Pagination

```ts
for await (const thread of inboxcnx.paginate((cursor) =>
  inboxcnx.listThreads({ query: { mailboxId, cursor } }),
)) {
  console.log(thread.subject);
}
```

### Errors

```ts
try {
  await inboxcnx.updateDraft({ path: { id: draftId }, body: { etag, subject } });
} catch (error) {
  if (error instanceof InboxcnxError && error.code === 'draft_etag_mismatch') {
    // error.details.etag is the draft's current etag: reload and retry.
  }
  throw error;
}
```

`InboxcnxError` carries `status`, `code`, `message`, `requestId` and `details`
(the further fields of the API's error). Branch on `code`, and quote
`requestId` when you contact support.

### Retries and timeouts

`GET` requests and requests with an `Idempotency-Key` are retried on `408`,
`429`, `502`, `503`, `504` and network errors, honouring `Retry-After`. Sends
get an `Idempotency-Key` automatically, so a retried send goes out once.

```ts
const inboxcnx = new Inboxcnx({ apiKey, timeoutMs: 30_000, maxRetries: 3 });

await inboxcnx.listMessages({ query: { mailboxId }, timeoutMs: 5_000, signal });
```

### Uploads

A send takes up to 5 MB of attachments inline as base64, all of them together.
Upload anything larger first and reference it by its `uploadId`. `openAsBlob`
reads the file from disk while it is sent:

```ts
import { openAsBlob } from 'node:fs';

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
```

The connection's `capabilities.mail.maxSizeAttachmentsPerEmail` is the limit
for all attachments of one mail.

### Downloads

A download returns the file as a `ReadableStream`, so a large file is never
held in memory, together with its `contentType` and `filename`:

```ts
const { body, contentType, filename } = await inboxcnx.downloadAttachment({
  path: { id: attachmentId },
});
```

### Webhooks

Verify the signature on the raw body, before parsing it:

```ts
import { Inboxcnx, InboxcnxWebhookError } from '@inboxcnx/inboxcnx-node';

app.post('/webhooks/inboxcnx', express.raw({ type: 'application/json' }), (req, res) => {
  try {
    const event = Inboxcnx.verifyWebhook(req.body, req.get('x-inboxcnx-signature'), secret);
    if (event.type === 'message.received') {
      // event.data.message …
    }
    res.sendStatus(204);
  } catch (error) {
    if (error instanceof InboxcnxWebhookError) return res.sendStatus(400);
    throw error;
  }
});
```

### Mail structure

`Inboxcnx.structureView(message.enrichment?.builtin?.structure, threadMessages)`
splits a mail into the text its author wrote and the earlier mails quoted or
forwarded in it, each with its nesting depth and the thread message it quotes.

## Unreleased versions

To work against a local checkout:

```sh
cd inboxcnx-node && npm install && npm link
cd your-app && npm link @inboxcnx/inboxcnx-node
```

To install a commit of this repository that is not on npm yet:

```sh
npm install github:InboxCNX/inboxcnx-node#<commit>
```

npm builds the package on install through its `prepare` script.

## Licence

MIT
