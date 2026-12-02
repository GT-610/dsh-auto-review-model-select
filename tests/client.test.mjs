import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import React from 'react';
import jsxRuntime from 'react/jsx-runtime';
import renderer from 'react-test-renderer';

import * as primitives from './stubs/primitives.mjs';
import { tick } from './helpers.mjs';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { act, create } = renderer;

/** The shipped client artifact the web shell loads. */
const source = readFileSync(new URL('../dist/client.cjs', import.meta.url), 'utf8');

/** The modules the web shell seeds into the bundle's table. */
const PLATFORM = {
  react: React,
  'react/jsx-runtime': jsxRuntime,
  '@deepseek-ai/dsh-client-ui-primitives': primitives,
};

/** Load the bundle and return the plugin definition it registers. */
function loadPlugin() {
  let entry;
  vm.runInNewContext(source, {
    window: {
      __ModuleLoader__: {
        load: (value) => {
          entry = value;
        },
      },
    },
    console,
    URL,
  });
  assert.ok(entry, 'the bundle must register itself with the module loader');
  assert.equal(entry.id, 'dsh-auto-review-model-select');
  return entry.factory((name) => {
    const module = PLATFORM[name];
    if (module === undefined) throw new Error(`unexpected require: ${name}`);
    return module;
  });
}

/**
 * A configuration form shaped like `ConfigFormController`, backed by a mutable
 * store so a save is observable the way a Host acceptance is.
 */
function configForm(options = {}) {
  const {
    value = {}, base = {}, user = {}, status = 'ready', writable = true, revision = 4,
    confirm = () => true, throws = false, hold = false,
  } = options;
  const mutates = [];
  const listeners = new Set();
  let releaseGate;
  const gate = hold ? new Promise((resolve) => { releaseGate = resolve; }) : undefined;
  const state = { value: { ...value }, base: { ...base }, user: { ...user }, revision };
  const scope = {
    getSnapshot: () => ({
      status,
      value: state.value,
      base: state.base,
      user: state.user,
      revision: state.revision,
      writable,
    }),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        scope.unsubscribed = true;
      };
    },
    async mutate(ops, at) {
      mutates.push({ ops, at });
      if (gate !== undefined) await gate;
      if (throws) throw new Error('transport down');
      if (!confirm(ops)) return false;
      for (const op of ops) {
        const field = op.path[0];
        if (op.op === 'set') {
          state.value[field] = op.value;
          state.user[field] = op.value;
        } else {
          delete state.user[field];
          state.value[field] = state.base[field];
        }
      }
      state.revision += 1;
      for (const listener of listeners) listener();
      return true;
    },
    unsubscribed: false,
  };
  return {
    scope,
    mutates,
    /** Apply a write from another client: the model a concurrent writer changes. */
    update: (field, next) => {
      state.value[field] = next;
      state.user[field] = next;
      state.revision += 1;
      for (const listener of listeners) listener();
    },
    release: () => { releaseGate?.(); },
  };
}

/** Build the Client context and record what the plugin does with it. */
function harness(options = {}) {
  const { remote, noForm = false, form } = options;
  const records = [];
  const registered = [];
  const cleanups = [];
  let localeDicts;
  let localeDisposed = false;
  const { scope, mutates } = form ?? configForm(options);

  const ctx = {
    get(name) {
      if (name === 'configForms' && !noForm) {
        return {
          get: (id) => {
            records.push(['form', id]);
            return scope;
          },
        };
      }
      if (name === 'remote.session') return remote;
      return undefined;
    },
    effect(execute) {
      const cleanup = execute();
      const disposer = typeof cleanup === 'function' ? cleanup : () => {};
      cleanups.push(disposer);
      return disposer;
    },
    locale: {
      register(ns, dicts) {
        localeDicts = dicts;
        records.push(['locale', ns]);
        return () => {
          localeDisposed = true;
        };
      },
      bind: () => (key) => `t:${key}`,
    },
    slots: {
      inject(key, callback) {
        records.push(['inject', key]);
        callback();
        return () => {};
      },
      register(options_, component) {
        records.push(['register', options_.name, options_.key, options_.locale]);
        registered.push(component);
        return () => {};
      },
    },
  };

  return {
    ctx,
    scope,
    mutates,
    records,
    registered,
    dicts: () => localeDicts,
    localeDisposed: () => localeDisposed,
    dispose() {
      for (const cleanup of cleanups.splice(0)) cleanup();
    },
  };
}

