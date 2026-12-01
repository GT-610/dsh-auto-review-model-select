# Development notes

Facts that cost real time to rediscover, kept out of the source comments because
they describe the release machinery rather than the plugin itself.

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
