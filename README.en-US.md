[中文](README.md)

# dsh-auto-review-model-select

Route DeepSeek Harness Auto review to a chosen model, normalize decision output that breaks the DSH 0.4.0 reviewer protocol, and let a rejection carry a reason.

## Why

Auto review is a model authorization gate. The 0.4.0 line reviews each call: before every tool call it asks one extra model, using the provider and model of the agent's latest request. Two constraints follow:

- **Route follows the main model.** The reviewer uses the current request's provider/model. DSH 0.4's built-in auxiliary-model setting can take over, but the plugin still needs to override it at request time.
- **Narrow protocol.** On 0.4.0 the reply must be zero or more reasoning blocks plus exactly one text block holding one of six legal JSON shapes, with a `stop` finish. General-purpose models regularly wrap the object in prose or a code fence, attach a `reason` to `allow`, or get truncated by `max-tokens` — each of those becomes `AUTO_REVIEW_FAILED`, which blocks the call, is not retried, and is not escalated to a human. From 0.4.1-alpha.1 DSH instead asks for a `verdict` tool call and reviews a whole response; DSH itself validates, retries, and escalates a failed review to the user.

This plugin fixes the second problem on 0.4.0, and on both lines makes the route configurable and adds a reason to a rejection.

## What it does

1. **Reviewer model.** Re-dispatches the `auto-review` request to a configured provider/model; leave both empty to follow the main model.
2. **Format reminder (0.4.0 only).** Repeats the JSON contract at the end of the reviewer system prompt; from 0.4.1 DSH owns the prompt and verdict tool schema, and the plugin does not rewrite them.
3. **Output repair (0.4.0 JSON protocol only).** Normalizes the reply stream: prose, code fences, an unexpected `reason`, `low + deny`, `high + allow`, a `max-tokens` cut, or a decision emitted as a tool call.
4. **Fail-closed fallback (0.4.0 JSON protocol only).** When no decision can be read — or when the review request never reached the model at all (a quota, a dropped connection) — it degrades to `medium + deny`, which under the `ask` approval policy becomes an ordinary approval prompt instead of a failed tool call. An unavailable reviewer costs one decision, not every tool call in the turn. From 0.4.1 DSH handles this itself and the plugin passes the verdict stream through.
5. **Rejection reasons.** After you reject a tool call, the plugin asks one short "why?", and the answer enters the model's next step as context — read next to `the user rejected tool "bash"` instead of leaving the direction of the turn to a guess.

## Rejection reasons

The approval vocabulary is closed: an answerer returns `allowed-once`, `rejected`, `cancelled`, or `unavailable`, and `dsh-tools` renders `rejected` as the fixed error `the user rejected tool "<name>"`. A rejection therefore carries no text at all — the model sees a bare "no" and guesses why. Guessing wrong is expensive: it steers the rest of the turn.

The plugin registers an `approval/request` listener with `prepend`, so it wraps the browser card:

1. You press Reject on the approval card.
2. Before the tool call is settled, the plugin asks one question through `userQuestions` — "why did you reject this call?".
3. You type a reason, or leave it empty to skip.
4. The reason becomes a `notice`-form context message through `agent.inject()`, entering the model's next step; then the rejection settles as usual.

The reason the approval card itself showed is quoted above the question: the reviewer's denial, a sandbox escalation explanation. The card is gone once you answer it, and `approval/asked` is audit-only — it never renders as a conversation row — so without the quote that reason would be lost outright. The quote is presentation only: it changes no answer and never enters the model-facing notice.

The ordering is the point: the question is answered before settlement, so the reason and the tool error land in the same request. A reason collected afterwards would be too late — the model has already taken a step on the bare "no".

The question has **no deadline**: a reason typed halfway is worth nothing, so only submitting, skipping, or cancelling the turn ends it. A skip, a profile without a question answerer, or a call made from a subagent all settle as the plain rejection would; the feature never changes the decision itself.

## Install

Requires DSH `0.4.0-rc.1` through `0.4.1-alpha.1`; earlier releases are not supported, and `0.5.0` and later are unverified. Building and testing need Node.js `^24.22.3 || >=26.13.1`.

Install from npm:

```sh
dsh plugin --profile <profile> add dsh-auto-review-model-select
```

Or straight from GitHub:

```sh
dsh plugin --profile <profile> add github:GT-610/dsh-auto-review-model-select
```

Or clone it and install the local directory:

```sh
git clone https://github.com/GT-610/dsh-auto-review-model-select
dsh plugin --profile <profile> add /path/to/dsh-auto-review-model-select
```

Restart DSH afterwards. `dist/` is committed, so a git install needs no build script allowed; a local package can also be installed from Settings → Plugins.

Settings live at **Settings → Plugins → Auto review model → Configuration**.

### Local development

