/**
 * Point the development dependencies at one supported DSH release train.
 *
 * One source serves the DSH 0.4.0 and 0.4.1 trains: `package.json` pins the
 * 0.4.0 train the committed `dist/` is built with, and the compat CI job
 * re-targets the sources at 0.4.1 before installing. React is 19.3 on both
 * trains, so only the `@deepseek-ai/dsh-*` pins and the Cordis range move.
 * Cordis is versioned separately from DSH: 0.4.0 ships 4.3.0 and 0.4.1 ships
 * 4.3.1 prereleases, and the root copy must match the peer the client
 * packages resolve.
 *
 * Usage: `node scripts/switch-dsh-version.mjs 0.4.0-rc.1`
 *
 * Then run `pnpm install --no-frozen-lockfile` (pnpm also appends the target's
 * release-age exclusions to `pnpm-workspace.yaml`). Restoring is up to git:
 * `git checkout package.json pnpm-lock.yaml pnpm-workspace.yaml`.
 */
import { readFile, writeFile } from 'node:fs/promises'

/** Cordis range each supported DSH train ships, keyed by DSH `major.minor.patch`. */
const CORDIS_BY_TRAIN = {
  '0.4.0': '~4.3.0',
  '0.4.1': '~4.3.1-alpha.1',
}

/** Prefix of the SDK packages that share the DSH version. */
const SDK_PREFIX = '@deepseek-ai/dsh-'

/**
 * Parse the `major.minor.patch` release train of a version.
 * @param version - a semver string such as `0.4.0-rc.1`.
 * @returns its `major.minor.patch` key.
 */
function line(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version)
  if (match === null) throw new Error(`not a semver release: ${version}`)
  return `${match[1]}.${match[2]}.${match[3]}`
}

const args = process.argv.slice(2)
const target = args[0]
if (target === undefined || target.startsWith('-')) {
  throw new Error('usage: node scripts/switch-dsh-version.mjs <dsh version>')
}
const minor = line(target)
const cordis = CORDIS_BY_TRAIN[minor]
if (cordis === undefined) {
  throw new Error(`DSH ${target} is outside the supported 0.4.0 and 0.4.1 trains`)
}

const manifest = JSON.parse(await readFile('package.json', 'utf8'))
let changed = 0
for (const [name, version] of Object.entries(manifest.devDependencies ?? {})) {
  if (name === '@deepseek-ai/cordis') {
    if (version === cordis) continue
    manifest.devDependencies[name] = cordis
  } else if (name.startsWith(SDK_PREFIX)) {
    if (version === target) continue
    manifest.devDependencies[name] = target
  } else {
    continue
  }
  changed += 1
}
if (changed === 0) throw new Error(`the devDependencies already target DSH ${target}`)
await writeFile('package.json', `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

console.log(`package.json now targets DSH ${target} (cordis ${cordis})`)
console.log('Next: pnpm install --no-frozen-lockfile')
