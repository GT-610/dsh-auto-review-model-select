# Development notes

Facts that cost real time to rediscover, kept out of the source comments because
they describe the release machinery rather than the plugin itself.

## Supported DSH window

`engines.dsh` is `>=0.3.0-rc.5 <0.5.0-0`: the 0.3 line is covered from its last
RC, and all 0.4 prereleases are in range; CI pins the newest 0.4 build
(`0.4.0-rc.1`). The 0.2 line is dropped, and with it the
`session.modelCatalog` fallback that existed only for it. The rule is the same
as in the other GT-610 DSH plugins: the current line from its last RC plus the
next line up to its newest build. Each new build of the next line re-targets
the compat CI job; once the current line has its last RC and the line after
ships its alpha, the floor moves up one line and the old line's shims go.

The range can carry an upper bound because DSH evaluates it with
`semver.satisfies(runtimeVersion, range, { includePrerelease: true })`: the
`<0.5.0-0` end excludes every 0.5 prerelease while the floor admits later 0.3
and 0.4 prereleases. `engines.dsh` on its own decides: DSH peer ranges are
ignored when it is present.

The model catalog comes from `models.catalog`, which every supported release
serves. `src/client/index.tsx` reads `remote.models` by name rather than
injecting it, because a profile with no LLM registry mounts no `models` service
and an unsatisfied injection would stop the card from activating at all. The
dot-separated service key stays as it is: DSH 0.3's Cordis has no `:`
separator, while 0.4 still normalizes the old `.` key to `remote:models`.

Compile against the floor. The `@deepseek-ai/dsh-client-ui-primitives`
devDependency is the `0.3.0-rc.5` copy; the newer 0.4 copy is a superset for
every symbol this plugin uses. React is 19 on both lines, so one React API is
all the source needs; the devDependency and tests use 19.3.1.

### Verifying the next line

`pnpm switch:dsh 0.4.0-rc.1` rewrites every `@deepseek-ai/dsh-*` dev
dependency and moves `@deepseek-ai/cordis` to the range that line ships
(`~4.2.1` on 0.3, `~4.3.0` on 0.4; React is 19.3 on both), then
`pnpm install --no-frozen-lockfile` and `pnpm check`. The compat CI job does the
same on every run, pinned to the newest build of the next line.

The 0.4 changes that touch this plugin were read against its source. Auto review
now resolves the reviewer through `auxiliary-model` and calls
`ctx.llm.prepareCall`, but the prepared stream still runs the `llm/stream`
waterfall with `purpose: 'auto-review'`, so the listener's copy-and-redispatch
still applies. The approval event and `userQuestions.ask` shapes are unchanged,
`ctx.on` takes the `{ prepend: true }` object both lines accept, and the client
slot, locale, settings form and baseline module list are unchanged.
The alpha.1 → rc.1 upgrade guides need no change here either: Cordis 4.3
still normalizes the legacy `remote.models` dot key, the approval listener
already passes `{ prepend: true }`, and Auto review still runs the
`llm/stream` waterfall. The only new input is Cordis 4.3 in the 0.4 line,
which `switch:dsh` maps to `~4.3.0`.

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