```sh
pnpm install
pnpm build       # rebuild dist/ after a source change
```

Link the checkout into the profile's `node_modules`:

```sh
# macOS / Linux
ln -s "$PWD" ~/.dsh/profiles/<profile>/node_modules/dsh-auto-review-model-select
```

```powershell
# Windows
New-Item -ItemType SymbolicLink -Path "$env:USERPROFILE\.dsh\profiles\<profile>\node_modules\dsh-auto-review-model-select" -Target (Get-Location)
```

Then run `pnpm dev` (`tsdown --watch`). A Client change takes effect on a page reload; a Host change (`src/index.ts`, `src/repair.ts`) needs a DSH restart.

## Configuration

| Field | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | Master switch |
| `provider` | `""` | Reviewer provider; empty follows the main model |
| `model` | `""` | Reviewer model id; empty follows the main model |
| `reasoningEffort` | `""` | Reasoning effort for reviews; empty uses the model default |
| `hint` | `true` | Append the 0.4.0 JSON format reminder (no injection from 0.4.1) |
| `repair` | `true` | Normalize 0.4.0 JSON decisions (DSH validates verdicts itself from 0.4.1) |
| `retry` | `1` | Extra attempts when no 0.4.0 JSON decision can be read (0–2; DSH corrects verdicts itself from 0.4.1) |
| `fallback` | `"deny"` | Unreadable or failed 0.4.0 review: `deny` asks the user, `fail` lets the call fail (DSH handles it from 0.4.1) |
| `askReason` | `true` | Ask one "why?" question after you reject a tool call |

`provider` and `model` must be set together: setting only one leaves the route alone (the main model by default) rather than switching half the route. DSH 0.4 also has a built-in auxiliary-model setting for Auto review; a `provider`/`model` pair set here overrides it at request time.

The card's candidate list comes from DSH's model catalog, `models.catalog`, which both supported lines serve; when it is unavailable (a profile without an LLM registry, say) those three fields fall back to text inputs.

The same fields can be set on the plugin row in `cordis.patch.yml`; the settings card edits that same configuration.

The card saves as you change it: switches and selects write immediately, a text field writes when you leave it or press Enter, and leaving the page flushes a pending draft. There is no **Save** button. A refused write keeps your change on screen with a **Retry**. Fields are volatile, so a change applies to the next reviewed call without restarting the plugin. The card's own "Enable this plugin" switch controls the plugin's behaviour and is independent of the bundle switch in the page's header.

## How it works

- Listens on the `llm/stream` waterfall and only handles `purpose === 'auto-review'`.
- The waterfall cannot mutate a request in place (the gate hands in deep-frozen options), so the plugin copies the options and calls `ctx.llm.stream()` again. A `WeakSet` marks its own dispatches so the listener lets them through.
- When the request's `tools` include `verdict` (the DSH 0.4.1+ protocol), it only overrides the route and leaves the system prompt, verdict tool schema, and upstream stream untouched; judging policy, parsing, correction, and failure handling belong to DSH. That path also covers instruction-compaction requests, which reuse the same `purpose` and `verdict` tool while forbidding tool calls, so the plugin must not inject a "call the verdict tool" reminder into them.
- For every other `auto-review` request (the 0.4.0 JSON protocol) it buffers text and tool-call arguments on the output side, forwards reasoning and usage, drops text and tool blocks, and emits one text block plus a synthetic `stop` — the shape the gate's own `BlockAssembler` accepts.
- Parsing order: whole-text `JSON.parse` first; if that fails, scan the balanced `{}`/`[]` runs in the text (which tolerates code fences, prose, and array wrappers along the way) and keep the last legal shape.
- Normalization: `allow` never keeps a `reason`; `low + deny` becomes `medium + deny` (the denial survives); `high + allow` becomes `high + deny` (fail-closed).
- Errors: a provider failure (a quota, a dropped connection) is not a protocol problem — there is no reply to read and no format to correct — so it spends no retry and settles through `fallback`, with the failure itself named in the approval prompt. An `aborted` finish passes through untouched, because that is the caller's own cancellation and an approval prompt for it would arrive after the turn was dropped.
- Rejection reasons go the other way: the `prepend` approval listener wraps the other answerers, so after it sees `rejected` it calls `ctx.userQuestions.ask()` and hands the answer to `agent.inject()`. The injected message uses this plugin's own source kind (`rejection-reason`) with the `notice` form, so it is a context record rather than a user turn that could start a new request.

## Limitations

