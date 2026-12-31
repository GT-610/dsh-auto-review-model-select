/**
 * Settings card for Auto review, rendered as a page on the bundle's Plugins
 * page.
 *
 * The card draws no title or introduction of its own: the Plugins page prints
 * the bundle's name and description above it. Its controls are the shipped
 * components (`Switch`, `Tag`, `Button`) plus the row's own select and text
 * input, styled to the shipped field geometry, and the footer reports the
 * auto-save instead of offering a save button.
 *
 * A change settles immediately: switches, selects, and resets commit as soon as
 * the control reports them, and a text draft commits when the control is left,
 * on Enter, or when the page is left. The model list comes from the Host
 * catalog over the `models` Remote; a profile without an LLM registry has no
 * such service, and the same rows fall back to text inputs.
 *
 * @module dsh-auto-review-model-select/client
 */

import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from 'react';

import {
  Button,
  Switch,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives';

import { ReviewSettingsForm, type FieldState } from './form.ts';
import { SCOPE, STYLES } from './styles.ts';
import { isNativeAutoReviewRelease } from '../version.ts';

/**
 * Settings namespace, slot key and bundle name are one string: the patch row id
 * doubles as the namespace the form edits.
 */
const NS = 'dsh-auto-review-model-select';

/** Copy per built-in locale; untranslated locales fall back to English. */
const en: Record<string, string> = {
  sectionModel: 'Reviewer model',
  sectionRepair: 'Decision tolerance',
  sectionReason: 'Rejection reason',
  enabled: 'Enable this plugin',
  enabledHint: 'Turn it off to leave Auto review exactly as DSH ships it.',
  nativeRoutingNotice:
    'DSH 0.4.1+ selects the reviewer model and validates its output natively. Configure the reviewer under DSH Auto mode settings; this plugin only adds the rejection-reason question.',
  provider: 'Provider',
  providerHint: 'Leave it on the main model to keep the reviewer on the route the Session already uses.',
  model: 'Model',
  modelHint: 'The reviewer inherits the main model until one is chosen here.',
  effort: 'Reasoning effort',
  effortDefault: 'Model default',
  effortHint: 'Leave it on the model default unless the reviewer needs a different depth.',
  followMain: 'Follow the main model',
  providerPlaceholder: 'provider route, for example deepseek-account',
  modelPlaceholder: 'model id, for example deepseek-flash',
  repair: 'Normalize a malformed decision',
  repairHint:
    'Repair 0.4.0 JSON decisions when the reply carries prose, code fences, an unexpected reason, or a truncated finish. On 0.4.1+ DSH validates the verdict tool call itself.',
  hint: 'Append the 0.4.0 format reminder',
  hintHint:
    'Repeat the JSON contract at the end of the reviewer system prompt on 0.4.0 only; on 0.4.1+ DSH owns the verdict-tool prompt.',
  retry: 'Retries',
  retryHint: 'Re-ask the reviewer when its answer cannot be read at all.',
  retryNone: 'No retry',
  retryOnce: '1 retry',
  retryTwice: '2 retries',
  fallback: 'When no decision can be read',
  fallbackDeny: 'Ask me (recommended)',
  fallbackFail: 'Fail the call',
  fallbackHint:
    '"Ask me" turns the call into a normal approval prompt, so a reviewer slip never blocks work silently.',
  askReason: 'Ask me why after I reject',
  askReasonHint:
    'A rejection can only say no, so the model would guess your intent. After it, one short question puts your reason into the model’s next step. The question never times out: skip it to settle the rejection at once.',
  saving: 'Saving…',
  saveFailed: 'The Host did not accept that change.',
  retrySave: 'Retry',
  autoSave: 'Changes save automatically; text fields save when you leave them.',
  readOnly: 'This profile stores settings read-only, so changes cannot be saved here.',
  unavailable: 'This profile has no editable configuration for this entry.',
  overridden: 'Customized',
  reset: 'Reset',
  noCatalog: 'The model catalog is unavailable here, so these are free-text fields.',
  reloadCatalog: 'Reload the model catalog',
};

const zh: Record<string, string> = {
  sectionModel: '审查模型',
  sectionRepair: '输出容错',
  sectionReason: '拒绝理由',
  enabled: '启用本插件',
  enabledHint: '关闭后自动审查完全按 DSH 原始行为运行。',
  nativeRoutingNotice:
    'DSH 0.4.1 起由原生设置选择审查模型并校验输出。请在 DSH 的自动权限模式设置中配置审查模型；本插件只保留拒绝理由追问。',
  provider: '提供方',
  providerHint: '保持“跟随主模型”时，审查沿用会话原本的提供方。',
  model: '模型',
  modelHint: '没有在此选择模型时，审查跟随主模型。',
  effort: '推理强度',
  effortDefault: '模型默认',
  effortHint: '除非审查需要不同的推理深度，否则保持模型默认。',
  followMain: '跟随主模型',
  providerPlaceholder: '提供方路由，例如 deepseek-account',
  modelPlaceholder: '模型 id，例如 deepseek-flash',
  repair: '修正不合规的裁决',
  repairHint: '0.4.0 的 JSON 裁决夹带文字、代码围栏、多余的 reason 或被截断时就地修正；0.4.1 起由 DSH 自己校验 verdict 工具调用。',
  hint: '追加 0.4.0 的格式提醒',
  hintHint: '只在 0.4.0 上于审查 system prompt 末尾再强调一次 JSON 协议；0.4.1 起由 DSH 自己维护 verdict 工具提示词。',
  retry: '重试次数',
  retryHint: '完全读不出裁决时，再问一次审查模型。',
  retryNone: '不重试',
  retryOnce: '1 次',
  retryTwice: '2 次',
  fallback: '读不出裁决时',
  fallbackDeny: '转人工审批（推荐）',
  fallbackFail: '让调用失败',
  fallbackHint: '“转人工审批”会把这次调用变成普通审批弹窗，审查失误不会静默卡住工作。',
  askReason: '我拒绝后，问一句为什么',
  askReasonHint:
    '审批只能答“允许/拒绝”，模型只能猜你的意图。拒绝后补一句理由，它就会进入模型下一步的上下文；提问不设时限，不想写就点「跳过」。',
  saving: '正在保存…',
  saveFailed: 'Host 没有接受这次修改。',
  retrySave: '重试',
  autoSave: '改动自动保存；文本框在离开输入框时写入。',
  readOnly: '当前 profile 以只读方式保存设置，这里的修改无法写入。',
  unavailable: '当前 profile 没有这份插件的可编辑配置。',
  overridden: '已自定义',
  reset: '恢复默认',
  noCatalog: '这里拿不到模型目录，下面按文本填写。',
  reloadCatalog: '重新读取模型目录',
};

const DICTS: Record<string, Record<string, string>> = {
  en,
  zh,
};

/** One model in the Host catalog. */
interface CatalogModel {
  id: string;
  name: string;
  reasoning?: { efforts?: { id: string; name: string }[] };
}

/** One provider group in the Host catalog. */
interface CatalogGroup {
  id: string;
  name: string;
  models: CatalogModel[];
}

/** The Host model catalog payload. */
interface Catalog {
  groups: CatalogGroup[];
}

/** Result envelope every Remote method returns. */
interface CatalogResult {
  ok: boolean;
  value?: Catalog;
  error?: { code?: string; message?: string };
}

/** The `models` Remote face this plugin reads the catalog from. */
interface ModelsGateway {
  catalog?: () => Promise<CatalogResult>;
}

/** The subset of the client module system that carries the Host release. */
interface ModuleSystemLike {
  manifest?: { release?: { version?: unknown } };
}

/** The Client context surface this plugin uses. */
interface ClientContext {
  get(name: string): unknown;
  effect(execute: () => void | (() => void), label?: string): void;
  slots: {
    inject(key: string, callback: () => () => void): () => void;
    register(options: { name: string; key: string; locale?: string }, component: unknown): () => void;
  };
  locale: {
    register(ns: string, dicts: Record<string, Record<string, string>>): () => void;
    bind(ns: string): (key: string) => string;
  };
}

/** The retry counts the picker offers, as the draft text it renders. */
const RETRY_CHOICES = ['0', '1', '2'];

/** A translate reader for the card. */
type Translate = (key: string) => string;

/** Props the slot hands the card, plus what it closes over. */
interface PanelProps {
  t: Translate;
  form: ReviewSettingsForm;
  /** Read the Host model catalog; undefined when this page has no session gateway. */
  loadCatalog: () => Promise<CatalogResult | undefined>;
  /** Whether DSH 0.4.1+ owns reviewer selection and output validation. */
  native: boolean;
}

/** The attribute object that scopes the card's stylesheet. */
const SCOPED = { [SCOPE]: '' } as Record<string, string>;

/** Render the card's own stylesheet once, inside the scoped wrapper. */
function Scoped(props: { children: ReactNode }): ReactElement {
  return (
    <div {...SCOPED}>
      <style>{STYLES}</style>
      {props.children}
    </div>
  );
}

/**
 * A settings row: the label beside the control, the hint on its own line under
 * it, and the native override controls at the end of the control line.
 * @param props - the row's identity, its copy, its override state, and the control itself.
 * @returns the row.
 */
function ControlField(props: {
  id: string;
  label: string;
  hint?: string;
  state: FieldState;
  disabled: boolean;
  t: Translate;
  onReset: () => void;
  children: (describedBy: string | undefined) => ReactNode;
}): ReactElement {
  const describedBy = props.hint === undefined ? undefined : `${props.id}-message`;
  return (
    <div className="ar-field">
      <label className="ar-label" htmlFor={props.id}>{props.label}</label>
      <div className="ar-control">
        {props.children(describedBy)}
        {props.state.overridden
          ? (
            <span className="ar-badges">
              <Tag tone="neutral">{props.t('overridden')}</Tag>
              <button type="button" className="ar-reset" disabled={props.disabled} onClick={props.onReset}>
                {props.t('reset')}
              </button>
            </span>
          )
          : null}
      </div>
      {describedBy === undefined
        ? null
        : (
          <p className="ar-hint" id={describedBy}>{props.hint}</p>
        )}
    </div>
  );
}

/**
 * A switch row: the copy on the left, the override controls and the switch on
 * the right.
 * @param props - the row's copy, its field state, its reset, and what a toggle asks for.
 * @returns the row.
 */
function SwitchRow(props: {
  label: string;
  hint: string;
  checked: boolean;
  state: FieldState;
  disabled: boolean;
  t: Translate;
  onChange: (next: boolean) => void;
  onReset: () => void;
}): ReactElement {
  return (
    <div className="ar-row">
      <div className="ar-text">
        <span className="ar-title">{props.label}</span>
        <p className="ar-desc">{props.hint}</p>
      </div>
      {props.state.overridden
        ? (
          <span className="ar-badges">
            <Tag tone="neutral">{props.t('overridden')}</Tag>
            <button type="button" className="ar-reset" disabled={props.disabled} onClick={props.onReset}>
              {props.t('reset')}
            </button>
          </span>
        )
        : null}
      <Switch
        checked={props.checked}
        label={props.label}
        disabled={props.disabled}
        onChange={props.onChange}
      />
    </div>
  );
}

/**
 * Render the settings page.
 * @param props - the translator, the auto-saving form, and the catalog read.
 * @returns the page's form.
 */
function Panel({ t, form, loadCatalog, native }: PanelProps): ReactElement {
  const state = useSyncExternalStore(form.subscribe, form.getSnapshot);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const sectionModelId = useId();
  const sectionRepairId = useId();
  const sectionReasonId = useId();
  const translate = useRef(t);
  translate.current = t;

  useEffect(() => {
    if (native) return;
    let alive = true;
    const read = async (): Promise<void> => {
      const result = await loadCatalog();
      if (!alive) return;
      if (result === undefined) {
        setCatalogError(translate.current('noCatalog'));
        return;
      }
      if (result.ok && result.value !== undefined) {
        setCatalogError(null);
        setCatalog(result.value);
        return;
      }
      setCatalogError(result.error?.message ?? translate.current('noCatalog'));
    };
    read().catch((error: unknown) => {
      if (alive) setCatalogError(error instanceof Error ? error.message : String(error));
    });
    return () => {
      alive = false;
    };
  }, [attempt, loadCatalog, native]);

  // A text draft is staged while it is typed and committed on blur or Enter;
  // leaving the page must not strand it, so the card writes whatever remains.
  // The route check survives this cleanup: a write already crossing the wire
  // can still need it, and the form drops it once that run ends.
  useEffect(() => () => {
    void form.commit();
    form.detach();
  }, [form]);

  const disabled = !state.writable;
  const groups = catalog?.groups ?? [];
  // The controls show the value the commit writes: drafts are trimmed the same
  // way `plan()` trims them, so a typed space cannot make a served model look
  // unknown at compare time.
  const provider = state.provider.text.trim();
  const model = state.model.text.trim();
  const effortText = state.reasoningEffort.text.trim();
  const group = groups.find((candidate) => candidate.id === provider);
  const selectedModel = group?.models.find((candidate) => candidate.id === model);
  const efforts = selectedModel?.reasoning?.efforts ?? [];
  const catalogUnavailable = catalog === null;
  /** Write whatever the controls have staged. */
  const commit = (): void => { void form.commit(); };
  /**
   * Stage the clears a route change implies: a model the provider does not
   * serve falls back to the main model, and an effort the chosen model does
   * not offer falls back to the model default. Compatible selections stay.
   * @param providerAfter - provider the route now names.
   * @param modelAfter - model the route now names.
   */
  const settleRoute = (providerAfter: string, modelAfter: string): void => {
    const providerId = providerAfter.trim();
    const modelId = modelAfter.trim();
    if (providerId === '' || catalogUnavailable) return;
    const models = groups.find((candidate) => candidate.id === providerId)?.models ?? [];
    if (modelId !== '' && !models.some((candidate) => candidate.id === modelId)) {
      form.edit('model', '');
      if (form.getSnapshot().reasoningEffort.text.trim() !== '') form.edit('reasoningEffort', '');
      return;
    }
    if (modelId === '') return;
    const offered = models.find((candidate) => candidate.id === modelId)?.reasoning?.efforts ?? [];
    const effort = form.getSnapshot().reasoningEffort.text.trim();
    if (effort !== '' && !offered.some((candidate) => candidate.id === effort)) {
      form.edit('reasoningEffort', '');
    }
  };

  const chooseProvider = (next: string): void => {
    form.edit('provider', next);
    settleRoute(next, form.getSnapshot().model.text);
    commit();
  };

  const resetProvider = (): void => {
    form.resetField('provider');
    const after = form.getSnapshot();
    settleRoute(after.provider.text, after.model.text);
    commit();
  };

  const chooseModel = (next: string): void => {
    form.edit('model', next);
    settleRoute(form.getSnapshot().provider.text, next);
    commit();
  };

  const resetModel = (): void => {
    form.resetField('model');
    const after = form.getSnapshot();
    settleRoute(after.provider.text, after.model.text);
    commit();
  };

  // A commit re-runs the route check against the values the Host holds now, so
  // a concurrent write cannot leave the staged provider with a model it cannot
  // serve. The closure is refreshed after every render to read the current
  // catalog, and it is not cleared here: an unmount can leave a commit running
  // that still needs it.
  useEffect(() => {
    form.setBeforeCommit(() => {
      const current = form.getSnapshot();
      settleRoute(current.provider.text, current.model.text);
    });
  });

  // Hooks run before this line, so a namespace that stops being served does not
  // change the hook order when it comes back.
  if (!state.available) return <Unavailable t={t} />;

  const providerField = (
    <ControlField
      id="plugin-config-auto-review-provider" label={t('provider')} hint={t('providerHint')} state={state.provider}
      disabled={disabled} t={t} onReset={resetProvider}
    >
      {describedBy => (catalogUnavailable
        ? (
          <input
            id="plugin-config-auto-review-provider" className="ar-input" type="text"
            value={state.provider.text} placeholder={t('providerPlaceholder')} disabled={disabled}
            aria-describedby={describedBy}
            onChange={(event) => { form.edit('provider', event.target.value); }}
            onBlur={() => { commit(); }}
            onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) commit(); }}
          />
        )
        : (
          <select
            id="plugin-config-auto-review-provider" className="ar-select" value={provider} disabled={disabled}
            aria-describedby={describedBy}
            onChange={(event) => { chooseProvider(event.target.value); }}
          >
            <option value="">{t('followMain')}</option>
            {groups.map(candidate => (
              <option key={candidate.id} value={candidate.id}>{candidate.name || candidate.id}</option>
            ))}
            {provider !== '' && group === undefined ? <option value={provider}>{provider}</option> : null}
          </select>
        ))}
    </ControlField>
  );

  const modelField = (
    <ControlField
      id="plugin-config-auto-review-model" label={t('model')} hint={t('modelHint')} state={state.model}
      disabled={disabled} t={t} onReset={resetModel}
    >
      {describedBy => (catalogUnavailable
        ? (
          <input
            id="plugin-config-auto-review-model" className="ar-input" type="text"
            value={state.model.text} placeholder={t('modelPlaceholder')}
            disabled={disabled || provider === ''} aria-describedby={describedBy}
            onChange={(event) => { form.edit('model', event.target.value); }}
            onBlur={() => { commit(); }}
            onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) commit(); }}
          />
        )
        : (
          <select
            id="plugin-config-auto-review-model" className="ar-select" value={model}
            disabled={disabled || provider === ''} aria-describedby={describedBy}
            onChange={(event) => { chooseModel(event.target.value); }}
          >
            <option value="">{t('followMain')}</option>
            {(group?.models ?? []).map(candidate => (
              <option key={candidate.id} value={candidate.id}>{candidate.name || candidate.id}</option>
            ))}
            {model !== '' && selectedModel === undefined ? <option value={model}>{model}</option> : null}
          </select>
        ))}
    </ControlField>
  );

  return (
    <Scoped>
      <div className="ar-form">
        {state.writable ? null : <p className="ar-frame-notice" role="status">{t('readOnly')}</p>}
        <section className="ar-section">
          <SwitchRow
            label={t('enabled')} hint={t('enabledHint')} checked={state.enabled.text !== 'false'}
            state={state.enabled} disabled={disabled} t={t}
            onChange={(next) => { form.edit('enabled', next ? 'true' : 'false'); commit(); }}
            onReset={() => { form.resetField('enabled'); commit(); }}
          />
        </section>
        {native
          ? (
            <section className="ar-section" aria-labelledby={sectionModelId}>
              <h4 className="ar-section-title" id={sectionModelId}>{t('sectionModel')}</h4>
              <p className="ar-frame-notice" role="status">{t('nativeRoutingNotice')}</p>
            </section>
          )
          : (
            <>
              <section className="ar-section" aria-labelledby={sectionModelId}>
                <h4 className="ar-section-title" id={sectionModelId}>{t('sectionModel')}</h4>
                {catalogError === null ? null : (
                  <p className="ar-notice" role="status">
                    <span>{catalogError}</span>
                    <Button variant="outline" size="sm" onClick={() => { setAttempt((value) => value + 1); }}>
                      {t('reloadCatalog')}
                    </Button>
                  </p>
                )}
                {providerField}
                {modelField}
                {efforts.length === 0 ? null : (
                  <ControlField
                    id="plugin-config-auto-review-effort" label={t('effort')} hint={t('effortHint')} state={state.reasoningEffort}
                    disabled={disabled} t={t} onReset={() => { form.resetField('reasoningEffort'); commit(); }}
                  >
                    {describedBy => (
                      <select
                        id="plugin-config-auto-review-effort" className="ar-select" value={effortText}
                        disabled={disabled} aria-describedby={describedBy}
                        onChange={(event) => { form.edit('reasoningEffort', event.target.value); commit(); }}
                      >
                        <option value="">{t('effortDefault')}</option>
                        {efforts.map(candidate => (
                          <option key={candidate.id} value={candidate.id}>{candidate.name || candidate.id}</option>
                        ))}
                      </select>
                    )}
                  </ControlField>
                )}
              </section>

              <section className="ar-section" aria-labelledby={sectionRepairId}>
                <h4 className="ar-section-title" id={sectionRepairId}>{t('sectionRepair')}</h4>
                <SwitchRow
                  label={t('repair')} hint={t('repairHint')} checked={state.repair.text !== 'false'}
                  state={state.repair} disabled={disabled} t={t}
                  onChange={(next) => { form.edit('repair', next ? 'true' : 'false'); commit(); }}
                  onReset={() => { form.resetField('repair'); commit(); }}
                />
                <SwitchRow
                  label={t('hint')} hint={t('hintHint')} checked={state.hint.text !== 'false'}
                  state={state.hint} disabled={disabled} t={t}
                  onChange={(next) => { form.edit('hint', next ? 'true' : 'false'); commit(); }}
                  onReset={() => { form.resetField('hint'); commit(); }}
                />
                <ControlField
                  id="plugin-config-auto-review-retry" label={t('retry')} hint={t('retryHint')} state={state.retry}
                  disabled={disabled} t={t} onReset={() => { form.resetField('retry'); commit(); }}
                >
                  {describedBy => (
                    <select
                      id="plugin-config-auto-review-retry" className="ar-select" value={state.retry.text} disabled={disabled}
                      aria-describedby={describedBy}
                      onChange={(event) => { form.edit('retry', event.target.value); commit(); }}
                    >
                      <option value="0">{t('retryNone')}</option>
                      <option value="1">{t('retryOnce')}</option>
                      <option value="2">{t('retryTwice')}</option>
                      {RETRY_CHOICES.includes(state.retry.text)
                        ? null
                        : <option value={state.retry.text} disabled>{state.retry.text}</option>}
                    </select>
                  )}
                </ControlField>
                <ControlField
                  id="plugin-config-auto-review-fallback" label={t('fallback')} hint={t('fallbackHint')} state={state.fallback}
                  disabled={disabled} t={t} onReset={() => { form.resetField('fallback'); commit(); }}
                >
                  {describedBy => (
                    <select
                      id="plugin-config-auto-review-fallback" className="ar-select" value={state.fallback.text}
                      disabled={disabled} aria-describedby={describedBy}
                      onChange={(event) => { form.edit('fallback', event.target.value); commit(); }}
                    >
                      <option value="deny">{t('fallbackDeny')}</option>
                      <option value="fail">{t('fallbackFail')}</option>
                    </select>
                  )}
                </ControlField>
              </section>
            </>
          )}

        <section className="ar-section" aria-labelledby={sectionReasonId}>
          <h4 className="ar-section-title" id={sectionReasonId}>{t('sectionReason')}</h4>
          <SwitchRow
            label={t('askReason')} hint={t('askReasonHint')} checked={state.askReason.text !== 'false'}
            state={state.askReason} disabled={disabled} t={t}
            onChange={(next) => { form.edit('askReason', next ? 'true' : 'false'); commit(); }}
            onReset={() => { form.resetField('askReason'); commit(); }}
          />
        </section>

        {state.writable
          ? (
            <div className="ar-footer">
              <p
                className={state.failed ? 'ar-status ar-status-failed' : 'ar-status'}
                role={state.failed || state.saving ? 'status' : undefined}
              >
                {state.failed ? t('saveFailed') : state.saving ? t('saving') : t('autoSave')}
              </p>
              {state.failed
                ? <Button variant="outline" size="sm" onClick={commit}>{t('retrySave')}</Button>
                : null}
            </div>
          )
          : null}
      </div>
    </Scoped>
  );
}

