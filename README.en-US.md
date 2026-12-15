[中文](README.md)

# dsh-auto-review-model-select

Route DeepSeek Harness Auto review to a chosen model, normalize decision output that breaks the reviewer protocol, and let a rejection carry a reason.

## Why

Auto review is a per-call model gate: before every tool call it asks one extra model, using the provider and model of the agent's latest request. Two constraints follow:

- **Fixed route.** The reviewer reads `session.requestHeader().config`, so it always inherits the main model, and there is no setting for it.
- **Narrow protocol.** The reply must be zero or more reasoning blocks plus exactly one text block holding one of six legal JSON shapes, with a `stop` finish. General-purpose models regularly wrap the object in prose or a code fence, attach a `reason` to `allow`, or get truncated by `max-tokens` — each of those becomes `AUTO_REVIEW_FAILED`, which blocks the call, is not retried, and is not escalated to a human.

This plugin fixes the second problem and makes the route configurable.

## What it does

1. **Reviewer model.** Re-dispatches the `auto-review` request to a configured provider/model; leave both empty to follow the main model.
2. **Format reminder.** Repeats the JSON contract at the end of the reviewer system prompt.
3. **Output repair.** Normalizes the reply stream: prose, code fences, an unexpected `reason`, `low + deny`, `high + allow`, a `max-tokens` cut, or a decision emitted as a tool call.
4. **Fail-closed fallback.** When no decision can be read — or when the review request never reached the model at all (a quota, a dropped connection) — it degrades to `medium + deny`, which under the `ask` approval policy becomes an ordinary approval prompt instead of a failed tool call. An unavailable reviewer costs one decision, not every tool call in the turn.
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

Requires DSH `>= 0.2.2-rc.5` (compatibility checked through `0.3.0-rc.2`); building and testing need Node.js `^24.22.3 || >=26.13.1`.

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
| `hint` | `true` | Append the format reminder |
| `repair` | `true` | Normalize the decision output |
| `retry` | `1` | Extra attempts when nothing readable comes back (0–2) |
| `fallback` | `"deny"` | Unreadable reply or failed request: `deny` asks the user, `fail` lets the call fail |
| `askReason` | `true` | Ask one "why?" question after you reject a tool call |

`provider` and `model` must be set together: setting only one follows the main model rather than switching half the route.

The card's candidate list comes from DSH's model catalog: `models.catalog` from `0.2.3-alpha.3` on, and `session.modelCatalog` on `0.2.2-rc.5`, both read by the same build; when neither answers (a profile without an LLM registry, say) those three fields fall back to text inputs.

The same fields can be set on the plugin row in `cordis.patch.yml`; the settings card edits that same configuration.

The card saves as you change it: switches and selects write immediately, a text field writes when you leave it or press Enter, and leaving the page flushes a pending draft. There is no **Save** button. A refused write keeps your change on screen with a **Retry**. Fields are volatile, so a change applies to the next reviewed call without restarting the plugin. The card's own "Enable this plugin" switch controls the plugin's behaviour and is independent of the bundle switch in the page's header.

## How it works

- Listens on the `llm/stream` waterfall and only handles `purpose === 'auto-review'`.
- The waterfall cannot mutate a request in place (the gate hands in deep-frozen options), so the plugin copies the options and calls `ctx.llm.stream()` again. A `WeakSet` marks its own dispatches so the listener lets them through.
- On the output side it buffers text and tool-call arguments, forwards reasoning and usage, drops text and tool blocks, and emits one text block plus a synthetic `stop` — the shape the gate's own `BlockAssembler` accepts.
- Parsing order: whole-text `JSON.parse` first; if that fails, scan the balanced `{}`/`[]` runs in the text (which tolerates code fences, prose, and array wrappers along the way) and keep the last legal shape.
- Normalization: `allow` never keeps a `reason`; `low + deny` becomes `medium + deny` (the denial survives); `high + allow` becomes `high + deny` (fail-closed).
- Errors: a provider failure (a quota, a dropped connection) is not a protocol problem — there is no reply to read and no format to correct — so it spends no retry and settles through `fallback`, with the failure itself named in the approval prompt. An `aborted` finish passes through untouched, because that is the caller's own cancellation and an approval prompt for it would arrive after the turn was dropped.
- Rejection reasons go the other way: the `prepend` approval listener wraps the other answerers, so after it sees `rejected` it calls `ctx.userQuestions.ask()` and hands the answer to `agent.inject()`. The injected message uses this plugin's own source kind (`rejection-reason`) with the `notice` form, so it is a context record rather than a user turn that could start a new request.

## Limitations

- Changes only the review request. The main model, the Auto sandbox, and the approval semantics are untouched.
- Switching to another provider loses the review request's prompt-cache prefix, so long sessions cost more.
- Direct Node side effects inside `run_code` programs were never covered by Auto review, and are not covered here either.
- `retry` adds at most two more reviewer requests per reviewed call, so long sessions cost more.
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
```

`dist/` is committed, and CI rebuilds it and compares: a drifted artifact fails the build. Release and artifact conventions are in the [development notes](docs/development.md).

The client artifact may only `require` modules from the shell's frozen module table; `scripts/check-client-purity.mjs` reads the emitted bundle and refuses anything else. That failure never surfaces in typechecking or tests — it only shows up at runtime, silently.

The card builds on the shell's own `@deepseek-ai/dsh-client-ui-primitives` (`SettingsForm`, `Switch`, `Tag`, `Button`), so it shares the shipped forms' components and metrics; the field rows, dropdowns and text inputs are drawn here, styled rule for rule after the native field (`src/client/styles.ts`). A Node test cannot load that package, so `tests/stubs/primitives.mjs` stands in for it.

## Compatibility

- Changes the review request route and the decision output only; the main model, the Auto sandbox and the approval semantics stay as shipped.
- Works alongside DSH's own `dsh-experimental-auto-review`; it does not replace it.
- Settings copy ships in en/zh; other locales fall back to English.

## License

[MIT](LICENSE)