- Changes only the review request's route and output handling. The main model, Auto review's scope, the sandbox, and the approval semantics are untouched.
- Switching to another provider loses the review request's prompt-cache prefix, so long sessions cost more.
- The review scope of `run_code` depends on the DSH release (from 0.4.1 a whole program is reviewed as one call); this plugin does not change it.
- From 0.4.1 `repair`, `retry`, and `fallback` do not participate in the verdict protocol; DSH validates and corrects it itself.
- From 0.4.1 DSH picks its standard or strict judging rules from whether its selected reviewer model id contains `deepseek`. The plugin replaces provider/model at the `llm/stream` layer and cannot regenerate the system prompt and verdict schema DSH already built. If the plugin's model and DSH's selected model fall on opposite sides of that split, the actual model receives mismatched rules, and the review record's route still names DSH's selection. To keep DSH's judging-rule selection exact on 0.4.1, prefer setting the reviewer model through DSH's built-in auxiliary-model setting.
- From 0.4.1 a reviewer denial is final and is no longer turned into an approval card, so it does not trigger the post-rejection reason question; that question applies to approval requests the user actually rejects (such as the once-per-response confirmation after a review failure).
- On 0.4.0 `retry` adds at most two more reviewer requests per reviewed call, so long sessions cost more.
- The reason is **one extra step**, not a field inside the approval card: the approval answer vocabulary is closed, so a plugin has no channel to smuggle text through. The cost is one question after a rejection, which can be skipped.
- The question has no timeout: an unanswered, unskipped question holds that rejection open, and the turn with it. Cancelling the turn closes the question and settles the plain rejection.
- Only one question is open at a time: while a reason is pending, a later rejection asks nothing and settles plainly.
- Only tool calls carrying a `callId` are asked about. Application consent and computer-use consent have no correlated call, and their wording is not this plugin's to extend.
- Rejections in a subagent session are not asked about: a human question must be owned by the live root session.
- The question copy is Chinese: the Host cannot read the browser's interface language, and guessing it from the conversation would fail exactly where the answer matters, so only one language ships. It lives in `src/reason.ts` if you need it in another.
- The quoted approval reason follows the same rule: `displayReason.zh` first, English when absent, then the audited `reason`, so on a non-Chinese interface the quote may not match the language the card just used.

## Development

```sh
pnpm install
pnpm check   # typecheck + lint + build + unit tests + bundle purity + locale cards
pnpm test    # rebuild the client artifact, then run the tests
pnpm switch:dsh 0.4.0-rc.1  # repoint the dev dependencies at the other DSH line (0.4.0-rc.1 or 0.4.1-alpha.1)
```

`dist/` is committed, and CI rebuilds it and compares: a drifted artifact fails the build. Release and artifact conventions are in the [development notes](docs/development.md).

The client artifact may only `require` modules from the shell's frozen module table; `scripts/check-client-purity.mjs` reads the emitted bundle and refuses anything else. That failure never surfaces in typechecking or tests — it only shows up at runtime, silently.

The card builds on the shell's own `@deepseek-ai/dsh-client-ui-primitives` (`SettingsForm`, `Switch`, `Tag`, `Button`), so it shares the shipped forms' components and metrics; the field rows, dropdowns and text inputs are drawn here, styled rule for rule after the native field (`src/client/styles.ts`). A Node test cannot load that package, so `tests/stubs/primitives.mjs` stands in for it.

## Compatibility

- **Support policy.** The current 0.4.0 line is covered from the selected floor `0.4.0-rc.1` (`0.4.0-rc.2` is in range but, as a fresh RC, does not replace the previous RC as the floor), and the next 0.4.1 line is covered up to its newest build `0.4.1-alpha.1`; `engines.dsh` is `>=0.4.0-rc.1 <0.5.0-0`. When the next line ships a new build, retarget the compat CI job to it; once the current line has its last RC and the line after ships its alpha, raise the floor one line and drop the old line's compatibility shims. That gives `next`-channel users a full line of transition time and keeps `alpha`-channel upgraders from hitting an unverified breaking change.
- One `dist/` runs on DSH `0.4.0-rc.1` through `0.4.1-alpha.1`. Auto review resolves its route through `auxiliary-model` and prepares the call with `prepareCall`, but the prepared stream still runs the `llm/stream` waterfall with `purpose: 'auto-review'`, so the plugin's route rewrite still applies. On 0.4.0 the reply uses the JSON text protocol the plugin repairs; on 0.4.1-alpha.1 it uses a `verdict` tool call, which the plugin leaves untouched after appending the matching format reminder. The client reads the model catalog under Cordis 0.4's `remote:models` service key; the approval event and `userQuestions.ask` request shape are unchanged. CI verifies both lines.
- On 0.4 a blank `provider`/`model` pair leaves the route to DSH (for example the built-in `auxiliary-model-auto-review` setting; the main model is the default), and a configured pair overrides it.
- Changes only the review request route and output handling; the main model, the Auto sandbox and the approval semantics stay as shipped.
- Works alongside DSH's own `dsh-experimental-auto-review`; it does not replace it.
- Settings copy ships in en/zh; other locales fall back to English.

## License

[MIT](LICENSE)
