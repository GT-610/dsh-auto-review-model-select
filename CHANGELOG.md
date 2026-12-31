# Changelog

All notable changes to this plugin are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

_Nothing yet._

## [0.6.0] - 2026-12-31

### Changed

- Supported DSH is now `>=0.4.0-rc.1 <0.5.0-0`. The 0.4.0 line is covered from
  `0.4.0-rc.1` (kept as the floor while `0.4.0-rc.2` is fresh) through its
  later builds, and the 0.4.1 line up to its newest build `0.4.1-alpha.1`. The
  0.3 line and its Cordis 4.2 mapping are dropped. Dev pins, the lockfile, and
  the committed `dist/` target `0.4.0-rc.1`; compat CI targets
  `0.4.1-alpha.1`, and `switch:dsh` maps the 0.4.0 train to Cordis `~4.3.0`
  and the 0.4.1 train to `~4.3.1-alpha.1`.
- DSH `0.4.1-alpha.1` replaced Auto review's JSON text protocol with a
  `verdict` tool call and made reviewer selection, judging rules, validation,
  and compaction native DSH responsibilities. From 0.4.1 the plugin leaves
  every `auto-review` request untouched (no provider/model/effort override, no
  hint injection, and no stream repair/retry/fallback), keeping DSH's native
  auxiliary-model settings, policy choice, and audit route aligned. The
  settings card hides those 0.4.0-only controls on 0.4.1+ and points to DSH's
  Auto mode settings, keeping only the plugin switch and the rejection-reason
  question. The plugin also reads the Host version via
  `profileContext.runtimeVersion` and falls back to the `verdict` tool when no
  version is published.
- The settings card reads the model catalog through Cordis's `remote:models`
  service key; the legacy `remote.models` alias is no longer used. The
  0.4.0-only route and output-repair fields remain in the config schema for
  compatibility until the support floor moves to 0.4.1.

## [0.5.1] - 2026-12-29

### Changed

- The compat CI target is now DSH `0.4.0-rc.1`, whose Cordis is 4.3 instead of
  the 0.4 alpha's 4.2.2 prerelease; `pnpm switch:dsh` maps the 0.4 line to
  `~4.3.0`. The alpha.1 → rc.1 upgrade guides need no code change: the legacy
  `remote.models` dot key is still normalized, the approval listener already
  passes an `EventOptions` object, and Auto review still runs the
  `llm/stream` waterfall. `pnpm check` passes against both lines, and the
  committed `dist/` is unchanged. `engines.dsh` stays
  `>=0.3.0-rc.5 <0.5.0-0`; the dev pins, lockfile and default check stay on
  `0.3.0-rc.5`.

## [0.5.0] - 2026-12-24

### Added

- DSH `0.4.0-alpha.1` support from the same source and the same `dist/`. In
  0.4 Auto review resolves the reviewer route through `auxiliary-model` and
  prepares the call with `ctx.llm.prepareCall`; the prepared stream still runs
  the `llm/stream` waterfall with `purpose: 'auto-review'`, so the route rewrite
  and output repair still apply. The approval event and `userQuestions.ask`
  request shape are unchanged, and Cordis accepts the `{ prepend: true }`
  listener option object the plugin already passes. The compat CI job now
  targets `0.4.0-alpha.1`.
- `pnpm switch:dsh <version>` rewrites every `@deepseek-ai/dsh-*` dev
  dependency and moves Cordis to the range the other supported line ships, for
  the local verification pass the compat job runs.

### Changed

- Supported DSH is `>=0.3.0-rc.5 <0.5.0-0`. The 0.2 line is dropped and the
  floor is the latest 0.3 release. The dev pins, lockfile, and committed
  `dist/` are built against `0.3.0-rc.5`.
- `pnpm-workspace.yaml` keeps the freshly published `0.3.0-rc.5` primitives pin
  that pnpm 12's default 24-hour release-age gate would reject, so the frozen CI
  install of the floor accepts it. The compat job lets pnpm add the 0.4 alpha
  entries itself.
- The model catalog is read only through `models.catalog`. The
  `session.modelCatalog` fallback and the `remote.session` Client injection
  that existed for the 0.2 line are gone.

## [0.4.0] - 2026-12-15

### Added

- The settings card reads DSH's model catalog from whichever Remote namespace
  serves it: `models.catalog` from DSH `0.2.3-alpha.3` on, and
  `session.modelCatalog` on `0.2.2-rc.5`. One build therefore lists providers
  and models across the whole supported range, and a card with neither gateway
  still falls back to text fields.

### Changed

- Requires DSH `>= 0.2.2-rc.5`; `0.2.2-rc.1` through `rc.4` are no longer
  covered. `0.3.0-rc.2` is the newest release the plugin has been run on.
- Building and testing need Node.js `^24.22.3 || >=26.13.1`, the range DSH
  `0.3.0-rc.2` itself requires.
- The client half compiles against React 19 and the `0.2.2-rc.5` form
  primitives. The React runtime is the shell's — 19 on `0.3.x`, 18 on
  `0.2.2-rc.5` — so the source stays inside the API both provide.

### Fixed