/** A two-provider catalog used by the provider-switch tests. */
function twoProviderCatalog() {
  return {
    modelCatalog: async () => ({
      ok: true,
      value: {
        groups: [
          { id: 'prov-a', name: 'A', models: [{ id: 'model-a', name: 'MA' }] },
          { id: 'prov-b', name: 'B', models: [{ id: 'model-b', name: 'MB' }] },
        ],
      },
    }),
  };
}

/** Mount the registered card and settle its catalog read. */
async function mount(plugin, box, props = {}) {
  plugin.apply(box.ctx);
  return renderCard(box.registered[0], props);
}

/** Render one already-registered card. */
async function renderCard(Card, props = {}) {
  assert.equal(typeof Card, 'function');
  let tree;
  await act(async () => {
    tree = create(React.createElement(Card, { t: (key) => `t:${key}`, ...props }));
    await tick();
  });
  return tree;
}

/** Flatten every text node in a rendered tree. */
function textOf(json) {
  if (json === null || json === undefined || json === false) return '';
  if (typeof json === 'string' || typeof json === 'number') return String(json);
  if (Array.isArray(json)) return json.map((item) => textOf(item)).join('');
  return textOf(json.children);
}

/** All rendered nodes matching a predicate. */
function findAll(tree, predicate) {
  return tree.root.findAll(predicate);
}

/** The one rendered `<select>` with this id. */
function selectById(tree, id) {
  return findAll(tree, (node) => node.type === 'select' && node.props.id === id)[0];
}

/** The one rendered `<input>` with this id. */
function inputById(tree, id) {
  return findAll(tree, (node) => node.type === 'input' && node.props.id === id)[0];
}

/** The one rendered switch whose accessible name reads as this translator key. */
function switchByLabel(tree, label) {
  return findAll(tree, (node) => node.type === 'button' && node.props.role === 'switch' && node.props['aria-label'] === label)[0];
}

/** The one rendered button whose text reads as this translator key. */
function buttonByText(tree, label) {
  return findAll(tree, (node) => node.type === 'button' && textOf(node) === label)[0];
}

/** Click one node and settle the staged form's write. */
async function click(node) {
  await act(async () => {
    node.props.onClick();
    await tick();
  });
}

/** Change one control and settle the staged state. */
async function change(node, value) {
  await act(async () => {
    node.props.onChange({ target: { value } });
    await tick();
  });
}

/** Recorded mutations, copied into this realm so object comparisons work. */
function opsOf(written) {
  return JSON.parse(JSON.stringify(written));
}

/** The record rows of one kind. */
function recordsOf(box, kind) {
  return box.records.filter((entry) => entry[0] === kind);
}

test('registers the card under the bundle name with its services', async () => {
  const plugin = loadPlugin();
  assert.ok(Array.isArray(plugin.inject));
  assert.deepEqual([...plugin.inject], ['slots', 'locale', 'configForms', 'remote.session']);

  const box = harness();
  plugin.apply(box.ctx);

  assert.deepEqual(recordsOf(box, 'inject'), [['inject', 'plugins.bundle.config']]);
  assert.deepEqual(recordsOf(box, 'register'), [
    ['register', 'plugins.bundle.config', 'dsh-auto-review-model-select', 'dsh-auto-review-model-select'],
  ]);

  await renderCard(box.registered[0]);
  assert.deepEqual(recordsOf(box, 'form'), [['form', 'dsh-auto-review-model-select']]);

  const dicts = box.dicts();
  assert.deepEqual(Object.keys(dicts).toSorted(), ['en', 'zh']);
  assert.deepEqual(Object.keys(dicts.en).toSorted(), Object.keys(dicts.zh).toSorted(), 'every locale defines the same copy');
});

