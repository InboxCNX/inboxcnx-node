# inboxcnx-node

Node.js and TypeScript client for the API of [InboxCNX](https://www.inboxcnx.com/):
connect your users' mailboxes, read their mail and threads, send and receive
webhooks. Every API operation is a typed method, generated from the API's
[OpenAPI spec](https://api.inboxcnx.com/openapi.json). No runtime dependencies.
The API is documented at [inboxcnx.com/docs](https://www.inboxcnx.com/docs/).

Requires Node.js 22.12 or later. ESM, loadable from CommonJS through
`require()`.

## Install

```sh
npm install @inboxcnx/inboxcnx-node
```

## Use

```ts
import { ApiError, InboxCNX } from '@inboxcnx/inboxcnx-node';

const inboxcnx = new InboxCNX({ apiKey: process.env.INBOXCNX_API_KEY! });

const me = await inboxcnx.identity.getMe();

const message = await inboxcnx.messages.get({
  path: { id: messageId },
  query: { bodyFormat: 'markdown' },
});
```

The methods are grouped by the sections of the API reference: `messages`,
`threads`, `drafts`, `mailboxes` and so on. A method is the operation's
`operationId`, without the section's noun when nothing else follows the verb:
`listMessages` is `messages.list`, `setMessageLock` stays
`locks.setMessageLock`. Each returns the response body and throws for any
status outside 2xx.

Helpers that need no client are exported on their own, such as `paginate`,
`verifyWebhook` or `can`.

### Pagination

```ts
import { paginate } from '@inboxcnx/inboxcnx-node';

for await (const thread of paginate((cursor) =>
  inboxcnx.threads.list({ query: { mailboxId, cursor } }),
)) {
  console.log(thread.subject);
}
```

### Errors

```ts
try {
  await inboxcnx.drafts.update({ path: { id: draftId }, body: { etag, subject } });
} catch (error) {
  if (error instanceof ApiError && error.code === 'draft_etag_mismatch') {
    // error.details.etag is the draft's current etag: reload and retry.
  }
  throw error;
}
```

`ApiError` carries `status`, `code`, `message`, `requestId` and `details`: the
further fields of the error, such as `issues` of `invalid_request` or `etag` of
`draft_etag_mismatch`. The API reference lists them with each code. Branch on
`code`, and quote `requestId` when you contact support.

### Retries and timeouts

`GET` requests and requests with an `Idempotency-Key` are retried on `408`,
`429`, `502`, `503`, `504` and network errors, honouring `Retry-After`. Sends
get an `Idempotency-Key` automatically, so a retried send goes out once.

```ts
const inboxcnx = new InboxCNX({ apiKey, timeoutMs: 30_000, maxRetries: 3 });

await inboxcnx.messages.list({ query: { mailboxId }, timeoutMs: 5_000, signal });
```

### Sending files

`messages.sendWithFiles` uploads each file and sends the mail with the
uploads attached. `openAsBlob` reads a file from disk while it is sent, so no
file is held in memory:

```ts
import { openAsBlob } from 'node:fs';

await inboxcnx.messages.sendWithFiles(
  mailboxId,
  {
    to: [{ email: 'jane@example.com' }],
    subject: 'Report',
    body: { text: 'The report is attached.' },
  },
  [{ file: await openAsBlob('report.pdf', { type: 'application/pdf' }), name: 'report.pdf' }],
);
```

A file with a `cid` can be shown in the HTML body as `<img src="cid:…">`.

Each call uploads the files anew, so a second call with the same
`Idempotency-Key` fails with `idempotency_key_reused`. To repeat a send across
calls, upload once with `uploadAttachment`, keep the `uploadId`s and call
`messages.send`.

### Uploads

A send takes up to 5 MB of attachments inline as base64, all of them together.
Upload anything larger first and reference it by its `uploadId`:

```ts
import { openAsBlob } from 'node:fs';

const file = await openAsBlob('report.pdf', { type: 'application/pdf' });
const { uploadId } = await inboxcnx.messages.uploadAttachment({
  query: { mailboxId, name: 'report.pdf' },
  body: file,
});

await inboxcnx.messages.send({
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
const { body, contentType, filename } = await inboxcnx.messages.downloadAttachment({
  path: { id: attachmentId },
});
```

### Threads and bulk changes

```ts
for await (const message of inboxcnx.threads.messages(threadId, { body: true })) {
  console.log(message.body.text);
}

const { failed } = await inboxcnx.messages.updateMany(messages, { move: 'archive' });
```

`threads.messages` yields a thread's messages oldest first, with `body: true`
each one whole. `messages.updateMany` takes messages of any number of
mailboxes and splits them into as many batch requests as needed. `failed`
lists the messages the provider refused. Those with `provider_rate_limited` can
be sent again.

### Scopes, folders and inline images

```ts
import { can, folderOf, isSent, replaceCidLinks } from '@inboxcnx/inboxcnx-node';

const { scopes } = await inboxcnx.identity.getMe();
if (can(scopes, 'messages.send')) { … }

const labels = await inboxcnx.mailboxes.listMailboxLabels({ path: { id: mailboxId } });
folderOf(message, labels); // { label } | { role: 'inbox' } | null
isSent(message);

const html = replaceCidLinks(message.body.html ?? '', message.attachments, (a) => `/attachments/${a.id}`);
```

An attachment's `downloadUrl` needs your credential, so `replaceCidLinks`
points each embedded image at a URL you serve, for example a route that
streams `messages.downloadAttachment`.

### Webhooks

Verify the signature on the raw body, before parsing it:

```ts
import { WebhookError, verifyWebhook } from '@inboxcnx/inboxcnx-node';

app.post('/webhooks/inboxcnx', express.raw({ type: 'application/json', limit: '25mb' }), (req, res) => {
  try {
    const event = verifyWebhook(
      req.body,
      req.get('x-inboxcnx-signature'),
      secret,
      req.get('x-inboxcnx-version'),
    );
    if (event.type === 'message.received') {
      // event.data.message …
    }
    res.sendStatus(204);
  } catch (error) {
    if (error instanceof WebhookError) return res.sendStatus(400);
    throw error;
  }
});
```

A webhook can carry up to 2 MiB of text, 2 MiB of HTML and 8 MiB of enrichment,
so set the body limit of your server to 25 MB. Express accepts only 100 kB by
default. It answers a larger body with `413`, and InboxCNX does not retry that
delivery.

A release of this library speaks one version of the InboxCNX API, `API_VERSION`, and
sends it with every request. Webhooks come in the `apiVersion` of your application, or
of the endpoint if you set one there. `verifyWebhook` refuses a webhook of another
version, and InboxCNX repeats it for about 31 hours. When you update to a release
for a newer API version, raise `apiVersion` in the dashboard or with
`application.update`: the repeated webhooks then arrive in the new form.

### Mail structure

`structureView(message.enrichment?.builtin?.structure, threadMessages)`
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
