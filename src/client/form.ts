/**
 * Auto-saving form state for the Auto review settings card.
 *
 * A change writes itself: switches, selects, and resets commit as soon as the
 * control reports them, and a text draft commits when the card commits — the
 * card does that on blur, Enter, or when the page is left. There is no save
 * button and no staged preview that could be forgotten: what the Host accepted
 * is what the controls show, and a refused write stays on screen with a retry.
 *
 * A commit that arrives while another is crossing the wire joins the same run,
 * so a quick second edit is written instead of dropped by the first write's
 * in-flight check. The class is plain TypeScript with no React: the card reads
 * it through `useSyncExternalStore`, so the staging rules can be tested without
 * a renderer.
 *
 * @module dsh-auto-review-model-select/client/form
 */

import type {
  SettingsFieldWrite,
  SettingsFormPathOp,
  SettingsFormShell,
} from '@deepseek-ai/dsh-client-ui-primitives';

/**
 * The configuration form the Host page shares for this bundle.
 *
 * Only the reads and the one atomic write are named: the card never calls
 * `set`/`unset`, because a commit must land as a single mutation.
 */
interface ConfigScope {
  getSnapshot(): {
    status?: 'loading' | 'ready' | 'unavailable' | undefined;
    value?: unknown;
    base?: unknown;
    user?: unknown;
    revision?: number | undefined;
    writable?: boolean | undefined;
  };
  subscribe(listener: () => void): () => void;
  mutate(ops: readonly SettingsFormPathOp[], expectedRevision?: number): Promise<boolean>;
}

/** A config field the card edits. */
type FieldName =
  | 'enabled'
  | 'provider'
  | 'model'
  | 'reasoningEffort'
  | 'repair'
  | 'hint'
  | 'retry'
  | 'fallback'
  | 'askReason';

/** One control as the card renders it. */
export interface FieldState {
  /** Draft text, or the effective value when nothing is staged. */
  readonly text: string;
  /** Whether saving would leave a user-layer entry for this field. */
  readonly overridden: boolean;
  /** Whether the draft is not a value this field accepts. */
  readonly invalid: boolean;
}

/** What the card renders for one settings namespace. */
interface ReviewSettingsSnapshot extends SettingsFormShell {
  readonly enabled: FieldState;
  readonly provider: FieldState;
  readonly model: FieldState;
  readonly reasoningEffort: FieldState;
  readonly repair: FieldState;
  readonly hint: FieldState;
  readonly retry: FieldState;
  readonly fallback: FieldState;
  readonly askReason: FieldState;
}

/** How one field converts between its stored value and its draft text. */
interface FieldSpec {
  format(value: unknown): string;
  parse(text: string): SettingsFieldWrite | undefined;
}

/** A two-state field; the draft text is `true` or `false`. */
const BOOLEAN_FIELD: FieldSpec = {
  format: value => (value === false ? 'false' : 'true'),
  parse: text => (text === 'true' ? { kind: 'set', value: true }
    : text === 'false' ? { kind: 'set', value: false } : undefined),
};

/**
 * A free-text field.
 *
 * An empty draft stores the empty string rather than clearing the override:
 * empty is a real value for every field this spec covers (`provider` and
 * `model` mean "follow the main model", `reasoningEffort` means "model
 * default"), so clearing the control must survive a composition-layer default.
 * Removing the override is the reset control's job.
 */
function textField(): FieldSpec {
  return {
    format: value => (typeof value === 'string' ? value : ''),
    parse: text => ({ kind: 'set', value: text.trim() }),
  };
}

/** The retry count: whole numbers from none to two, which is what the card offers. */
const RETRY_SPEC: FieldSpec = {
  format: value => (typeof value === 'number' && Number.isFinite(value) ? String(value) : '1'),
  parse: (text) => {
    if (text === '') return { kind: 'clear' };
    const parsed = Number(text);
    return Number.isInteger(parsed) && parsed >= 0 && parsed <= 2 ? { kind: 'set', value: parsed } : undefined;
  },
};

/** What happens when no decision can be read. */
const FALLBACK_SPEC: FieldSpec = {
  format: value => (value === 'fail' ? 'fail' : 'deny'),
  parse: (text) => {
    if (text === '') return { kind: 'clear' };
    return text === 'deny' || text === 'fail' ? { kind: 'set', value: text } : undefined;
  },
};

/** Every field, in the order the card renders them. */
const SPECS: Readonly<Record<FieldName, FieldSpec>> = {
  enabled: BOOLEAN_FIELD,
  provider: textField(),
  model: textField(),
  reasoningEffort: textField(),
  repair: BOOLEAN_FIELD,
  hint: BOOLEAN_FIELD,
  retry: RETRY_SPEC,
  fallback: FALLBACK_SPEC,
  askReason: BOOLEAN_FIELD,
};

