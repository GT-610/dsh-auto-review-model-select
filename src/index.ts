/**
 * Auto review model selection, output repair, and rejection reasons for
 * DeepSeek Harness.
 *
 * The shipped Auto review gate decides the reviewer route from the Session's
 * latest `request/header`, so the reviewer always inherits the main model, and
 * it reads the reply with a closed JSON protocol a general-purpose model
 * regularly breaks. This plugin listens on the `llm/stream` waterfall:
 *
 * - it may re-dispatch only the `auto-review` request to a configured
 *   provider/model (the waterfall cannot mutate a request in place, and the
 *   gate's request is deep-frozen, so a fresh dispatch is the only way);
 * - it hardens the reviewer's system prompt with a final format reminder;
 * - it normalizes the reply stream with {@link createReviewStream}, so prose,
 *   Markdown fences, `allow` with a `reason`, `low + deny`, and a truncated
 *   finish no longer become `AUTO_REVIEW_FAILED`, and an unreadable reply
 *   degrades to an approval prompt instead of a hard failure. A reviewer that
 *   never answered — a quota, a dropped connection — settles the same way.
 *
 * It also wraps the approval seam so a human "no" can carry a reason. The
 * approval vocabulary is closed, so the reason cannot ride the answer; instead
 * the plugin asks one follow-up question after a rejection and injects the
 * answer into the agent's next step, where the model reads it next to the tool
 * error instead of guessing. The question quotes the reason the approval
 * request itself carried — the card that showed it is down by then — so the
 * human can reread an automatic denial while explaining their own. See
 * `./reason.ts`.
 *
 * DSH 0.4.1 replaced the Auto review gate with its own response-level review,
 * verdict tool, judging rules, and auxiliary-model selection. From that release
 * on the plugin leaves every `auto-review` request alone (route, system prompt,
 * tool schema, and stream); only the rejection-reason wrapper remains active.
 * The version check falls back to the request's `verdict` tool when a host
 * does not publish its runtime version, so Auto review's shared compaction
 * requests (which also use `purpose: 'auto-review'` and forbid tool calls) are
 * never mistaken for the legacy JSON protocol.
 *
 * Every knob is optional; with no configuration the plugin only repairs output
 * and keeps the main model as the reviewer.
 *
 * @module dsh-auto-review-model-select
 */

import z from '@deepseek-ai/schemastery';

import {
  HINT,
  REPAIR_INSTRUCTION,
  REVIEW_PURPOSE,
  createReviewStream,
  type Chunk,
} from './repair.ts';
import { askerReasonOf, createRejectionMessage, reasonOf, rejectionQuestion } from './reason.ts';
import { isNativeAutoReviewRelease } from './version.ts';

/** Cordis plugin name used by Loader diagnostics. */
export const name = 'auto-review-model-select';

/** Only the LLM service is required; the approval seam is used opportunistically. */
export const inject = ['llm'];

/** One live config field projected by a volatile schema entry. */
interface VolatileRef<T> {
  get(): T | undefined;
}

/** A config value that is either a volatile handle or a plain literal. */
type Configured<T> = T | VolatileRef<T>;

/** The row's configuration, as the Loader hands it to `apply`. */
export interface HostConfig {
  enabled?: Configured<boolean>;
  provider?: Configured<string>;
  model?: Configured<string>;
  reasoningEffort?: Configured<string>;
  hint?: Configured<boolean>;
  repair?: Configured<boolean>;
  retry?: Configured<number>;
  fallback?: Configured<string>;
  askReason?: Configured<boolean>;
}

/** The request fields this plugin reads or rewrites. */
export interface GenerateOptions {
  provider: string;
  model: string;
  system?: string;
  tools?: readonly unknown[];
  messages: readonly unknown[];
  purpose?: string;
  reasoningEffort?: string;
  [extra: string]: unknown;
}

/** The subset of a live Agent this plugin touches. */
export interface AgentLike {
  /** Session identity and metadata, read only for the subagent origin flag. */
  session?: { header?: { origin?: string } };
  /** Queue model-facing context for the next pre-step. */
  inject?(message: unknown): void;
}

/** One `approval/request` dispatch, as the seam hands it to an answerer. */
export interface ApprovalRequestLike {
  /** Tool the question is about. */
  toolName?: string;
  /** Correlated tool call; absent for non-tool consent requests. */
  callId?: string;
  /** The asking agent. */
  agent?: AgentLike;
  /** Withdrawal of the question. */
  signal?: AbortSignal;
  /** Human-readable reason the asker supplied for this request. */
  reason?: string;
  /** Localized presentation of that reason; the approval card prefers it. */
  displayReason?: Readonly<{ en: string; [locale: string]: string }>;
}

/** The `userQuestions` service face this plugin uses. */
export interface UserQuestionsLike {
  ask(request: {
    agent: unknown;
    questions: readonly { id: string; question: string; detail?: string }[];
    signal?: AbortSignal;
  }): Promise<unknown>;
}

