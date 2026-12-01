/**
 * Rejection-reason capture for the approval seam.
 *
 * The approval vocabulary is closed: an answerer returns `allowed-once`,
 * `rejected`, `cancelled`, or `unavailable`, and `dsh-tools` turns `rejected`
 * into the model-visible error `the user rejected tool "<name>"`. No field
 * carries a sentence, so a rejection reaches the model as a bare "no" and the
 * next step is a guess about why.
 *
 * This module builds the pieces that recover the missing sentence: the
 * follow-up question the Host asks a human after a rejection, the reason it
 * reads back out of the answer batch, and the context message it injects into
 * the agent's next step. Everything here is data in, data out — no Cordis, no
 * timers, no model — so the wording and the answer reading are unit-testable.
 *
 * The module is package-internal: the package exports only `index.ts`, so the
 * symbols here are exported for the unit tests, not for consumers.
 *
 * @module dsh-auto-review-model-select/reason
 */

/**
 * Producer identity of a rejection reason. It doubles as the injected context's
 * source kind and as the question id the answer batch echoes back: the two
 * namespaces are unrelated, and one value keeps `grep` over a session log simple.
 */
export const REASON_ID = 'rejection-reason';

/** Longest user-supplied reason carried into the model-facing notice. */
export const REASON_MAX_CHARS = 1200;

/**
 * Longest notice account. The harness bounds a `notice` summary so a durable
 * one-line row stays one line; callers passing more get it ellipsized anyway,
 * and matching the bound here keeps the stored value equal to the rendered one.
 */
const SUMMARY_MAX_CHARS = 120;

/** The follow-up question asked after a rejection. */
export interface RejectionQuestion {
  /** Answer-batch identity. */
  id: string;
  /** The question the human reads. */
  question: string;
  /** Supporting copy rendered with the question. */
  detail: string;
}

/** One injected context message, shaped for `agent.inject()`. */
export interface RejectionMessage {
  /** Fresh message identity. */
  id: string;
  role: 'user';
  content: readonly { type: 'text'; text: string }[];
  source: {
    kind: string;
    form: 'notice';
    summary: string;
  };
}

/**
 * Build the question shown right after a tool call is rejected.
 *
 * The copy is Chinese only: the Host has no access to the browser's language
 * preference, and guessing it from the conversation would be a heuristic that
 * fails exactly where it matters. One language is honest about that; the text
 * lives in this one place for anyone who needs it in another.
 *
 * @param toolName - tool whose call was rejected.
 * @returns the single question the answer batch carries.
 */
export function rejectionQuestion(toolName: string): RejectionQuestion {
  return {
    id: REASON_ID,
    question: `为什么拒绝这次 ${toolName} 调用？（可留空跳过）`,
    detail: '你的理由会进入模型下一步的上下文，而不是让模型猜你的意图。',
  };
}

/** Cut one reason to the stored bound, keeping the ellipsis inside it. */
function clamp(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** Normalize free text: one line-break form, no control characters from a paste. */
function clean(text: string): string {
  return text
    // eslint-disable-next-line no-control-regex -- NUL/ESC never belong in a message.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\r\n?/g, '\n')
    .trim();
}

/**
 * Read the human's typed reason out of one answer batch.
 *
 * The question offers no options, so the answer is the batch's `custom` text
 * for this question id; an empty or skipped answer, a malformed batch, and a
 * batch naming another question all count as "no reason".
 *
 * @param answer - the value the asker resolved with.
 * @returns the typed reason, or `undefined` when the human skipped.
 */
export function reasonOf(answer: unknown): string | undefined {
  if (answer === null || typeof answer !== 'object') return undefined;
  const items = (answer as { answers?: unknown }).answers;
  if (!Array.isArray(items)) return undefined;
  const item = items.find((candidate) => (candidate as { id?: unknown } | null)?.id === REASON_ID);
  if (item === undefined || item === null || typeof item !== 'object') return undefined;
  const custom = (item as { custom?: unknown }).custom;
  if (typeof custom !== 'string') return undefined;
  const text = clean(custom);
  if (text === '') return undefined;
  return clamp(text, REASON_MAX_CHARS);
}

/**
 * Build the one-line account recorded with the injected context.
 * @param toolName - rejected tool.
 * @param reason - the human's reason.
 * @returns a summary within the harness bound.
 */
export function rejectionSummary(toolName: string, reason: string): string {
  const single = reason.replace(/\s+/g, ' ').trim();
  return clamp(`User rejected ${toolName}: ${single}`, SUMMARY_MAX_CHARS);
}

/**
 * Build the model-facing text of one rejection reason.
 *
 * The tool error the gate produces already says the call was rejected, so this
 * text spends its tokens on the part the error cannot carry: the reason, and
 * what to do with it. It explicitly tells the model not to retry the rejected
 * action and not to ask for the reason again, because both are the failure
 * modes a bare rejection invites.
 *
 * @param toolName - rejected tool.
 * @param reason - the human's reason, verbatim.
 * @returns the text block content.
 */
export function rejectionNotice(toolName: string, reason: string): string {
  return [
    `The user rejected this ${toolName} call and wrote the reason below.`,
    '',
    reason,
    '',
    'Treat it as their guidance for the rest of this turn: change the approach instead of retrying the rejected action,',
    'and do not ask them to repeat the reason.',
  ].join('\n');
}

/**
 * Build the context message injected into the agent's next step.
 *
 * The source is this plugin's own kind and a `notice` form: one thing just
 * happened, it supersedes nothing, and the harness records it as model-facing
 * context rather than as a user turn that could start a new request.
 *
 * @param toolName - rejected tool.
 * @param reason - the human's reason.
 * @param id - fresh message identity.
 * @returns the message handed to `agent.inject()`.
 */
export function createRejectionMessage(toolName: string, reason: string, id: string): RejectionMessage {
  return {
    id,
    role: 'user',
    content: [{ type: 'text', text: rejectionNotice(toolName, reason) }],
    source: {
      kind: REASON_ID,
      form: 'notice',
      summary: rejectionSummary(toolName, reason),
    },
  };
}