test('owns the locale dictionary registration and releases the form subscription', () => {
  const plugin = loadPlugin();
  const box = harness();
  plugin.apply(box.ctx);

  box.dispose();

  assert.equal(box.localeDisposed(), true, 'the dictionary must be released with the plugin');
  assert.equal(box.scope.unsubscribed, false, 'the form is only subscribed once a card mounts');

  const mounted = harness();
  const pending = mount(plugin, mounted);
  return pending.then(() => {
    mounted.dispose();
    assert.equal(mounted.scope.unsubscribed, true, 'the form subscription goes with the plugin');
  });
});

test('renders the current values in native controls', async () => {
  const plugin = loadPlugin();
  const box = harness({
    value: {
      enabled: false,
      provider: 'main-provider',
      model: 'main-model',
      repair: false,
      hint: true,
      retry: 2,
      fallback: 'fail',
    },
  });
  const tree = await mount(plugin, box);

  assert.equal(
    findAll(tree, (node) => node.type === 'h4' && textOf(node) === 't:sectionModel').length,
    1,
    'sections are titled the way a native page titles them',
  );
  assert.equal(switchByLabel(tree, 't:enabled').props['aria-checked'], false, 'the plugin is switched off');
  assert.equal(switchByLabel(tree, 't:repair').props['aria-checked'], false, 'repair is off');
  assert.equal(switchByLabel(tree, 't:hint').props['aria-checked'], true, 'hint is on');
  assert.equal(switchByLabel(tree, 't:askReason').props['aria-checked'], true, 'the reason question defaults on');
  assert.equal(selectById(tree, 'plugin-config-auto-review-retry').props.value, '2');
  assert.equal(selectById(tree, 'plugin-config-auto-review-fallback').props.value, 'fail');
});

test('stages switch edits until the save writes them once', async () => {
  const box = harness({ value: { repair: true } });
  const plugin = loadPlugin();
  const tree = await mount(plugin, box);
  const { scope, mutates: written } = box;

  await click(switchByLabel(tree, 't:repair'));
  assert.equal(switchByLabel(tree, 't:repair').props['aria-checked'], false, 'the draft shows the staged value');
  assert.equal(written.length, 0, 'nothing is written before the save');

  await click(buttonByText(tree, 't:save'));

  assert.deepEqual(opsOf(written), [{ ops: [{ op: 'set', path: ['repair'], value: false }], at: 4 }]);
  assert.equal(switchByLabel(tree, 't:repair').props['aria-checked'], false);
  assert.equal(buttonByText(tree, 't:save').props.disabled, true, 'a saved form is no longer dirty');
  assert.equal(scope.getSnapshot().revision, 5);
});

test('keeps the drafts and says so when the Host refuses the save', async () => {
  const plugin = loadPlugin();
  const box = harness({ value: { repair: true }, confirm: () => false });
  const tree = await mount(plugin, box);

  await click(switchByLabel(tree, 't:repair'));
  await click(buttonByText(tree, 't:save'));

  assert.match(textOf(tree.toJSON()), /t:saveFailed/);
  assert.equal(switchByLabel(tree, 't:repair').props['aria-checked'], false, 'the draft survives a refusal');
  assert.equal(buttonByText(tree, 't:save').props.disabled, false, 'the reader can save again');
});

test('surfaces a transport failure as the same failed save', async () => {
  const plugin = loadPlugin();
  const box = harness({ throws: true });
  const tree = await mount(plugin, box);

  await click(switchByLabel(tree, 't:enabled'));
  await click(buttonByText(tree, 't:save'));

  assert.match(textOf(tree.toJSON()), /t:saveFailed/);
});

test('resets an overridden field to the inherited value', async () => {
  const form = configForm({ value: { retry: 2 }, base: { retry: 1 }, user: { retry: 2 } });
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({ form }));

  assert.match(textOf(tree.toJSON()), /t:overridden/);
  const reset = buttonByText(tree, 't:reset');
  assert.ok(reset, 'an overridden field offers the native reset');
  await click(reset);
  assert.equal(selectById(tree, 'plugin-config-auto-review-retry').props.value, '1', 'the control previews the value it re-inherits');

  await click(buttonByText(tree, 't:save'));
  assert.deepEqual(opsOf(form.mutates), [{ ops: [{ op: 'unset', path: ['retry'] }], at: 4 }]);
  assert.equal(textOf(tree.toJSON()).includes('t:overridden'), false, 'the reset control goes with the override');
});

