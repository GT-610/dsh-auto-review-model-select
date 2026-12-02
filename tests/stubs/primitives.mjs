/**
 * Test doubles for `@deepseek-ai/dsh-client-ui-primitives`.
 *
 * The shipped package's runtime entry pulls dependencies (markdown, syntax
 * highlighting, CSS modules) that only the web shell can serve, so a Node test
 * cannot load it. These doubles keep the contract this plugin's card relies on —
 * which copy each component renders and which callback each control fires — so
 * the suite still proves the plugin's own wiring: staging, the save, the reset,
 * and the copy the page shows. The real artwork and focus behaviour belong to
 * the shell and are exercised there.
 */
import React from 'react';

/** The shipped form frame: the read-only notice, the controls, and the save. */
export function SettingsForm({ labels, state, onSave, onDiscard, children }) {
  void onDiscard;
  if (!state.available) {
    return React.createElement('p', { role: 'status' }, labels.unavailable);
  }
  return React.createElement(
    'div',
    { 'data-settings-form': '' },
    state.writable ? null : React.createElement('p', { role: 'status' }, labels.readOnly),
    children,
    React.createElement(
      'div',
      null,
      state.failed ? React.createElement('p', { role: 'status' }, labels.saveFailed) : null,
      React.createElement(
        'button',
        { type: 'button', disabled: !state.dirty || state.invalid || state.saving, onClick: onSave },
        state.saving ? labels.saving : labels.save,
      ),
    ),
  );
}

/** A staged text control: label, override reset, input, and hint. */
export function SettingsValueField(props) {
  return React.createElement(
    'div',
    { 'data-settings-value-field': props.id },
    React.createElement(
      'div',
      null,
      React.createElement('label', { htmlFor: props.id }, props.label),
      props.overridden
        ? React.createElement('button', { type: 'button', disabled: props.disabled, onClick: props.onReset }, props.resetLabel)
        : null,
    ),
    React.createElement('input', {
      id: props.id,
      type: 'text',
      value: props.text,
      placeholder: props.placeholder,
      disabled: props.disabled,
      onChange: (event) => { props.onEdit(event.target.value); },
    }),
    props.invalid || props.hint !== undefined
      ? React.createElement('p', null, props.invalid ? props.invalidLabel : props.hint)
      : null,
  );
}

/** A two-state toggle. */
export function Switch({ checked, onChange, label, disabled }) {
  return React.createElement('button', {
    type: 'button',
    role: 'switch',
    'aria-checked': checked,
    'aria-label': label,
    disabled,
    onClick: () => { onChange(!checked); },
  });
}

/** A read-only capsule badge. */
export function Tag({ tone, children }) {
  return React.createElement('span', { 'data-tone': tone }, children);
}

/** A native button. */
export function Button({ variant, size, children, ...rest }) {
  void variant;
  void size;
  return React.createElement('button', { type: 'button', ...rest }, children);
}