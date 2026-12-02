/**
 * Staged form state for the Auto review settings card.
 *
 * The card is a native Plugins form: it stages what the reader picks and writes
 * every edit only when they press Save. That is the behaviour every shipped
 * settings form has, so the plugin follows the same contract — the controls
 * render drafts, `save` performs one revision-fenced mutation, and leaving the
 * page drops the drafts.
 *
 * The class is plain TypeScript with no React: the card reads it through
 * `useSyncExternalStore`, so the staging rules can be tested without a
 * renderer.
 *
 * @module dsh-auto-review-model-select/client/form
 */

import type { SettingsFormShell, SettingsFieldWrite } from '@deepseek-ai/dsh-client-ui-primitives';

/** One path edit, as the shared configuration form's `mutate` accepts it. */
export type PathOp = { op: 'set'; path: readonly string[]; value: unknown } | { op: 'unset'; path: readonly string[] };

/**
 * The configuration form the Host page shares for this bundle.
 *
 * Only the reads and the one atomic write are named: the card never calls
 * `set`/`unset`, because a save must land as a single mutation.
 */
export interface ConfigScope {
  getSnapshot(): {
    status?: 'loading' | 'ready' | 'unavailable' | undefined;
    value?: unknown;
    base?: unknown;
    user?: unknown;
    revision?: number | undefined;
    writable?: boolean | undefined;
  };
  subscribe(listener: () => void): () => void;
  mutate(ops: readonly PathOp[], expectedRevision?: number): Promise<boolean>;
}

/** A config field the card edits. */
export type FieldName =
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
export interface ReviewSettingsSnapshot extends SettingsFormShell {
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
function booleanField(fallback: boolean): FieldSpec {
  return {
    format: value => (value === false || value === true ? String(value) : String(fallback)),
    parse: text => (text === 'true' ? { kind: 'set', value: true }
      : text === 'false' ? { kind: 'set', value: false } : undefined),
  };
}

/** A free-text field; an empty draft clears it. */
function textField(): FieldSpec {
  return {
    format: value => (typeof value === 'string' ? value : ''),
    parse: (text) => {
      const trimmed = text.trim();
      return trimmed === '' ? { kind: 'clear' } : { kind: 'set', value: trimmed };
    },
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
  enabled: booleanField(true),
  provider: textField(),
  model: textField(),
  reasoningEffort: textField(),
  repair: booleanField(true),
  hint: booleanField(true),
  retry: RETRY_SPEC,
  fallback: FALLBACK_SPEC,
  askReason: booleanField(true),
};

/** Field names in render order, which is also the staging order. */
const FIELD_ORDER: readonly FieldName[] = [
  'enabled', 'provider', 'model', 'reasoningEffort', 'repair', 'hint', 'retry', 'fallback', 'askReason',
];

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
 * Stage the card's edits and write them on save.
 *
 * The class publishes one immutable snapshot per change, so the card can read it
 * through `useSyncExternalStore` without rebuilding the projection on every
 * render.
 */
export class ReviewSettingsForm {
  private readonly drafts = new Map<FieldName, Draft>();
  private readonly listeners = new Set<() => void>();
  private readonly unsubscribe: () => void;
  private revisionAtStaging: number | undefined;
  private saving = false;
  private failed = false;
  private current: ReviewSettingsSnapshot;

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
   * Stage draft text for one field.
   * @param field - field to edit.
   * @param text - the draft the control now shows.
   */
  edit(field: FieldName, text: string): void {
    this.revisionAtStaging ??= this.scope.getSnapshot().revision;
    this.drafts.set(field, { text, clear: false });
    this.failed = false;
    this.publish();
  }

  /**
   * Stage a clear, so saving lets the field re-inherit the composition layer.
   * @param field - field to reset.
   */
  resetField(field: FieldName): void {
    const snapshot = this.scope.getSnapshot();
    this.revisionAtStaging ??= snapshot.revision;
    // The control shows the value it re-inherits, which is what the reader sees
    // after saving; the draft itself says the write is a clear.
    this.drafts.set(field, { text: SPECS[field].format(read(snapshot.base, field)), clear: true });
    this.failed = false;
    this.publish();
  }

  /** Drop every staged edit. */
  discard(): void {
    if (this.drafts.size === 0 && !this.failed) return;
    this.drafts.clear();
    this.revisionAtStaging = undefined;
    this.failed = false;
    this.publish();
  }

  /**
   * Write every staged edit as one mutation, then re-read what the Host accepted.
   *
   * A save the Host refuses keeps its drafts: the reader can correct them
   * instead of retyping, and the card says the write did not land.
   * @returns settlement once the write and the recovery read are done.
   */
  async save(): Promise<void> {
    const ops = this.plan();
    const snapshot = this.scope.getSnapshot();
    if (ops === undefined || ops.length === 0 || this.saving || snapshot.writable !== true) return;
    this.saving = true;
    this.failed = false;
    this.publish();
    try {
      const landed = await this.scope.mutate(ops, this.revisionAtStaging);
      if (landed) {
        this.drafts.clear();
        this.revisionAtStaging = undefined;
      }
      this.failed = !landed;
    } catch {
      this.failed = true;
    } finally {
      this.saving = false;
      this.publish();
    }
  }

  /**
   * The writes a save would send, in staging order.
   * @returns the ops, or undefined when a draft is not a value its field accepts.
   */
  private plan(): PathOp[] | undefined {
    const ops: PathOp[] = [];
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
      dirty: plan === undefined ? this.drafts.size > 0 : plan.length > 0,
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