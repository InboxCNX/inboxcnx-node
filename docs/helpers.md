# Helpers

The hand-written layer on top of the generated client, described without
reference to one language. Every InboxCNX library implements these helpers and
passes the cases in `test/cases/`. Names follow each language's conventions;
in TypeScript the entry point is the class `InboxCNX`, and a helper that needs
no client is a function of the package, not a member of the class.

## Client

Created with an API key or access token and optionally a base URL (default
`https://api.inboxcnx.com`), an HTTP implementation, a timeout and a retry
count. Every API operation is a method in a namespace per tag of the spec:
the tag in camelCase without the word `and` (`Webhook Endpoints` →
`webhookEndpoints`, `Templates and signatures` → `templatesSignatures`). The
method is the `operationId`, cut to its leading verb when the rest is the tag's
noun, plural or singular (`listMessages` → `messages.list`, `getMailbox` →
`mailboxes.get`), else whole (`locks.setMessageLock`). It returns the parsed
response body and fails with an `ApiError` for any status outside 2xx.

Every request to an operation with `security` carries `Authorization`; the
public `/seal/roots` operations go without. Every request carries
`User-Agent: inboxcnx-<language>/<version>` and `X-InboxCNX-Version`, the API
version the library was generated from (`info.version` of the spec).

Every call also takes, overriding the client's values:

- a cancellation signal,
- extra headers,
- a timeout,
- a retry count.

### Retries

A request is retried only when repeating it is safe: a `GET`, or a request with
an `Idempotency-Key` header, which the API answers once however often it
arrives. Retried are the statuses `408`, `429`, `502`, `503` and `504` and
network errors, up to the retry count (default 2, so at most 3 requests).

Before a retry the client waits for `Retry-After` (seconds or an HTTP date)
when the response has one. A `Retry-After` beyond 60 seconds is not waited for:
the error is returned instead. Without one it waits a random time between 0 and
`min(8 s, 0.5 s × 2^n)` before retry `n` (counted from 0).

The operations that require an `Idempotency-Key` (sending a message, sending a
draft) get a random UUID when the caller gives none. The key stays the same
across the retries of one call, so a retried send goes out once.

### Uploads

The request body is the file itself, without JSON or multipart around it. The
client picks the `Content-Type` in this order:

1. the header the caller set,
2. the type of the file object (`blob.type` in JavaScript),
3. `application/octet-stream`.

### Downloads

An operation that answers with a file returns its body as a stream, whatever
its content type: a JSON attachment is not parsed, and no file is read into
memory first. With the stream come `contentType`, the `Content-Type` header,
and `filename` from `Content-Disposition`: the percent-decoded UTF-8
`filename*` when present, else the quoted or bare `filename`, else null. A
missing header gives null.

### Timeout

The timeout covers the whole call: retries, waits and reading the body. It
surfaces as the platform's own timeout error (`TimeoutError` in JavaScript),
not as an `ApiError`.

## ApiError

Built from the API's error body `{ "error": { "code", "message", … } }`:

| Field | Value |
|---|---|
| `status` | the HTTP status |
| `code` | `error.code`; `unexpected_response` when the body is not an InboxCNX error |
| `message` | `error.message`; for an unexpected body `HTTP <status>: <first 200 characters of the body>` |
| `requestId` | `error.requestId`, else the `X-Request-Id` header, else null |
| `details` | the further fields of the error, such as `issues` of `invalid_request` or `etag` of `draft_etag_mismatch`. The API reference lists them with each code |

## Pagination

Every list answers `{ "data": [...], "nextCursor": "…" | null }`. The paginator
takes a function from a cursor (absent for the first page) to a page and
yields the items one by one. It fetches the next page only when the items of
the current one are used up, and stops when `nextCursor` is null. An
error on a later page surfaces after the items already yielded.

## Webhook verification

Takes the raw body as received, the `x-inboxcnx-signature` header, the
endpoint's signing secret and the `x-inboxcnx-version` header, and returns the
parsed event or fails.