/** The state a card without a served namespace shows: the unavailable line. */
function Unavailable({ t }: { t: Translate }): ReactElement {
  return (
    <Scoped>
      <p className="ar-frame-notice" role="status">{t('unavailable')}</p>
    </Scoped>
  );
}

/**
 * Read the model catalog from the `models` Remote.
 *
 * Every supported DSH line serves it at `remote:models`; a profile with no LLM
 * registry mounts no `models` service, which is what leaves the card on its
 * text fields.
 * @param ctx - the Client plugin context.
 * @returns the catalog envelope, or undefined when the gateway is unreachable.
 */
async function readCatalog(ctx: ClientContext): Promise<CatalogResult | undefined> {
  const models = ctx.get('remote:models') as ModelsGateway | undefined;
  return typeof models?.catalog === 'function' ? models.catalog() : undefined;
}

/** Read the page's boot DSH version from the module system or boot graph. */
function readClientDshVersion(ctx: ClientContext): unknown {
  const modules = ctx.get('modules') as ModuleSystemLike | undefined;
  const fromModules = modules?.manifest?.release?.version;
  if (typeof fromModules === 'string') return fromModules;
  if (typeof window !== 'undefined') {
    // eslint-disable-next-line no-underscore-dangle -- DSH's public boot graph global.
    const boot = (window as { __DSH_BOOT__?: { release?: { version?: unknown } } }).__DSH_BOOT__;
    if (typeof boot?.release?.version === 'string') return boot.release.version;
  }
  return undefined;
}