test('clears the model when the chosen provider does not serve it', async () => {
  const form = configForm({
    value: { provider: 'prov-a', model: 'model-a' },
    user: { provider: 'prov-a', model: 'model-a' },
  });
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({ form, remote: twoProviderCatalog() }));

  await change(selectById(tree, 'plugin-config-auto-review-provider'), 'prov-b');
  assert.equal(selectById(tree, 'plugin-config-auto-review-model').props.value, '', 'the stale model is cleared in the draft');

  await click(buttonByText(tree, 't:save'));
  assert.deepEqual(opsOf(form.mutates[0].ops), [
    { op: 'set', path: ['provider'], value: 'prov-b' },
    { op: 'set', path: ['model'], value: '' },
  ]);
});

test('offers the Host catalog as provider, model, and effort selects', async () => {
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({
    value: { provider: 'prov-a', model: 'model-a' },
    remote: {
      modelCatalog: async () => ({
        ok: true,
        value: {
          groups: [{
            id: 'prov-a',
            name: 'Provider A',
            models: [{
              id: 'model-a',
              name: 'Model A',
              reasoning: { efforts: [{ id: 'high', name: 'High' }, { id: 'low', name: 'Low' }] },
            }],
          }],
        },
      }),
    },
  }));

  const provider = selectById(tree, 'plugin-config-auto-review-provider');
  assert.deepEqual(
    provider.findAll((node) => node.type === 'option').map((node) => node.props.value),
    ['', 'prov-a'],
  );
  const model = selectById(tree, 'plugin-config-auto-review-model');
  assert.deepEqual(
    model.findAll((node) => node.type === 'option').map((node) => node.props.value),
    ['', 'model-a'],
  );
  const effort = selectById(tree, 'plugin-config-auto-review-effort');
  assert.ok(effort, 'a model with efforts offers the effort select');
  assert.deepEqual(
    effort.findAll((node) => node.type === 'option').map((node) => node.props.value),
    ['', 'high', 'low'],
  );
  await change(effort, 'high');
  await click(buttonByText(tree, 't:save'));
});

test('keeps the model select locked until a provider is chosen', async () => {
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({ remote: twoProviderCatalog(), value: { provider: '' } }));

  assert.equal(selectById(tree, 'plugin-config-auto-review-provider').props.value, '');
  assert.equal(selectById(tree, 'plugin-config-auto-review-model').props.disabled, true);
});

test('falls back to native text fields when the catalog cannot be read', async () => {
  const plugin = loadPlugin();
  let calls = 0;
  const tree = await mount(plugin, harness({
    value: { provider: 'prov-a' },
    remote: {
      modelCatalog: async () => {
        calls += 1;
        if (calls === 1) throw new Error('host not ready');
        return { ok: true, value: { groups: [{ id: 'prov-a', name: 'A', models: [] }] } };
      },
    },
  }));

  assert.match(textOf(tree.toJSON()), /host not ready/);
  assert.equal(selectById(tree, 'plugin-config-auto-review-provider'), undefined);
  const provider = inputById(tree, 'plugin-config-auto-review-provider');
  assert.equal(provider.props.value, 'prov-a', 'the same field becomes a native text control');

  await change(provider, 'prov-b');
  await click(buttonByText(tree, 't:save'));
  assert.equal(calls, 1, 'staging a text edit does not re-read the catalog');

  await click(buttonByText(tree, 't:reloadCatalog'));
  assert.equal(calls, 2);
  assert.ok(selectById(tree, 'plugin-config-auto-review-provider'), 'the second read switches to selects');
});

test('surfaces a refused catalog read inside the form', async () => {
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({
    remote: { modelCatalog: async () => ({ ok: false, error: { message: 'catalog down' } }) },
  }));

  assert.match(textOf(tree.toJSON()), /catalog down/);
  assert.equal(selectById(tree, 'plugin-config-auto-review-provider'), undefined);
});

