/**
 * DSH release boundary for Auto review ownership.
 *
 * DSH 0.4.1 replaced the per-call JSON gate with its own verdict-tool review,
 * judging rules, and auxiliary-model selection. From that release on this
 * plugin leaves the review request alone instead of rerouting it after DSH has
 * prepared its policy and route.
 *
 * @module dsh-auto-review-model-select/version
 */

/** Whether a DSH version is 0.4.1 or later (prereleases included). */
export function isNativeAutoReviewRelease(version: unknown): boolean {
  if (typeof version !== 'string') return false;
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  if (match === null) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  return major > 0 || minor > 4 || (minor === 4 && patch >= 1);
}
