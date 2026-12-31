# Changelog

## 0.4.0

The API now has dated versions. This release speaks version `2026-12-31`, exported as `API_VERSION`, and sends it with every request.

Act on this one first:

- `verifyWebhook` takes the `x-inboxcnx-version` header as a fourth argument: `verifyWebhook(body, signature, secret, req.get('x-inboxcnx-version'))`. It throws a `WebhookError` for a webhook in another API version, because `WebhookEvent` describes only one.

There is nothing to change in the dashboard: every application is on `2026-12-31`.

New:

- An application and a webhook endpoint have `apiVersion`. `application.update` and `webhookEndpoints.update` change it.

## 0.3.0

This version follows the cleaned-up API, which no longer knows the old names below. Version 0.2.0 fails where it sends one, for example on every `messages.sendWithFiles`. A webhook created before the change can still arrive in its old form, also on a retry or replay.

Act on this one first:

- `locks.lockMailbox` answers `nextCursor` instead of `cursor`. A loop that still reads `cursor` starts over on every call.

Renamed:

| Old | New | Where |
|---|---|---|
| `source` | `provider` | messages, threads and their webhooks, the thread filter |
| `messageId` (the header) | `internetMessageId`, a string or `null` | messages, webhooks, send results, `builtin.bounce.original`, `builtin.structure.parts[].header` |
| `archived` | `preserved` | messages, the message filter, `message.deleted`, `draft.deleted` |
| `legalHold` (the object) | `legalHolds` | messages, the result of a lock |
| `enrichmentContains`, `enrichmentPath`, `enrichmentProvenance` | `threadEnrichmentContains`, `threadEnrichmentPath`, `threadEnrichmentProvenance` | threads |
| `source: 'api'`, `apiKeyId` | `type: 'api_key'` or `'user'`, `id` | the author of a draft |
| `setBy: 'api'`, `apiKeyId` | `setBy: { type, id }` with `type` `'api_key'`, `'user'` or `'enrichment'` | the provenance of enrichment |
| `externalId` | `externalActorId` | creating and updating a draft |
| `text` | `textSource` | creating, updating and previewing templates and signatures |
| `source` | `level` | template and signature in the send defaults of a mailbox |
| `mailbox.fromName` | `mailbox.defaultFromName` | send defaults |
| `tenants` in the send defaults | `templatesSignatures.listTenantSendDefaults` | send defaults |
| `email` | `address` | `mailboxes.connect`, `mailboxes.detectProvider` |
| `profile` | `profileKey` | `mailboxes.connect`, `mailboxes.update` |
| `maxLabelsPerMessage` | `maxFoldersPerMessage` | the capabilities of a mailbox |
| `filename` | `name` | `messages.uploadAttachment` |
| `pageToken`, `nextPageToken` | `cursor`, `nextCursor` | `backfills.estimate` |
| `limit` | `maxEndpoints` | the answer of `webhookEndpoints.list` |
| `since`, `until` | `after`, `before` | `locks.listLockEvents` |
| `mailsSent` | `sentRecipients` | usage, `usage.period.closed` |
| `stub` | `enrichmentKept`, always present | `message.purged` |
| status `failed`, `dlq` | `retrying`, `failed` | deliveries: `failed` now means given up |
| `tokens`, `sectigo`, `freetsa`, `genTime` | the list `timestamps` with `authority`, `token` and `stampedAt` | seals and seal checks |
| `after`, `next` | `afterIndex` or `cursor`, `nextCursor` | `seal.listSealRoots` |

An `enrichmentPath` or `enrichmentContains` on `builtin.bounce.original.messageId` or `builtin.structure.parts[*].header.messageId` matches nothing any more. Use `internetMessageId` there.

Error codes:

| Old | New |
|---|---|
| `access_not_granted` (`403`, the profile does not ask for the access) | `access_not_requested` |
| `connection_scope_missing` | `access_not_granted` (`409`, the end user has to reconnect) |
| `invalid_page_token` | `invalid_cursor` |
| `application_already_terminated` | `application_terminated` |
| `storage_disabled` | `mailbox_stores_no_mail` |
| `blob_not_found` | `attachment_not_found`, `message_not_found`, `raw_not_found` or `message_not_stored` |
| `estimate_unavailable` | `provider_unavailable` or `provider_rate_limited` |
| `kms_unavailable` | `dependency_unavailable` |
| `misconfigured_proxy` | `internal_error` |
| `message_too_large` for a request over the size limit | `payload_too_large` |
| `depth_exceeded` | gone |

Every call with a JSON body can answer `unsupported_media_type` (`415`).

In `error.details`, `maxAttachmentBytes` of `message_too_large` is now `maxSizeAttachmentsPerEmail`, `scope` of `send_rate_limited` is `level`, and an entry in `issues` of a template or signature names its place in `path` instead of `field`. The types list every code an operation can answer.

Types:

- Enums in answers and webhooks are open: they list the known values and accept any string. To send such a value back, for example `retention.unit`, `format`, `lock.mode` or `quoteLocale`, cast it to the type of the request.
- The body is required where the operation needs one, and an unknown parameter name no longer compiles. The API answers an unknown name with `invalid_request`.
- A value InboxCNX does not know is `null` instead of missing or `false`: `hasAttachment`, the hints of `mailboxes.detectProvider`, `externalTenantId` of a webhook, and the Message-ID of a send result.
- A field never given is absent in the `input` of a draft, no longer `null`.
- `roles` and `labels` of `backfills.estimate` are arrays, no longer comma-separated strings.
- `consent.grantedAt` is a string, no longer `null`.
- `Page.nextCursor` is required, so `paginate` over an answer without a cursor no longer compiles.

Removed:

- The message filter `payloadContains`.
- The mailbox status `pending`, and `identity` and `changes` in the capabilities of a mailbox.

New:

- `profiles.list` and `mailboxGroups.list` have pages. Read them with `paginate` to get all entries.
- `messages.send` takes `{ attachmentId }` in `attachments`, to forward only some of the original's files.
- `webhookEndpoints.rotateWebhookSecret` takes `gracePeriodHours`.
- `waitingReason` of a backfill lists its values, and the fields of a backfill say how to compute the progress.
- The check of a message's seal is at `/v1/messages/{id}/verify`. The method stays `messages.verify`.

Fixed:

- An object filter in a list request, such as `enrichmentContains`, is sent as JSON, the only form the API reads.
- A timeout and the caller's signal stay active until the response is read. A garbage collection could end both.
- The Express example in the README accepts bodies up to 25 MB. With the default limit of 100 kB, larger webhooks were refused and not retried.

## 0.2.0

- `addresses.query` suggests recipients from the addresses of the stored mail of a mailbox or a mailbox group, with filters, sorts and paging. With `q` it ranks the matches for autocomplete by default.

## 0.1.2

- The client class is `InboxCNX`, spelled like the product. The errors drop the prefix: `InboxcnxError` is now `ApiError` and `InboxcnxWebhookError` is `WebhookError`. The types `InboxcnxOptions`, `InboxcnxOperations` and `InboxcnxApi` are now `InboxCNXOptions`, `InboxCNXOperations` and `InboxCNXApi`.
- The README links the InboxCNX website, the OpenAPI spec and the API documentation.