test('renders the read-only notice and disables every control', async () => {
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({ writable: false }));

  assert.match(textOf(tree.toJSON()), /t:readOnly/);
  assert.equal(switchByLabel(tree, 't:enabled').props.disabled, true);
  assert.equal(buttonByText(tree, 't:save').props.disabled, true);
});

test('renders the unavailable state for a page with no served form', async () => {
  const plugin = loadPlugin();

  const unavailable = await mount(plugin, harness({ status: 'unavailable' }));
  assert.match(textOf(unavailable.toJSON()), /t:unavailable/);

  const loading = await mount(plugin, harness({ status: 'loading' }));
  assert.match(textOf(loading.toJSON()), /t:unavailable/, 'a namespace that is still loading shows the native unavailable line');

  const noForm = await mount(plugin, harness({ noForm: true }));
  assert.match(textOf(noForm.toJSON()), /t:unavailable/);

});
test('drops staged edits when the page is left', async () => {
  const plugin = loadPlugin();
  const box = harness({ value: { repair: true } });
  const tree = await mount(plugin, box);

  await click(switchByLabel(tree, 't:repair'));
  assert.equal(switchByLabel(tree, 't:repair').props['aria-checked'], false, 'the draft is staged');

  await act(async () => {
    tree.unmount();
  });

  const again = await renderCard(box.registered[0]);
  assert.equal(switchByLabel(again, 't:repair').props['aria-checked'], true, 'leaving the page discards the draft');
  assert.equal(buttonByText(again, 't:save').props.disabled, true);
});

test('shows the save in flight while the Host decides', async () => {
  const form = configForm({ hold: true });
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({ form }));

  await click(switchByLabel(tree, 't:enabled'));
  await act(async () => {
    buttonByText(tree, 't:save').props.onClick();
    await tick();
  });

  const saving = buttonByText(tree, 't:saving');
  assert.ok(saving, 'the control reports the save in flight');
  assert.equal(saving.props.disabled, true);
  assert.equal(textOf(tree.toJSON()).includes('t:save'), false, 'the idle label is gone while saving');

  await act(async () => {
    form.release();
    await tick();
    await tick();
  });

  assert.ok(buttonByText(tree, 't:save'), 'the idle label returns once the write lands');
  assert.equal(buttonByText(tree, 't:save').props.disabled, true, 'a landed save leaves nothing dirty');
});

test('clears the effort when the chosen model does not offer it', async () => {
  const form = configForm({
    value: { provider: 'prov-a', model: 'model-a', reasoningEffort: 'high' },
    user: { provider: 'prov-a', model: 'model-a', reasoningEffort: 'high' },
  });
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({
    form,
    remote: {
      modelCatalog: async () => ({
        ok: true,
        value: {
          groups: [{
            id: 'prov-a',
            name: 'A',
            models: [
              { id: 'model-a', name: 'MA', reasoning: { efforts: [{ id: 'high', name: 'High' }, { id: 'low', name: 'Low' }] } },
              { id: 'model-b', name: 'MB', reasoning: { efforts: [{ id: 'low', name: 'Low' }] } },
            ],
          }],
        },
      }),
    },
  }));

  assert.equal(selectById(tree, 'plugin-config-auto-review-effort').props.value, 'high');
  await change(selectById(tree, 'plugin-config-auto-review-model'), 'model-b');

  assert.equal(selectById(tree, 'plugin-config-auto-review-effort').props.value, '', 'the stale effort is dropped from the draft');

  await click(buttonByText(tree, 't:save'));
  assert.deepEqual(opsOf(form.mutates[0].ops), [
    { op: 'set', path: ['model'], value: 'model-b' },
    { op: 'set', path: ['reasoningEffort'], value: '' },
  ]);
});

test('shows a stored retry count outside the offered range', async () => {
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({ value: { retry: 5 }, user: { retry: 5 } }));

  const retry = selectById(tree, 'plugin-config-auto-review-retry');
  assert.equal(retry.props.value, '5', 'the configured value stays visible');
  const stray = retry.findAll((node) => node.type === 'option').at(-1);
  assert.equal(stray.props.value, '5');
  assert.equal(stray.props.disabled, true, 'the picker cannot offer it as a choice');
});