- The provider, model, and effort dropdowns no longer degrade to text inputs on
  DSH `0.3.0-rc.2`, where the Session Remote stopped publishing `modelCatalog`
  and the catalog moved to the `models` namespace.

## [0.3.1] - 2026-12-09

### Changed

- The settings card now saves each change as it settles instead of staging
  every edit behind one **Save** button. Switches, selects, and resets write
  immediately; a text field writes when it is left, on Enter, or when the page
  is left. The button is gone, so a change can no longer sit unsaved because
  nobody pressed it.
- An edit made while another write is crossing the wire is queued into the same
  run instead of being refused by the in-flight check, so two quick toggles both
  land.
- A write the Host refuses keeps the control's draft and shows a **Retry**
  beside the failure instead of leaving the reader to edit the field again.

### Fixed

- The provider, model, effort, retry, and fallback dropdowns are readable on
  Windows again. Chromium copies a menu list's computed background-color into
  the separate document it renders the open list in, and that document has a
  white body; the picker's hover tint (`--dsw-alias-interactive-bg-hover`, 8%
  white in the dark palette) was translucent, so the copied fill composited to
  white and left the light option text at a 1.05:1 contrast ratio. Opening a
  list means pointing at it, so every list opened in that state. The picker now
  keeps its opaque fill in every state, as the shipped `select.input` does.
  macOS never showed the bug because it opens the native AppKit menu instead of
  this popup; Linux behaved like Windows.

## [0.3.0] - 2026-12-03

### Changed

- The settings card is now DSH's native Plugins form. It renders through the
  shell's own `@deepseek-ai/dsh-client-ui-primitives` — `SettingsForm` for the
  frame, the read-only notice and the save, `Switch` for the four toggles, `Tag`
  and `Button` for the override badges and the catalog reload — and its field
  rows, dropdowns and text inputs copy the shipped field metrics and tokens
  (`src/client/styles.ts`). It no longer draws its own title or introduction:
  the Plugins page already prints the bundle's name and description above the
  card.
- The field row puts the label beside its control and the explanation on its
  own line under it, and entries of one section carry no dividers — only the
  section spacing — so the page stays compact at a handful of wide controls.
- Edits are staged and written by one **Save**, as on every shipped settings
  page, instead of one write per keystroke. Leaving the page drops the drafts.
  A refused or failed save keeps them and says so beside the control.

### Fixed

- Choosing another model or provider now clears a staged reasoning effort the
  chosen route does not offer, so the reviewer never receives a level its route
  did not declare. A Reset runs the same check.
- Clearing the provider, model, or effort control saves an empty value instead
  of removing the override, so "follow the main model" survives a
  composition-layer default; only Reset re-inherits.
- A save the Host refuses keeps its drafts and re-fences the next attempt at
  the latest revision, so correcting a draft can land instead of every retry
  meeting the same conflict.
- A save that changes the route re-checks it against the configuration the Host
  holds now, so a concurrent change to the model cannot be written alongside a
  staged provider that does not serve it.
- A provider or model typed with surrounding spaces is compared after trimming,
  so it saves as the trimmed id instead of being cleared as unknown.
- A `retry` value written outside 0–2 in `cordis.patch.yml` now shows in the
  picker as a disabled entry instead of leaving the control blank.

### Added

- The follow-up question asked after a rejection now quotes the reason the
  approval request carried — a reviewer's denial, a sandbox escalation
  explanation — above the standing explanation, so a human who just confirmed
  an automatic decision can reread it instead of retyping it from memory. The
  quote prefers the copy the approval card showed (`displayReason`, Chinese
  first because the question copy is Chinese) and falls back to the audited
  sentence. It is presentation only: it changes no answer and never enters the
  model-facing notice.
- Fields the user layer carries show the native "customized" tag and a reset,
  which stages a clear back to the composition layer.

## [0.2.1] - 2026-12-01

### Fixed

- The settings card no longer disposes the provider-owned `configForms` entry
  when the plugin unloads. DSH's `ConfigForms` owns and reuses that controller,
  so disposing it made the card read-only after a reload.
- The locale dictionary is now registered as an owned effect, so a reload
  releases and re-registers it instead of logging a duplicate-locale error and
  keeping the previous copy.

### Changed

- Client service wiring reads the injected `remote.session`, and the redundant
  `ja/es/fr/de/ru/pt` aliases are gone; those locales already fall back to
  English.
- Removed unreachable configuration coercions and parser branches, hoisted
  `settle`, and replaced the approval wrapper's `claimed` flag with a guard
  before the try.
- Tests: removed cases subsumed by broader tests, shared helpers, replaced
  timer races, and covered usage forwarding, aborted retries, unknown chunks,
  the real Config schema, and the card's unloaded, read-only, and error states.

## [0.2.0] - 2026-12-01

### Added