The header is `t=<unix seconds>,v1=<hex>[,v1=<hex>]`. Each `v1` is
HMAC-SHA256, keyed with the secret, over `<t>.<raw body>`. During a secret
rotation the header carries a `v1` per secret, and any match is enough. The
check fails when the header has no `t` or no `v1`, when `t` is more than 300
seconds away from the current time, or when no `v1` matches. MACs are compared
in constant time. It also fails when the version header names another API version
than the library's. The message then names both versions and `apiVersion` of the
application and of the endpoint as the place to change. A missing version header
passes.

## Structure view

Takes `enrichment.builtin.structure` of a message and the messages of its
thread. Returns null when the structure is absent, failed or truncated, since
a partial structure would misplace text. `detected: false` is no reason for
null: its parts still hold the mail's own text. Otherwise:

- `own`: the blocks of the part with `kind: "self"` and no `embeddedIn`.
- `embedded`: every other part in order, each with its `depth` (the length of
  its `embeddedIn` chain: 1 for a part found in the mail's own text) and the
  thread message it quotes. That message is found by comparing the part's
  `header.internetMessageId` with the messages' `internetMessageId`, ignoring
  surrounding whitespace and angle brackets. Null when none matches. A part
  with `fragmentOf` is left out: it only repeats pieces of the part it names,
  such as the lines an inline answer quotes.

## Mail helpers

Built on the operations, in the namespace of the operations they use:

- `messages.updateMany(messages, change)`: groups messages of any number of
  mailboxes by `mailboxId`, sends one `batchUpdateMessages` per mailbox and
  per batch of at most the spec's `maxItems` ids (100), one after another,
  and returns `updated` summed and `failed` concatenated.
- `threads.messages(threadId, options)`: iterates `messages.list` with
  `threadId`, `sort=receivedAt`, `order=asc`, page by page on demand. With
  `body: true` it adds `include=body` and the given `bodyFormat`, and fails
  on a message that comes without `body`.
- `messages.sendWithFiles(mailboxId, message, files)`: uploads each file in
  turn through `uploadAttachment` (`mailboxId`, `name`),
  then sends the message with its own attachments plus `{ uploadId }`, and
  `cid` when the file has one. An upload error ends the call before the send.
  A caller's headers go with the send only, so an `Idempotency-Key` does not
  make an upload retryable. Each call uploads the files anew, so a second call
  with the same `Idempotency-Key` fails with `idempotency_key_reused`. To repeat
  a send across calls, upload once with `uploadAttachment`, keep the `uploadId`s
  and call `messages.send`.

On plain data, without a request:

- `can(scopes, operation)`: the operation's `security` in the spec lists
  scope sets, one per credential type. True when one set is empty or all of
  its scopes are among `scopes`. False for an unknown operation.
- `replaceCidLinks(html, attachments, toUrl)`: each `cid:<id>` that starts a
  word in the HTML, whose percent-decoded id equals an attachment's `cid`
  without angle brackets, becomes `toUrl(attachment)`. Others stay.
- `isSent(message)`: `labels.system` contains `sent`.
- `folderOf(message, mailboxLabels)`: the first of `mailboxLabels.custom` with
  `kind: "folder"` whose id is in `labels.custom`, as `{ label }`; else the
  first of `trash`, `junk`, `drafts`, `inbox`, `sent`, `archive` in
  `labels.system`, as `{ role }`; else null.

## Test cases

`test/cases/*.json` hold the shared cases, one file per helper:

- `requests.json`: a call by `namespace.method` with its options and the `file` it
  uploads, the responses the fake HTTP layer gives in order (`status`,
  `headers`, `body` or `text`; `networkError`; `noResponse` when none ever
  comes; `noBody` when the body never arrives), and the expected result,
  `download` (body, `contentType`, `filename`), error or `timeout`, request count, waits, `contentType`
  of the request and `Idempotency-Key` handling.
- `paginate.json`: the pages in order, the expected items, the cursors sent
  and an error if one ends the iteration.
- `webhooks.json`: the current time, secret, raw body, signature header, the
  version header if there is one (`{apiVersion}` stands for the library's version)
  and the expected event, or `error: true`.
- `structure.json`: a structure, thread messages and the expected view.
- `mail.json`: a mail helper by name, its arguments, the `files` it sends,
  a `toUrl` pattern with `{id}`, the responses in order, and the expected
  result, items, error or `thrown`, and the requests (method, path with query,
  JSON `body`, `text`, `contentType`). `batchMax` is the batch limit the case
  assumes in place of the spec's.
