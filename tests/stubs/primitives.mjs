/**
 * Test doubles for `@deepseek-ai/dsh-client-ui-primitives`.
 *
 * The shipped package's runtime entry pulls dependencies (markdown, syntax
 * highlighting, CSS modules) that only the web shell can serve, so a Node test
 * cannot load it. These doubles keep the contract this plugin's card relies on —
 * which copy each component renders and which callback each control fires — so
 * the suite still proves the plugin's own wiring: auto-save, the reset, and the
 * copy the page shows. The real artwork and focus behaviour belong to the shell
 * and are exercised there.
 */
import React from 'react';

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
