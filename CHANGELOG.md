# Changelog

## 0.2.0

- `addresses.query` suggests recipients from the addresses of the stored mail of a mailbox or a mailbox group, with filters, sorts and paging. With `q` it ranks the matches for autocomplete by default.

## 0.1.2

- The client class is `InboxCNX`, spelled like the product. The errors drop the prefix: `InboxcnxError` is now `ApiError` and `InboxcnxWebhookError` is `WebhookError`. The types `InboxcnxOptions`, `InboxcnxOperations` and `InboxcnxApi` are now `InboxCNXOptions`, `InboxCNXOperations` and `InboxCNXApi`.
- The README links the InboxCNX website, the OpenAPI spec and the API documentation.