test('marks and resets an inherited switch override', async () => {
  const form = configForm({
    value: { repair: false },
    base: { repair: true },
    user: { repair: false },
  });
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({ form }));

  assert.match(textOf(tree.toJSON()), /t:overridden/, 'a user-layer switch shows the override tag');
  const resets = findAll(tree, (node) => node.type === 'button' && textOf(node) === 't:reset');
  assert.equal(resets.length, 1, 'only the overridden switch offers a reset');

  await click(resets[0]);
  assert.equal(switchByLabel(tree, 't:repair').props['aria-checked'], true, 'the reset previews the inherited value');

  await click(buttonByText(tree, 't:save'));
  assert.deepEqual(opsOf(form.mutates[0].ops), [{ op: 'unset', path: ['repair'] }]);
});

test('lets a corrected draft land after a refused save', async () => {
  let refuse = true;
  const form = configForm({
    value: { repair: true },
    confirm: () => {
      if (!refuse) return true;
      refuse = false;
      return false;
    },
  });
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({ form }));

  await click(switchByLabel(tree, 't:repair'));
  await click(buttonByText(tree, 't:save'));
  assert.match(textOf(tree.toJSON()), /t:saveFailed/);
  assert.equal(opsOf(form.mutates)[0].at, 4, 'the first attempt fences at the revision the drafts started from');

  await click(buttonByText(tree, 't:save'));
  assert.equal(opsOf(form.mutates)[1].at, undefined, 'the retry fences at the latest revision');
  assert.equal(textOf(tree.toJSON()).includes('t:saveFailed'), false);
  assert.equal(buttonByText(tree, 't:save').props.disabled, true, 'the drafts cleared once the write landed');
});

test('clears the effort when a provider change keeps the model but not the effort', async () => {
  const form = configForm({
    value: { provider: 'prov-a', model: 'model-x', reasoningEffort: 'high' },
    user: { provider: 'prov-a', model: 'model-x', reasoningEffort: 'high' },
  });
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({
    form,
    remote: {
      modelCatalog: async () => ({
        ok: true,
        value: {
          groups: [
            { id: 'prov-a', name: 'A', models: [{ id: 'model-x', name: 'MX', reasoning: { efforts: [{ id: 'high', name: 'High' }] } }] },
            { id: 'prov-b', name: 'B', models: [{ id: 'model-x', name: 'MX', reasoning: { efforts: [{ id: 'low', name: 'Low' }] } }] },
          ],
        },
      }),
    },
  }));

  await change(selectById(tree, 'plugin-config-auto-review-provider'), 'prov-b');

  assert.equal(selectById(tree, 'plugin-config-auto-review-model').props.value, 'model-x', 'the shared model id stays');
  assert.equal(selectById(tree, 'plugin-config-auto-review-effort').props.value, '', 'the effort the new route lacks is dropped');

  await click(buttonByText(tree, 't:save'));
  assert.deepEqual(opsOf(form.mutates[0].ops), [
    { op: 'set', path: ['provider'], value: 'prov-b' },
    { op: 'set', path: ['reasoningEffort'], value: '' },
  ]);
});

test('runs the route check when the provider is reset', async () => {
  const form = configForm({
    value: { provider: 'prov-a', model: 'model-a' },
    base: { provider: 'prov-b' },
    user: { provider: 'prov-a', model: 'model-a' },
  });
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({
    form,
    remote: {
      modelCatalog: async () => ({
        ok: true,
        value: {
          groups: [
            { id: 'prov-a', name: 'A', models: [{ id: 'model-a', name: 'MA' }] },
            { id: 'prov-b', name: 'B', models: [{ id: 'model-b', name: 'MB' }] },
          ],
        },
      }),
    },
  }));

  const providerRow = findAll(tree, (node) => node.type === 'div' && node.props.className === 'ar-field'
    && node.findAll((child) => child.type === 'label' && textOf(child) === 't:provider').length > 0)[0];
  assert.ok(providerRow, 'the provider row renders');
  await click(providerRow.findAll((node) => node.type === 'button' && textOf(node) === 't:reset')[0]);

  assert.equal(selectById(tree, 'plugin-config-auto-review-provider').props.value, 'prov-b', 'the reset previews the inherited provider');
  assert.equal(selectById(tree, 'plugin-config-auto-review-model').props.value, '', 'a model the inherited provider cannot serve is dropped');

  await click(buttonByText(tree, 't:save'));
  assert.deepEqual(opsOf(form.mutates[0].ops), [
    { op: 'unset', path: ['provider'] },
    { op: 'set', path: ['model'], value: '' },
  ]);
});

