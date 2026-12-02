/**
 * The card's one stylesheet.
 *
 * Everything the shipped form primitives already draw — the save, the switch,
 * the tags — comes from those components. What is left is the field row and the
 * two controls the card builds itself: the enum picker and the free-text input.
 * Their metrics and tokens are copied from the shipped form styles
 * (`settings-form/fields.module.css`, the Models section's `select.input`), so
 * the card measures and colors like a native page even though its class names
 * cannot come from a shipped CSS module.
 *
 * A row keeps the label beside its control and the explanation on its own line
 * under the control, so a page with a handful of wide controls stays compact;
 * entries of one section carry no dividers, only the section spacing. The rules
 * are scoped by the wrapper's `data-dsh-auto-review` attribute and render as a
 * React element, so unmounting the card removes them.
 *
 * @module dsh-auto-review-model-select/client/styles
 */

/** Attribute on the card root that scopes every rule below. */
export const SCOPE = 'data-dsh-auto-review';

/** The chevron of a native enum picker: a data URI, since an inline style cannot resolve a token. */
const CHEVRON =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12' fill='none'%3E%3Cpath d='M3 4.5L6 7.5L9 4.5' stroke='%2381858C' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\")";

/** The card's stylesheet text. */
export const STYLES = `
/* Sections: title, then rows, told apart by spacing alone. */
[${SCOPE}] .ar-section { display: flex; flex-direction: column; }
[${SCOPE}] .ar-section + .ar-section { margin-top: 32px; }
[${SCOPE}] .ar-section-title { margin: 0; font-size: 14px; font-weight: 500; line-height: 20px; color: var(--dsw-alias-label-primary); }

/* A labelled control: label in its own column, control beside it, hint below. */
[${SCOPE}] .ar-field { display: grid; grid-template-columns: 112px minmax(0, 1fr); align-items: center; column-gap: 16px; row-gap: 6px; padding: 10px 0; }
[${SCOPE}] .ar-label { font-size: 13px; font-weight: 500; line-height: 1.5; color: var(--dsw-alias-label-primary); }
[${SCOPE}] .ar-control { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; min-width: 0; }
[${SCOPE}] .ar-badges { display: inline-flex; align-items: center; gap: 8px; margin-inline-start: auto; }
[${SCOPE}] .ar-reset { border: none; background: none; padding: 0; font: inherit; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary); cursor: pointer; }
[${SCOPE}] .ar-reset:disabled { cursor: default; }
@media (hover: hover) {
  [${SCOPE}] .ar-reset:hover:not(:disabled) { color: var(--dsw-alias-label-primary); }
}
[${SCOPE}] .ar-hint { grid-column: 2; margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); }

/* Enum picker: the shipped form field's geometry and focus ring. */
[${SCOPE}] .ar-select {
  box-sizing: border-box;
  width: 100%;
  max-width: 240px;
  height: 34px;
  padding: 0 32px 0 12px;
  border: 0.5px solid var(--dsw-alias-border-l4);
  border-radius: var(--dsw-radius-md);
  background-color: var(--dsw-alias-bg-layer-3);
  background-image: ${CHEVRON};
  background-repeat: no-repeat;
  background-position: right 12px center;
  background-size: 12px 12px;
  font: inherit;
  font-size: 13px;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary);
  appearance: none;
  cursor: pointer;
}
[${SCOPE}] .ar-select:focus-visible { outline: none; border-color: var(--dsw-alias-state-business-primary); }
[${SCOPE}] .ar-select:disabled { color: var(--dsw-alias-label-tertiary); cursor: default; }
@media (hover: hover) {
  [${SCOPE}] .ar-select:hover:not(:disabled) { background-color: var(--dsw-alias-interactive-bg-hover); }
}

/* Free-text input for the same row: the shipped settings field, exactly. */
[${SCOPE}] .ar-input {
  box-sizing: border-box;
  width: 100%;
  max-width: 240px;
  height: 34px;
  padding: 0 12px;
  border: 0.5px solid var(--dsw-alias-border-l4);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-3);
  font: inherit;
  font-size: 13px;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary);
}
[${SCOPE}] .ar-input::placeholder { color: var(--dsw-alias-label-dimmed); }
[${SCOPE}] .ar-input:focus-visible { outline: none; border-color: var(--dsw-alias-state-business-primary); }
[${SCOPE}] .ar-input:disabled { color: var(--dsw-alias-label-tertiary); cursor: default; }

/* A switch row: the copy on the left, the control on the right. */
[${SCOPE}] .ar-row { display: flex; align-items: center; justify-content: space-between; gap: 24px; padding: 10px 0; }
[${SCOPE}] .ar-text { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
[${SCOPE}] .ar-title { font-size: 13px; font-weight: 500; line-height: 1.5; color: var(--dsw-alias-label-primary); }
[${SCOPE}] .ar-desc { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }

/* A quiet in-place notice: a catalog that could not be read. */
[${SCOPE}] .ar-notice { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin: 8px 0 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); }

/* A narrow page stacks the label above its control instead of squeezing both. */
@media (max-width: 560px) {
  [${SCOPE}] .ar-field { grid-template-columns: minmax(0, 1fr); }
  [${SCOPE}] .ar-hint { grid-column: 1; }
}
`;