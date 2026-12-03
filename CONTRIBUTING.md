# Contributing and releases

This package follows [Semantic Versioning](https://semver.org/) and releases are automated.
You don't edit the version number or the changelog by hand.

## Commit and PR titles

Every PR is squash-merged, and its **title becomes the commit message**. So the title must be a
[Conventional Commit](https://www.conventionalcommits.org/). A CI check rejects titles that aren't.

| Title prefix | Version bump (while `0.x`) | Version bump (from `1.0`) | Appears in changelog |
|---|---|---|---|
| `feat:` | minor (0.1.0 → 0.2.0) | minor | yes, under Features |
| `fix:` | patch (0.1.0 → 0.1.1) | patch | yes, under Bug fixes |
| `perf:` | patch | patch | yes |
| `feat!:` or a `BREAKING CHANGE:` footer | minor | major | yes, under Breaking changes |
| `docs:`, `test:`, `ci:`, `build:`, `chore:`, `refactor:` | none | none | hidden |

Examples:

```
feat: add customers.update
fix: map invalid_response for non-JSON 200 bodies
feat!: rename balances.list to balances.all
```

## How a release happens

1. Merge PRs to `main` with Conventional Commit titles.
2. release-please keeps one open **release PR**. It bumps `package.json`, updates `CHANGELOG.md`
   and `.release-please-manifest.json`. It updates itself on every push to `main`.
3. Review the release PR. Its changelog is the release notes.
4. Merge it. release-please then tags `vX.Y.Z` and creates a GitHub release.
5. The `publish` job runs the typecheck, tests and build, then publishes to npm with provenance.

Nobody runs `npm version` or `npm publish` by hand.

## First release

The first release is `0.0.1`. The release-please manifest stays at `0.0.0` because nothing has been
released yet. The first release PR therefore reads `feat:` as `0.1.0`. To get `0.0.1`, add this
line to the PR description before squash-merging it, so it lands in the commit body:

```
Release-As: 0.0.1
```

Check the release PR's title says `0.0.1` before you merge it.

## Pre-1.0 policy

While the version is `0.x`, a breaking change bumps the **minor** version, not the major
(`bump-minor-pre-major`). Integrators should expect `0.x` minors to contain breaking changes, and
pin the exact version.

We move to `1.0.0` when the SDK surface has been stable in production for a while and the API
contract is no longer changing. Until then, `1.0.0` is a deliberate release, not a side effect
of a feature. Make that change with a commit whose body says `Release-As: 1.0.0`.

## Rules for breaking changes

- Mark them with `!` or a `BREAKING CHANGE:` footer. release-please can't detect them otherwise.
- Describe the migration in the commit body. That text is what the changelog shows.
- Do not remove a public method in a patch or minor release from `1.0` onward.

## One-time setup (before the first release)

These are repo and npm settings a maintainer must do once. Nothing here can be automated.

1. **Remove `"private": true`** from `package.json`. The publish job deliberately fails while it's set.
2. **Set up npm trusted publishing** for this repo and the `release.yml` workflow. Alternatively, add
   an `NPM_TOKEN` repository secret and drop the `id-token` permission.
3. **Protect `main`.** Require the `title`, `test (18)`, `test (20)` and `test (22)` checks before merge, so the release tooling
   always sees a valid commit title.
4. Confirm the **npm package name** (`@gyvar/node-sdk`) and the GitHub owner in `package.json`.

## Branches and protection

`main` is the only long-lived branch. There is no `dev` branch.

- Work on a short-lived branch off `main`, then open a PR. Don't push to `main` directly.
- PRs are **squash-merged**, so the PR title becomes the commit message. See
  [Commit and PR titles](#commit-and-pr-titles).
- Delete the branch after merge.

Settings to apply to `main` once the repository is on GitHub (Settings, then Branches, then a rule
for `main`):

- Require a pull request before merging. Approvals are not required while there is one maintainer,
  because GitHub doesn't let an author approve their own PR. Add an approval once there's a second maintainer.
- Require status checks to pass before merging:
  - `test (18)`, `test (20)` and `test (22)`
  - `title`
- Require branches to be up to date before merging.
- Require linear history, and allow only squash merges. Delete branches on merge.
- Block force pushes and branch deletion.

The release PR goes through the same rules as any other PR.

## Local checks

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run pack:check
```

CI runs all of these on Node 18, 20 and 22.