- A rejection can now carry a reason. The approval vocabulary is closed — an
  answerer returns `allowed-once`, `rejected`, `cancelled`, or `unavailable` —
  and `dsh-tools` renders `rejected` as the fixed error
  `the user rejected tool "<name>"`, so the model used to see a bare "no" and
  guess the rest of the turn's direction. The plugin now wraps the
  `approval/request` waterfall with `prepend`: after a rejection it asks one
  question (Chinese copy — the Host cannot read the browser's language) through
  `ctx.userQuestions.ask()`, then hands the answer to
  `agent.inject()` as a `notice`-form context message under this plugin's own
  source kind, so the reason and the tool error reach the same next step.
- An `askReason` config field (default `true`) with a settings row. It has no
  deadline: a half-typed reason is worth nothing, so only submitting, skipping,
  or cancelling the turn ends the question.
- A skipped question, a withdrawn approval, a profile without a question
  answerer, an approval with no correlated call, and a subagent caller all settle
  exactly as the plain rejection would: the feature adds an explanation when one
  exists and never reshapes the decision.

### Changed

- The icon now follows DSH's own plugin artwork: a 36×36 viewBox, one filled
  gradient shield, and a white negative-space mark instead of a 64×64 two-layer
  outline. The mark is a pair of opposed arrows — the review is routed to the
  chosen model — so it no longer repeats the checkmark that
  `自动授权审查` already uses one row above it. `assets/icon-180.png` is
  regenerated from the same drawing.

### Notes

- First npm release. `dsh plugin --profile <profile> add
  dsh-auto-review-model-select` now installs the prebuilt artifacts instead of
  building from GitHub, so no `allowBuilds` approval is needed. `0.2.0` is
  uploaded by hand; from the next version on, pushing a `v*` tag publishes
  through GitHub Actions and npm trusted publishing, so the repository stores no
  publish token.
- Both workflows move to `actions/checkout@v7`, `actions/setup-node@v7` and
  `pnpm/action-setup@v6` — the majors that run on Node 24 — so CI stops opening
  with GitHub's Node 20 deprecation notice. Dependabot now watches those pins
  weekly and opens one grouped PR.

## [0.1.1] - 2026-11-16

### Fixed

- An unavailable reviewer no longer blocks every tool call. A provider failure
  — a quota, a dropped connection — used to pass straight through as
  `AUTO_REVIEW_FAILED`. That is the worst case for a plugin whose whole point is
  a reviewer of its own: `fallback` only covered a reply that could not be read,
  and a request that never reached the model has no reply at all, so one
  provider outage stopped work until the provider recovered. Such a finish now
  settles through the same `fallback`, and the provider's own code and message
  are named in the approval prompt. `fallback: "fail"` still keeps the original
  failure for anyone who prefers it.

### Notes

- A provider failure spends no retry. The retry sends a format correction, which
  says nothing useful about a request that never ran, and would only double the
  cost of a quota error.
- An `aborted` finish still passes through untouched: that is the caller's own
  cancellation, and an approval prompt for it would arrive after the turn was
  already dropped.

## [0.1.0] - 2026-11-16

### Added

- Route the Auto review request to a chosen provider/model through the
  `llm/stream` waterfall, re-dispatching a copy because the gate's options are
  deep-frozen. Leaving both fields empty keeps the main model as the reviewer.
- Normalize the reviewer reply into the gate's closed protocol: prose, Markdown
  fences, an `allow` carrying a `reason`, a `low + deny` pair, a `high + allow`
  pair, a `max-tokens` cut, and a decision emitted as a tool call all become one
  text block plus a `stop` finish. Contradictory pairs resolve fail-closed:
  `high + allow` becomes a `high` denial, and `low + deny` keeps the denial at
  `medium`.
- Degrade an unreadable reply to `medium + deny`, which under the `ask` approval
  policy is an ordinary approval prompt instead of a blocked tool call. Setting
  `fallback` to `fail` keeps the original failure.
- Repeat the JSON contract at the end of the reviewer system prompt, and re-ask
  the reviewer up to twice when nothing readable comes back.
- Settings card under **Settings → Plugins → Auto review → Configuration**, with
  the model list read from the Host catalog and free-text fields when the
  catalog is unavailable.

### Changed

- Every knob is optional: with no configuration at all, the plugin only repairs
  output, and the reviewer stays on the main model.
- Config fields are volatile, so a settings change applies to the next reviewed
  call without restarting the plugin.

### Notes

- `dist/` is committed. DSH blocks a package's build scripts by default, so a
  git install that declares `prepare` is rejected outright; the artifacts travel
  with the repository, and CI fails if a rebuild differs from them.
- The plugin changes only the review request. The main model, the Auto sandbox
  and the approval semantics are untouched.

[Unreleased]: https://github.com/GT-610/dsh-auto-review-model-select/compare/v0.6.0...HEAD
[0.6.0]: https://github.com/GT-610/dsh-auto-review-model-select/compare/v0.5.1...v0.6.0
[0.5.1]: https://github.com/GT-610/dsh-auto-review-model-select/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/GT-610/dsh-auto-review-model-select/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/GT-610/dsh-auto-review-model-select/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/GT-610/dsh-auto-review-model-select/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/GT-610/dsh-auto-review-model-select/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/GT-610/dsh-auto-review-model-select/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/GT-610/dsh-auto-review-model-select/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/GT-610/dsh-auto-review-model-select/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/GT-610/dsh-auto-review-model-select/releases/tag/v0.1.0