/** Field names in render order, which is also the staging order. */
const FIELD_ORDER: readonly FieldName[] = [
  'enabled', 'provider', 'model', 'reasoningEffort', 'repair', 'hint', 'retry', 'fallback', 'askReason',
];

/** Fields a compatibility check can clear; only a commit that stages one needs it. */
const ROUTE_FIELDS: readonly FieldName[] = ['provider', 'model', 'reasoningEffort'];

/** One staged edit. */
interface Draft {
  readonly text: string;
  /** True when the edit clears the field whatever text it shows. */
  readonly clear: boolean;
}

/** Read one field of the effective section, or the user layer. */
function read(section: unknown, field: FieldName): unknown {
  return typeof section === 'object' && section !== null ? (section as Record<string, unknown>)[field] : undefined;
}

/** Whether the stored user layer carries this field. */
function carries(user: unknown, field: FieldName): boolean {
  return typeof user === 'object' && user !== null && Object.hasOwn(user, field);
}

/**
 * Stage the card's edits and write them as they settle.
 *
 * The class publishes one immutable snapshot per change, so the card can read it
 * through `useSyncExternalStore` without rebuilding the projection on every
 * render.
 */
export class ReviewSettingsForm {
  private readonly drafts = new Map<FieldName, Draft>();
  private readonly listeners = new Set<() => void>();
  private readonly unsubscribe: () => void;
  private saving = false;
  private pending = false;
  private failed = false;
  private current: ReviewSettingsSnapshot;

  /**
   * Check run before a commit plans its writes, so the card can re-apply the
   * route rules against the configuration the Host holds now — a field another
   * writer changed since the draft was staged must not slip into the mutation.
   */
  private beforeCommit: (() => void) | undefined;

  /** Whether the card left while a commit still needed {@link beforeCommit}. */
  private detached = false;

  /**
   * @param scope - the configuration form the Host shares for this bundle.
   */
  constructor(private readonly scope: ConfigScope) {
    this.current = this.project();
    this.unsubscribe = scope.subscribe(() => { this.publish(); });
  }

  /** @returns the current snapshot, stable until the next change. */
  getSnapshot = (): ReviewSettingsSnapshot => this.current;

  /**
   * Observe snapshot replacements.
   * @param listener - invoked after each change.
   * @returns the disposer removing this listener.
   */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** Release the accepted-value subscription. */
  dispose(): void {
    this.unsubscribe();
    this.listeners.clear();
  }

  /**
   * Install the route check a commit runs before planning route writes.
   *
   * The card refreshes it after every render so the check reads the current
   * catalog. Installing one also clears a detach left by an earlier mount of
   * the same cached form: that card needs the check again.
   * @param check - re-apply the route rules to the current drafts.
   */
  setBeforeCommit(check: () => void): void {
    this.beforeCommit = check;
    this.detached = false;
  }

  /**
   * Detach the card that installed the route check.
   *
   * A commit already in flight, or queued behind one, still needs the check:
   * the cached form outlives the card, and dropping it here would let the last
   * round write a provider without clearing a model another client made
   * incompatible. The check is dropped when that run ends; an idle form drops
   * it now.
   */
  detach(): void {
    if (this.saving) {
      this.detached = true;
      return;
    }
    this.beforeCommit = undefined;
  }

  /**
   * Stage draft text for one field.
   *
   * Staging alone writes nothing: a change that spans several fields, such as a
   * provider that also clears a model it no longer serves, must land as one
   * mutation. The card calls {@link commit} once the whole change is staged.
   * @param field - field to edit.
   * @param text - the draft the control now shows.
   */
  edit(field: FieldName, text: string): void {
    this.drafts.set(field, { text, clear: false });
    this.publish();
  }

  /**
   * Stage a clear, so committing lets the field re-inherit the composition layer.
   * @param field - field to reset.
   */
  resetField(field: FieldName): void {
    const snapshot = this.scope.getSnapshot();
    // The control shows the value it re-inherits, which is what the reader sees
    // after the commit; the draft itself says the write is a clear.
    this.drafts.set(field, { text: SPECS[field].format(read(snapshot.base, field)), clear: true });
    this.publish();
  }