test('re-checks the route before a save can write an incompatible pair', async () => {
  const form = configForm({
    value: { provider: 'prov-a', model: 'model-x' },
    user: { provider: 'prov-a', model: 'model-x' },
  });
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({
    form,
    remote: {
      modelCatalog: async () => ({
        ok: true,
        value: {
          groups: [
            { id: 'prov-a', name: 'A', models: [{ id: 'model-x', name: 'MX' }, { id: 'model-y', name: 'MY' }] },
            { id: 'prov-b', name: 'B', models: [{ id: 'model-x', name: 'MX' }] },
          ],
        },
      }),
    },
  }));

  // The shared model id survives the provider change on its own.
  await change(selectById(tree, 'plugin-config-auto-review-provider'), 'prov-b');
  assert.equal(selectById(tree, 'plugin-config-auto-review-model').props.value, 'model-x');

  // Another client moves the model to one only the old provider serves.
  await act(async () => {
    form.update('model', 'model-y');
    await tick();
  });

  await click(buttonByText(tree, 't:save'));
  assert.deepEqual(opsOf(form.mutates[0].ops), [
    { op: 'set', path: ['provider'], value: 'prov-b' },
    { op: 'set', path: ['model'], value: '' },
  ], 'the save drops the model the staged provider cannot serve');
});

test('leaves an unrelated save out of the route check', async () => {
  const form = configForm({
    value: { provider: 'prov-b', model: 'model-y' },
    user: { provider: 'prov-b', model: 'model-y' },
  });
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({
    form,
    remote: {
      modelCatalog: async () => ({
        ok: true,
        value: {
          groups: [
            { id: 'prov-a', name: 'A', models: [{ id: 'model-y', name: 'MY' }] },
            { id: 'prov-b', name: 'B', models: [{ id: 'model-x', name: 'MX' }] },
          ],
        },
      }),
    },
  }));

  // The stored pair is already incompatible; the reader only toggles repair.
  await click(switchByLabel(tree, 't:repair'));
  await click(buttonByText(tree, 't:save'));

  assert.deepEqual(opsOf(form.mutates[0].ops), [{ op: 'set', path: ['repair'], value: false }]);
});

test('matches an untrimmed model draft to the catalog it saves as', async () => {
  let calls = 0;
  const box = harness({
    value: { provider: 'prov-a' },
    remote: {
      modelCatalog: async () => {
        calls += 1;
        if (calls === 1) throw new Error('host not ready');
        return {
          ok: true,
          value: { groups: [{ id: 'prov-a', name: 'A', models: [{ id: 'model-b', name: 'MB' }] }] },
        };
      },
    },
  });
  const plugin = loadPlugin();
  const tree = await mount(plugin, box);

  // Typed while the catalog was unavailable, so the draft keeps its spaces.
  await change(inputById(tree, 'plugin-config-auto-review-model'), ' model-b ');

  await click(buttonByText(tree, 't:reloadCatalog'));
  assert.equal(
    selectById(tree, 'plugin-config-auto-review-model').props.value,
    'model-b',
    'the reloaded picker shows the trimmed id the save will write',
  );

  await click(buttonByText(tree, 't:save'));
  assert.deepEqual(opsOf(box.mutates), [
    { ops: [{ op: 'set', path: ['model'], value: 'model-b' }], at: 4 },
  ], 'the served model survives the compatibility check');
});