/**
 * Register the card when the plugin loads.
 *
 * `remote:models` is deliberately absent from the list: a profile without an
 * LLM registry has no `models` service, and injecting it would keep the plugin
 * from ever activating there. The reader above resolves the service by name
 * instead, at the moment the card asks for the catalog.
 */
export const inject = ['slots', 'locale', 'configForms'] as const;

/**
 * Install the settings page.
 * @param ctx - the Client plugin context.
 */
export function apply(ctx: ClientContext): void {
  // Localization is a convenience: a refusal here must never cost the card.
  ctx.effect(() => {
    try {
      return ctx.locale.register(NS, DICTS);
    } catch (error) {
      console.warn('[dsh-auto-review-model-select] locale registration failed', error);
      return () => {};
    }
  }, 'auto-review-model-select: locale dictionary');

  const fallback = ctx.locale.bind(NS);
  let cached: ReviewSettingsForm | undefined;

  // The form outlives a visit to the page, so its subscription is
  // released with the plugin rather than with the card.
  ctx.effect(() => () => { cached?.dispose(); }, 'auto-review-model-select: settings form');

  /** Resolve the entry's form once the settings service and namespace exist. */
  const settings = (): ReviewSettingsForm | undefined => {
    if (cached !== undefined) return cached;
    const service = ctx.get('configForms') as { get?: (id: string) => unknown } | undefined;
    if (typeof service?.get !== 'function') return undefined;
    // `ConfigForms.get` creates a controller for any entry id, so it neither
    // throws nor returns undefined; only the service's absence is checked.
    cached = new ReviewSettingsForm(service.get(NS) as ConstructorParameters<typeof ReviewSettingsForm>[0]);
    return cached;
  };

  /** Read the model catalog through whichever Remote namespace serves it. */
  const loadCatalog = (): Promise<CatalogResult | undefined> => readCatalog(ctx);

  const Card = (props: { t?: Translate }): ReactElement => {
    const t = props.t ?? fallback;
    const form = settings();
    if (form === undefined) return <Unavailable t={t} />;
    return (
      <Panel
        t={t}
        form={form}
        loadCatalog={loadCatalog}
        native={isNativeAutoReviewRelease(readClientDshVersion(ctx))}
      />
    );
  };

  ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register(
    { name: 'plugins.bundle.config', key: NS, locale: NS },
    Card,
  ));
}