  /**
   * Write every staged edit as one mutation, then re-read what the Host accepted.
   *
   * A commit that arrives while one is in flight is not dropped: it marks
   * another round, and when the first write lands the loop plans the drafts
   * that remain. Only the drafts covered by a landed write are removed, and
   * only when the control has not staged a newer text meanwhile, so a fast
   * second edit survives instead of disappearing for a round trip.
   *
   * A write the Host refuses keeps its drafts and says so; the next attempt
   * reads the then-current revision rather than reusing the refused one, so a
   * stale fence cannot refuse every retry. Only the fields the reader staged
   * are written, so a concurrent change to another field is untouched.
   *
   * Every round fences at the revision it read before planning, including a
   * round queued behind an in-flight write: the route check and the write then
   * cover the same configuration, and a change another client makes after that
   * read is refused instead of being overwritten.
   *
   * The route check runs here, against the configuration the Host holds now: a
   * concurrent write may have made a staged provider and the current model
   * incompatible since the draft was staged.
   * @returns settlement once every write and recovery read are done.
   */
  async commit(): Promise<void> {
    if (this.scope.getSnapshot().writable !== true || this.drafts.size === 0) return;
    if (this.saving) {
      this.pending = true;
      return;
    }
    this.saving = true;
    this.failed = false;
    this.publish();
    try {
      do {
        this.pending = false;
        // The revision this round plans against. Read before the route check,
        // which settles the drafts from this same configuration.
        const revision = this.scope.getSnapshot().revision;
        // Only a commit that changes the route needs the check: writing another
        // field must not rewrite a pair the reader never touched.
        if (ROUTE_FIELDS.some(field => this.drafts.has(field))) this.beforeCommit?.();
        // The drafts this write covers. An edit that lands while the mutation
        // crosses the wire keeps its own draft and is written on the next round.
        const covered = new Map(this.drafts);
        const ops = this.plan();
        // An invalid draft blocks the write instead of being dropped with it.
        if (ops === undefined) break;
        if (ops.length === 0) {
          // A draft equal to the stored value writes nothing, so clearing it
          // leaves the form idle rather than permanently dirty.
          for (const [field, draft] of covered) {
            if (this.drafts.get(field) === draft) this.drafts.delete(field);
          }
          break;
        }
        let landed = false;
        try {
          landed = await this.scope.mutate(ops, revision);
        } catch {
          landed = false;
        }
        if (!landed) {
          this.failed = true;
          break;
        }
        for (const [field, draft] of covered) {
          if (this.drafts.get(field) === draft) this.drafts.delete(field);
        }
      } while (this.pending);
    } finally {
      this.saving = false;
      // A card that left during this run can drop its route check now, after
      // the last queued round has used it.
      if (this.detached) {
        this.detached = false;
        this.beforeCommit = undefined;
      }
      this.publish();
    }
  }

  /**
   * The writes a commit would send, in staging order.
   * @returns the ops, or undefined when a draft is not a value its field accepts.
   */
  private plan(): SettingsFormPathOp[] | undefined {
    const ops: SettingsFormPathOp[] = [];
    const snapshot = this.scope.getSnapshot();
    for (const field of FIELD_ORDER) {
      const draft = this.drafts.get(field);
      if (draft === undefined) continue;
      if (draft.clear) {
        if (carries(snapshot.user, field)) ops.push({ op: 'unset', path: [field] });
        continue;
      }
      const effective = SPECS[field].format(read(snapshot.value, field));
      if (draft.text === effective) continue;
      const write = SPECS[field].parse(draft.text);
      if (write === undefined) return undefined;
      ops.push(write.kind === 'clear' ? { op: 'unset', path: [field] } : { op: 'set', path: [field], value: write.value });
    }
    return ops;
  }

  /** Rebuild the snapshot and notify the card. */
  private publish(): void {
    this.current = this.project();
    for (const listener of this.listeners) listener();
  }

  /** Project the scope and the drafts into what the card renders. */
  private project(): ReviewSettingsSnapshot {
    const snapshot = this.scope.getSnapshot();
    const fields = {} as Record<FieldName, FieldState>;
    for (const field of FIELD_ORDER) fields[field] = this.fieldState(field, snapshot);
    const plan = this.plan();
    return {
      available: snapshot.status === 'ready',
      writable: snapshot.writable === true,
      dirty: plan === undefined || plan.length > 0,
      invalid: plan === undefined,
      saving: this.saving,
      failed: this.failed,
      ...fields,
    };
  }

  /** Read one control's state from the snapshot and its draft. */
  private fieldState(field: FieldName, snapshot: ReturnType<ConfigScope['getSnapshot']>): FieldState {
    const spec = SPECS[field];
    const draft = this.drafts.get(field);
    if (draft === undefined) {
      return {
        text: spec.format(read(snapshot.value, field)),
        overridden: carries(snapshot.user, field),
        invalid: false,
      };
    }
    const write = draft.clear ? { kind: 'clear' as const } : spec.parse(draft.text);
    return { text: draft.text, overridden: write?.kind === 'set', invalid: write === undefined };
  }
}
