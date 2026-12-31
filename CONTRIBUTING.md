# Contributing

Bug reports and feature requests are welcome: open an issue and include the
library version, your Node version and, for a bug, the smallest code that
shows it.

Pull requests are not accepted. The InboxCNX team makes every change to this
library itself, and a fix ships with the next release on npm. The rules below
are the ones that team works by.

## Setup

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

## Layout

- `src/generated/`: the client generated from the OpenAPI spec by
  `scripts/generate.mjs` (`pnpm generate [spec]`). Never edit it by hand: a
  change there belongs in the API or in the generator script.
- `src/client.ts`: the transport under every call (timeout, retries, error
  mapping) and the binding of the generated operations into namespaces.
- `src/inboxcnx.ts`: the `InboxCNX` class, the operations plus the namespace
  helpers.
- `src/mail.ts`, `src/structure.ts`, `src/webhooks.ts`, `src/paginate.ts`,
  `src/errors.ts`: the hand-written helpers and errors.
- `src/index.ts`: the public surface. What it does not export is internal.
- `test/cases/`: language-neutral cases every InboxCNX library passes, with
  their format in `docs/helpers.md`. `test/readme.typecheck.ts` keeps the
  README's examples compiling.

## Conventions

The public surface is what users read in their editor, so these rules hold
for everything `src/index.ts` exports. A check enforces them on every change.

- **Every public symbol and member has a doc comment**: what it does, what a
  parameter means where the name does not say it, what it returns or throws.
  Describe the contract, not the steps of the body.
- **The doc comment sits at the implementation.** A function or method is
  declared with its body where it is documented, never assigned
  (`static x = fn`, `x: typeof fn`). An assignment drops the doc an editor
  shows, which leads to copies of the text or pointer comments, and both go
  stale.
- **`InboxCNX` holds only what needs its configured client**: the API's
  operations and the helpers in their namespaces. A namespace helper is a
  method of the object `messageHelpers(api)` or `threadHelpers(api)` in
  `src/mail.ts`, added for the namespace of the operations it uses.
- **A helper that needs no client is a function of the package**, exported
  from `src/index.ts`, never a static member of `InboxCNX`.
- **Operation methods come from the spec.** A namespace is a tag of the spec
  and a method's doc is its operation's summary and description, both written
  by `scripts/generate.mjs`. Better wording for an operation belongs in the
  API's spec.
- **Enums in answers are open.** Their type is the known values or any string, so
  a value the API adds later is no type error and no crash. Code in this library
  passes on a value it does not know.
- **A new helper comes with its cases** in `test/cases/` and their description
  in `docs/helpers.md`, so the other libraries can implement the same
  behaviour.
- Comments in the code say why, not what. English throughout.

## API version

A release speaks exactly one version of the InboxCNX API, a date. The generator takes
it from the spec into `API_VERSION`, every request sends it as `X-InboxCNX-Version`,
and there is no option to change it: the types of a release fit no other version.

- **A release for the same API version** changes nothing about webhooks. Whoever
  updates has nothing to do in the dashboard.
- **A release for another API version is a breaking release**, even when only a
  version number of the spec changed: `verifyWebhook` refuses webhooks of any other
  version. Its changelog entry starts with the step for the reader: raise
  `apiVersion` of your application to the new date when you deploy the release.