/** A context that owns registrations made inside `ctx.inject(...)`. */
export interface ScopedHostContext {
  effect(execute: () => void | (() => void), label?: string): void;
  on(
    event: 'approval/request',
    listener: (request: ApprovalRequestLike, next: () => Promise<unknown>) => Promise<unknown>,
    options?: { prepend?: boolean },
  ): () => void;
  userQuestions: UserQuestionsLike;
}

/** The Host context surface this plugin uses. */
export interface HostContext {
  /** Read a live Cordis service, such as `profileContext`, when present. */
  get?(name: string): unknown;
  effect(execute: () => void | (() => void), label?: string): void;
  on(
    event: 'llm/stream',
    listener: (options: GenerateOptions, next: () => AsyncIterable<Chunk>) => AsyncIterable<Chunk>,
  ): () => void;
  /** Start a child scope that waits for the named services. */
  inject(deps: string[], callback: (scope: ScopedHostContext) => void): unknown;
  llm: { stream(options: GenerateOptions): AsyncIterable<Chunk> };
}

/**
 * Model routes already dispatched by this plugin. A review request we created
 * ourselves must pass through on its second trip through the waterfall.
 */
const selfDispatched = new WeakSet<object>();

/** Read one config value from a volatile handle or a plain literal. */
function read<T>(value: Configured<T> | undefined, fallback: T): T {
  if (value === undefined) return fallback;
  if (typeof value === 'object' && typeof (value as VolatileRef<T>).get === 'function') {
    return (value as VolatileRef<T>).get() ?? fallback;
  }
  return value as T;
}

/** Interpret one boolean config value. */
function flag(value: Configured<boolean> | undefined, fallback: boolean): boolean {
  const raw = read(value, fallback);
  return typeof raw === 'boolean' ? raw : fallback;
}

/** Interpret one non-negative integer config value. */
function count(value: Configured<number> | undefined, fallback: number, max: number): number {
  const raw = read(value, fallback);
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(0, Math.trunc(raw)));
}

/** Interpret one trimmed string config value. */
function text(value: Configured<string> | undefined): string {
  return read(value, '').trim();
}

/** Whether the request is Auto review's `verdict` tool protocol (DSH 0.4.1+). */
function usesVerdictTool(options: GenerateOptions): boolean {
  if (!Array.isArray(options.tools)) return false;
  return options.tools.some(
    tool => tool !== null && typeof tool === 'object' && (tool as { name?: unknown }).name === 'verdict',
  );
}

/** Read the running DSH version from the profile context or desktop environment. */
function hostDshVersion(ctx: HostContext): unknown {
  const profile = typeof ctx.get === 'function'
    ? ctx.get('profileContext') as { runtimeVersion?: unknown } | undefined
    : undefined;
  if (typeof profile?.runtimeVersion === 'string') return profile.runtimeVersion;
  return typeof process !== 'undefined' ? process.env.DSH_CLIENT_VERSION : undefined;
}

/**
 * Install the reviewer route override and the output repair.
 * @param ctx - calling plugin context.
 * @param config - the row's configuration.
 */
export function apply(ctx: HostContext, config: HostConfig = {}): void {
  installReview(ctx, config);
  installReason(ctx, config);
}

/**
 * Rewrite the reviewer route and normalize its decision stream.
 * @param ctx - calling plugin context.
 * @param config - the row's configuration.
 */
function installReview(ctx: HostContext, config: HostConfig): void {
  const nativeAutoReview = isNativeAutoReviewRelease(hostDshVersion(ctx));
  const route = (): { provider: string; model: string } | undefined => {
    const provider = text(config.provider);
    const model = text(config.model);
    return provider === '' || model === '' ? undefined : { provider, model };
  };

  ctx.effect(
    () =>
      ctx.on('llm/stream', (options, next) => {
        // 0.4.0 compatibility: everything after the deferral check is the
        // legacy JSON path; delete with `src/repair.ts` when the floor moves.
        if (options === null || typeof options !== 'object' || options.purpose !== REVIEW_PURPOSE) {
          return next();
        }
        if (selfDispatched.has(options)) return next();
        if (!flag(config.enabled, true)) return next();
        // DSH 0.4.1+ owns reviewer selection, judging rules, and output repair.
        // The version check also keeps a future protocol change from re-entering
        // the legacy path; the tool check covers hosts without a version label.
        if (nativeAutoReview || usesVerdictTool(options)) return next();

        // Everything that can throw is resolved before the first dispatch, so a
        // failure never leaves two streams alive.
        const target = route();
        const effort = text(config.reasoningEffort);
        const hint = flag(config.hint, true)
          && typeof options.system === 'string'
          && options.system !== '';
        let base = options;

        if (target !== undefined || effort !== '' || hint) {
          const rewritten: GenerateOptions = { ...options };
          if (target !== undefined) {
            rewritten.provider = target.provider;
            rewritten.model = target.model;
          }
          if (effort !== '') rewritten.reasoningEffort = effort;
          if (hint) rewritten.system = `${options.system ?? ''}\n\n${HINT}`;
          selfDispatched.add(rewritten);
          base = rewritten;
        }

        const stream = base === options ? next() : ctx.llm.stream(base);
        if (!flag(config.repair, true)) return stream;

        return createReviewStream(stream, {
          retry: count(config.retry, 1, 2),
          fallback: text(config.fallback) === 'fail' ? 'fail' : 'deny',
          attempt: async () => {
            const flagged: GenerateOptions = {
              ...base,
              messages: [
                ...base.messages,
                { role: 'user', content: [{ type: 'text', text: REPAIR_INSTRUCTION }] },
              ],
            };
            selfDispatched.add(flagged);
            return ctx.llm.stream(flagged);
          },
        });
      }),
    'auto-review-model-select: review route and repair',
  );
}

