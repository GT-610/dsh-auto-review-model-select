# Development notes

Facts that cost real time to rediscover, kept out of the source comments because
they describe the release machinery rather than the plugin itself.

## Supported DSH window

`engines.dsh` is `>=0.4.0-rc.1 <0.5.0-0`: the 0.4.0 line is covered from the
selected floor `0.4.0-rc.1` (`0.4.0-rc.2` is in range but, as a fresh RC, does
not replace the previous RC as the floor), and the 0.4.1 line up to its newest
build `0.4.1-alpha.1`; CI pins that newest build. The 0.3 line is dropped, and
with it the Cordis 4.2 mapping and the legacy dot service key. The rule is the
same as in the other GT-610 DSH plugins: the current line from its selected RC
plus the next line up to its newest build. Each new build of the next line
re-targets the compat CI job; once the current line has its last RC and the
line after ships its alpha, the floor moves up one line and the old line's
shims go.

The range can carry an upper bound because DSH evaluates it with
`semver.satisfies(runtimeVersion, range, { includePrerelease: true })`: the
`<0.5.0-0` end excludes every 0.5 prerelease while the floor admits later 0.4
prereleases. `engines.dsh` on its own decides: DSH peer ranges are
ignored when it is present.

The model catalog comes from `models.catalog`, which every supported release
serves. `src/client/index.tsx` reads `remote:models` by name rather than
injecting it, because a profile with no LLM registry mounts no `models` service
and an unsatisfied injection would stop the card from activating at all. The
colon-separated service key is what Cordis 4.3 in every supported release uses.

Compile against the floor. The `@deepseek-ai/dsh-client-ui-primitives`
devDependency is the `0.4.0-rc.1` copy; the newer 0.4.1 copy is a superset for
every symbol this plugin uses. React is 19.3 on both lines, so one React API is
all the source needs; the devDependency and tests use 19.3.1.

### Verifying the next line

`pnpm switch:dsh 0.4.1-alpha.1` rewrites every `@deepseek-ai/dsh-*` dev
dependency and moves `@deepseek-ai/cordis` to the range that line ships
(`~4.3.0` on 0.4.0, `~4.3.1-alpha.1` on 0.4.1; React is 19.3 on both), then
`pnpm install --no-frozen-lockfile` and `pnpm check`. The compat CI job does the
same on every run, pinned to the newest build of the next line.

The 0.4 changes that touch this plugin were read against its source. Auto review
resolves the reviewer through `auxiliary-model` and calls
`ctx.llm.prepareCall`, but the prepared stream still runs the `llm/stream`
waterfall with `purpose: 'auto-review'`, so the listener's copy-and-redispatch
still applies. The approval event and `userQuestions.ask` shapes are unchanged,
`ctx.on` takes the `{ prepend: true }` object both lines accept, and the client
slot, locale, settings form and baseline module list are unchanged.

`0.4.1-alpha.1` changes Auto review to review one whole response, choose its
reviewer through the native auxiliary-model setting, pick standard or strict
judging rules from that reviewer model, and ask for a `verdict` tool call
instead of JSON text. It also reuses that purpose and tool for instruction
compaction, whose prompt forbids tool calls. Because DSH prepares all of that
before the request reaches `llm/stream` (including `judgingRulesFor` and the
route recorded in review records), the plugin now hands the whole review path
to DSH from 0.4.1 on:

- `src/version.ts` gates on `>= 0.4.1`; Host reads
  `profileContext.runtimeVersion` (and falls back to `DSH_CLIENT_VERSION` and
  then the request's `verdict` tool), and the review listener passes every
  `auto-review` request straight through. `installReason` stays active on all
  lines.
- The settings card reads `modules.manifest.release.version` (with
  `window.__DSH_BOOT__.release.version` as fallback). On 0.4.1+ it hides
  provider/model/effort/repair/hint/retry/fallback and shows a notice pointing
  to DSH's Auto mode settings; it keeps only the plugin switch and
  `askReason`.
- The 0.4.0 path (request-layer route override, JSON hint/repair/retry/fallback
  and their config fields) remains intact for the supported floor. Mark it as
  `0.4.0 compatibility` when touching it; once the floor moves to 0.4.1, delete
  `src/repair.ts`, the legacy branch in `installReview`, and the old fields
  from `Config` and the settings card.

Cordis 4.3.1's `ctx.use()` / fiber lifecycle changes do not touch this plugin,
which only uses `effect`, `inject`, and `on`. The `0.4.0-rc.1 → rc.2` guide
changes only new-file permissions and does not affect the plugin.

## Releasing

A release is a version bump, a commit, and a pushed `v<version>` tag; the tag
triggers `.github/workflows/publish.yml`. That workflow refuses a tag that
disagrees with `package.json`, treats an already-published version as a no-op,
and publishes through npm's trusted publishing: the runner's OIDC token is
exchanged for a short-lived publish token, so the repository holds no
`NPM_TOKEN`. The repository name and the workflow filename are the two values
npm's trusted-publisher settings record, so renaming either breaks the exchange
rather than the build.

`npm publish` runs `prepublishOnly` (`pnpm check`) itself, so a tag that fails
typecheck, lint, tests, the bundle-purity or locale checks publishes nothing.
`npm pack --dry-run` lists exactly the files `files` lets through.

### The first release was manual (0.2.0)

`0.2.0` was the first version on npm, and a tag cannot bootstrap a package that
does not exist yet — trusted publishing is configured against a registry entry.
It was published by hand; the tag workflow then found the version already on the
registry and exited without publishing. These are the bootstrap commands, kept
for the record:

```sh
pnpm check
npm publish --registry https://registry.npmjs.org
git push origin main
git push origin v0.2.0
```

The auth token and the upload are both per registry, and the default registry on
this machine is a mirror, which rejects writes: `npm login --registry
https://registry.npmjs.org` first and let `publishConfig.registry` pin the
upload. Without that pin npm would try the mirror and fail with a 403 that looks
like a permissions problem.

A brand-new package name is not installable the moment `npm publish` returns.
Check the artifact rather than the message: `registry.npmjs.org/<name>` must
show `dist-tags.latest` equal to the version **and** `dist.tarball` must
download. Only then configure the trusted publisher on npmjs.com (package
settings → Trusted publishing → GitHub Actions: user `GT-610`, repository
`dsh-auto-review-model-select`, workflow `publish.yml`).

Every later release skips the manual step: bump `package.json`, move
`CHANGELOG.md`'s `[Unreleased]` into the new version, commit `release: X.Y.Z`,
tag, and push. A re-run of a half-finished release is safe because the workflow
no-ops on a version npm already has.

### Tag-driven releases (0.2.1 onwards)

`0.2.1` was the first release the tag workflow published end to end: the run
exchanged OIDC for a token and uploaded with `--provenance`, so the registry
record carries both the publish attestation and an SLSA statement naming
`publish.yml` and the release commit.

The upload finishes before the version is readable. For roughly two minutes
`registry.npmjs.org/<name>/<version>` answers 404 and `dist-tags.latest` still
names the previous release; `npm publish` printing `+ <name>@<version>` only
means the tarball was accepted, not that the version resolves. Poll that version
endpoint with a cache-busting query before telling anyone it shipped.
