# AGENTS.md: gyvar-node-sdk

Official Node.js SDK for the Gyvar payments API (`/v1`). TypeScript, zero runtime dependencies,
Node 18.18+. Read this before changing anything. CLAUDE.md imports this file.

## Commands

```sh
npm ci
npm run typecheck   # tsc, strict
npm test            # compiles tests, then runs node:test
npm run build       # emits dist/ from src/ only
npm run pack:check  # lists what would be published
```

Run all four before you say a change is done. CI runs them on Node 18, 20 and 22.

## Layout

- `src/signing.ts`: Ed25519 request signing. The canonical string is six lines, pinned by the server.
- `src/client.ts`: `Gyvar` client, resource classes, `GyvarError`, response parsing.
- `src/webhooks.ts`: webhook signature verification.
- `test/signing.test.ts`: the published signing vector. Do not edit its constants.
- `test/routes.test.ts`: one table row per public method. Every route is checked the same way.
- `test/errors.test.ts`: every error code in the API contract.
- `test/helpers.ts`: `fakeFetch`. Tests never touch the network or a real key.

## Rules that are not negotiable

1. **Never change the signing vector to make a test pass.** The vector is pinned by
   `gyvar-api/internal/modules/apikey/signing_vector_test.go`. If it fails, the server or the SDK
   has drifted, and every integration built on the published vector breaks. Stop and report it.
2. **Do not wrap money-moving routes.** Transfers, payout create, cancel and re-route, buy orders,
   Lightning pay, beneficiary create and delete, and account lookup stay out of this SDK. Payment
   links are console-only in v1 and stay out too.
3. **Every new public method needs a row in `test/routes.test.ts`**, asserting method, escaped
   path, query, body, idempotency header and unwrapped result.
4. **Single objects come back wrapped in `{ data }`.** Unwrap them with `Resource.one`. Lists come
   back as `{ data, next_cursor }`, so use `Resource.page`. Balances, corridors and banks return arrays.
5. **Branch on `err.code`, never on `err.message`.** Every failure must surface as `GyvarError`.
   A non-JSON body must never leak a `SyntaxError`.
6. **Never add a default for a required field.** Virtual account `currency` is required and is
   never defaulted, because a default would quietly issue accounts in one currency.
7. **Do not remove `"private": true`, and do not edit the version, the changelog or the release manifest by hand.** Release tooling owns them.

## Commits and PRs

- PR titles are Conventional Commits: `feat:`, `fix:`, `perf:`, `refactor:`, `docs:`, `test:`,
  `build:`, `ci:`, `chore:`, `revert:`. Breaking changes use `feat!:` or a `BREAKING CHANGE:` footer.
  The release tooling reads them.
- PRs are squash-merged to `main`. Work on short-lived branches. There is no `dev` branch.
- Never add AI or tool attribution to commits, PR titles or PR bodies. No co-author trailers, no
  "generated with" lines.
- Never commit private keys, `.pem` or `.key` files, `whsec_` secrets, or live key ids.

## Versioning

SemVer. Version `0.x`: breaking changes bump the minor version. The release manifest is `0.0.0`
because nothing is released yet. Releases are cut by release-please from `main`. See CONTRIBUTING.md.

## Before you finish

- Typecheck, tests and build pass.
- New behaviour has a test. A changed error path has an error test.
- Public types and the README resource table match the code.