/**
 * Ask one question after a rejection and inject the answer.
 *
 * The listener is registered with `prepend`, so it wraps every other answerer —
 * including the browser card that produces the human outcome — and sees the
 * rejection before `dsh-tools` turns it into a bare tool error. Asking happens
 * before that error is produced, which is what puts the reason in the same next
 * step the model reads the error in.
 *
 * A rejection with no answer, a skipped question, a withdrawn approval, a
 * subagent caller, or an absent question channel all settle exactly as the
 * plain rejection would: the feature adds an explanation when one exists and
 * never withholds or reshapes the decision itself. The question has no
 * deadline — a half-typed reason is worth nothing — so a cancelled turn, not
 * the clock, is what closes an unanswered card. When the approval request
 * carried a reason, the question quotes it; the quote is presentation only and
 * never changes the answer or the injected notice.
 *
 * @param ctx - calling plugin context.
 * @param config - the row's configuration.
 */
function installReason(ctx: HostContext, config: HostConfig): void {
  /** One question at a time: the composer seat holds one pending request. */
  let asking = false;

  ctx.inject(['userQuestions'], (scope) => {
    /** Wrap one decision: a rejection may gain a reason, nothing else changes. */
    const explain = async (
      request: ApprovalRequestLike | undefined,
      next: () => Promise<unknown>,
    ): Promise<unknown> => {
      const outcome = await next();
      if (outcome !== 'rejected') return outcome;
      // The guard sits before the try so a turned-away rejection never reaches
      // the finally that releases the one question slot.
      if (asking) return outcome;
      try {
        if (!flag(config.enabled, true) || !flag(config.askReason, true)) return outcome;
        if (request === null || typeof request !== 'object') return outcome;
        // Only tool calls: a consent prompt for an application or a computer-use
        // session has no correlated call, and its wording is not ours to extend.
        const agent = request.agent;
        if (typeof request.callId !== 'string' || agent === undefined) return outcome;
        // A subagent cannot own a human question; the reason would land on the
        // wrong agent and the seam refuses its answer anyway.
        if (agent.session?.header?.origin === 'subagent') return outcome;
        if (typeof agent.inject !== 'function') return outcome;

        const toolName = typeof request.toolName === 'string' && request.toolName !== '' ? request.toolName : 'tool';
        // The approval card that showed the asker's reason is gone by now; the
        // question quotes it so a rejection confirming an automatic decision
        // does not turn into retyping it from memory.
        const askerReason = askerReasonOf(request);
        asking = true;
        // No deadline: a reason typed halfway is worth nothing, and the human can
        // always skip. The approval's own signal is the only withdrawal, so a
        // cancelled turn closes the card instead of leaving it open.
        const answer = await scope.userQuestions.ask({
          agent,
          questions: [rejectionQuestion(toolName, askerReason)],
          ...(request.signal === undefined ? {} : { signal: request.signal }),
        });
        const reason = reasonOf(answer);
        // A withdrawal that landed while the answer was travelling has already
        // cleared this turn's inbox; injecting now would park the reason for an
        // unrelated later request.
        if (reason !== undefined && request.signal?.aborted !== true) {
          agent.inject?.(createRejectionMessage(toolName, reason, newMessageId()));
        }
      } catch {
        // An absent answerer, an aborted question, a disconnect, or a bug: the
        // rejection stands unexplained, exactly as it would without this plugin.
      } finally {
        asking = false;
      }
      return outcome;
    };

    scope.effect(
      () => scope.on('approval/request', (request, next) => explain(request, next), { prepend: true }),
      'auto-review-model-select: rejection reason',
    );
  });
}

/** Mint one message identity for an injected context message. */
function newMessageId(): string {
  return crypto.randomUUID();
}

/**
 * Configuration schema. Volatile fields update in place, so a settings change
 * applies to the next reviewed call without restarting the plugin.
 */
export const Config = z.object({
  enabled: z.boolean().default(true).volatile(),
  provider: z.string().default('').volatile(),
  model: z.string().default('').volatile(),
  reasoningEffort: z.string().default('').volatile(),
  hint: z.boolean().default(true).volatile(),
  repair: z.boolean().default(true).volatile(),
  retry: z.number().default(1).volatile(),
  fallback: z.string().default('deny').volatile(),
  askReason: z.boolean().default(true).volatile(),
});
