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
 * store so an auto-save is observable the way a Host acceptance is.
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
  const { models, noForm = false, form, version } = options;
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
      // The only Remote the plugin asks for: the model catalog.
      if (name === 'remote:models') return models;
      if (name === 'modules' && version !== undefined) {
        return { manifest: { release: { version } } };
      }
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
    catalog: async () => ({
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

/** Leave one control, which is what writes a text draft. */
async function blur(node) {
  await act(async () => {
    node.props.onBlur();
    await tick();
  });
}

/** Press Enter in one control, with or without an active IME composition. */
async function enter(node, isComposing) {
  await act(async () => {
    node.props.onKeyDown({ key: 'Enter', nativeEvent: { isComposing } });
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
  assert.deepEqual([...plugin.inject], ['slots', 'locale', 'configForms']);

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
  assert.equal(buttonByText(tree, 't:save'), undefined, 'the card offers no manual save');
});

test('hides the 0.4.0-only controls on DSH 0.4.1+ and keeps the reason switch', async () => {
  const plugin = loadPlugin();
  const box = harness({
    version: '0.4.1-alpha.1',
    value: { provider: 'prov-a', model: 'model-a', repair: false, askReason: false },
  });
  const tree = await mount(plugin, box);

  assert.match(textOf(tree.toJSON()), /t:nativeRoutingNotice/);
  assert.equal(selectById(tree, 'plugin-config-auto-review-provider'), undefined);
  assert.equal(inputById(tree, 'plugin-config-auto-review-provider'), undefined);
  assert.equal(selectById(tree, 'plugin-config-auto-review-model'), undefined);
  assert.equal(inputById(tree, 'plugin-config-auto-review-model'), undefined);
  assert.equal(selectById(tree, 'plugin-config-auto-review-effort'), undefined);
  assert.equal(selectById(tree, 'plugin-config-auto-review-retry'), undefined);
  assert.equal(selectById(tree, 'plugin-config-auto-review-fallback'), undefined);
  assert.equal(switchByLabel(tree, 't:repair'), undefined);
  assert.equal(switchByLabel(tree, 't:hint'), undefined);
  assert.equal(switchByLabel(tree, 't:enabled').props.disabled, false);
  assert.equal(switchByLabel(tree, 't:enabled').props['aria-checked'], true);
  assert.equal(switchByLabel(tree, 't:askReason').props['aria-checked'], false);
});

test('keeps the legacy controls when DSH reports 0.4.0', async () => {
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({ version: '0.4.0-rc.1' }));

  assert.equal(textOf(tree.toJSON()).includes('t:nativeRoutingNotice'), false);
  assert.ok(inputById(tree, 'plugin-config-auto-review-provider'));
  assert.ok(switchByLabel(tree, 't:repair'));
  assert.ok(switchByLabel(tree, 't:askReason'));
});

test('writes a switch edit as soon as it settles', async () => {
  const box = harness({ value: { repair: true } });
  const plugin = loadPlugin();
  const tree = await mount(plugin, box);
  const { scope, mutates: written } = box;

  await click(switchByLabel(tree, 't:repair'));

  assert.deepEqual(opsOf(written), [{ ops: [{ op: 'set', path: ['repair'], value: false }], at: 4 }]);
  assert.equal(switchByLabel(tree, 't:repair').props['aria-checked'], false);
  assert.equal(scope.getSnapshot().revision, 5);
  assert.equal(textOf(tree.toJSON()).includes('t:autoSave'), true, 'the footer says changes are automatic');
});

test('writes an edit made while another is crossing the wire', async () => {
  const form = configForm({ hold: true });
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({ form }));

  await click(switchByLabel(tree, 't:repair'));
  assert.equal(form.mutates.length, 1, 'the first write is in flight');
  assert.match(textOf(tree.toJSON()), /t:saving/);

  await click(switchByLabel(tree, 't:enabled'));
  assert.equal(form.mutates.length, 1, 'the second edit waits for the first write');

  await act(async () => {
    form.release();
    await tick();
    await tick();
    await tick();
  });

  assert.equal(form.mutates.length, 2, 'the queued edit is written after the first lands');
  assert.deepEqual(opsOf(form.mutates[1].ops), [{ op: 'set', path: ['enabled'], value: false }]);
  assert.equal(form.mutates[1].at, 5, 'the queued edit fences at the revision it read');
  assert.equal(switchByLabel(tree, 't:enabled').props['aria-checked'], false);
});

test('surfaces a transport failure and keeps the draft', async () => {
  const plugin = loadPlugin();
  const box = harness({ throws: true });
  const tree = await mount(plugin, box);

  await click(switchByLabel(tree, 't:enabled'));

  assert.match(textOf(tree.toJSON()), /t:saveFailed/);
  assert.equal(box.mutates.length, 1);
  assert.equal(switchByLabel(tree, 't:enabled').props['aria-checked'], false, 'the draft survives the failure');
  assert.ok(buttonByText(tree, 't:retrySave'), 'a failed write offers a retry');
});

test('keeps a refused write staged and retries it', async () => {
  let attempts = 0;
  const form = configForm({
    value: { repair: true },
    confirm: () => {
      attempts += 1;
      return attempts > 1;
    },
  });
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({ form }));

  await click(switchByLabel(tree, 't:repair'));
  assert.match(textOf(tree.toJSON()), /t:saveFailed/);
  assert.equal(switchByLabel(tree, 't:repair').props['aria-checked'], false, 'the draft survives a refusal');
  assert.equal(opsOf(form.mutates)[0].at, 4, 'the first attempt fences at the revision it read');

  await click(buttonByText(tree, 't:retrySave'));

  assert.equal(opsOf(form.mutates)[1].at, 4, 'the retry re-reads the current revision');
  assert.equal(textOf(tree.toJSON()).includes('t:saveFailed'), false);
  assert.equal(switchByLabel(tree, 't:repair').props['aria-checked'], false);
  assert.equal(buttonByText(tree, 't:retrySave'), undefined, 'a landed retry removes the retry');
});

test('writes a reset as a clear as soon as it settles', async () => {
  const form = configForm({ value: { retry: 2 }, base: { retry: 1 }, user: { retry: 2 } });
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({ form }));

  assert.match(textOf(tree.toJSON()), /t:overridden/);
  const reset = buttonByText(tree, 't:reset');
  assert.ok(reset, 'an overridden field offers the native reset');
  await click(reset);

  assert.deepEqual(opsOf(form.mutates), [{ ops: [{ op: 'unset', path: ['retry'] }], at: 4 }]);
  assert.equal(selectById(tree, 'plugin-config-auto-review-retry').props.value, '1', 'the control shows the value it re-inherited');
  assert.equal(textOf(tree.toJSON()).includes('t:overridden'), false, 'the reset control goes with the override');
});

test('clears the model when the chosen provider does not serve it', async () => {
  const form = configForm({
    value: { provider: 'prov-a', model: 'model-a' },
    user: { provider: 'prov-a', model: 'model-a' },
  });
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({ form, models: twoProviderCatalog() }));

  await change(selectById(tree, 'plugin-config-auto-review-provider'), 'prov-b');

  assert.equal(selectById(tree, 'plugin-config-auto-review-model').props.value, '', 'the stale model is cleared');
  assert.deepEqual(opsOf(form.mutates[0].ops), [
    { op: 'set', path: ['provider'], value: 'prov-b' },
    { op: 'set', path: ['model'], value: '' },
  ], 'the route change lands as one mutation');
});

test('offers the Host catalog as provider, model, and effort selects', async () => {
  const plugin = loadPlugin();
  const form = configForm({
    value: { provider: 'prov-a', model: 'model-a' },
    user: { provider: 'prov-a', model: 'model-a' },
  });
  const tree = await mount(plugin, harness({
    form,
    models: {
      catalog: async () => ({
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
  assert.deepEqual(opsOf(form.mutates[0].ops), [{ op: 'set', path: ['reasoningEffort'], value: 'high' }]);
});

test('reads the catalog from the models Remote', async () => {
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({
    models: {
      catalog: async () => ({
        ok: true,
        value: {
          groups: [{
            id: 'prov-a',
            name: 'Provider A',
            models: [{ id: 'model-a', name: 'Model A' }],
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
  assert.equal(inputById(tree, 'plugin-config-auto-review-provider'), undefined, 'the text fallback is gone');
});

test('falls back to text fields when the models Remote is unavailable', async () => {
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({ value: { provider: 'prov-a' } }));

  assert.match(textOf(tree.toJSON()), /noCatalog|没有|拿不到/u);
  assert.equal(inputById(tree, 'plugin-config-auto-review-provider').props.value, 'prov-a');
});

test('keeps the model select locked until a provider is chosen', async () => {
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({ models: twoProviderCatalog(), value: { provider: '' } }));

  assert.equal(selectById(tree, 'plugin-config-auto-review-provider').props.value, '');
  assert.equal(selectById(tree, 'plugin-config-auto-review-model').props.disabled, true);
});

test('stages a typed value until the field is left, then writes it', async () => {
  const plugin = loadPlugin();
  const box = harness({
    value: { provider: 'prov-a' },
    models: {
      catalog: async () => {
        throw new Error('host not ready');
      },
    },
  });
  const tree = await mount(plugin, box);

  assert.match(textOf(tree.toJSON()), /host not ready/);
  assert.equal(selectById(tree, 'plugin-config-auto-review-provider'), undefined);
  const provider = inputById(tree, 'plugin-config-auto-review-provider');
  assert.equal(provider.props.value, 'prov-a', 'the same field becomes a native text control');

  await change(provider, 'prov-b');
  assert.equal(box.mutates.length, 0, 'typing does not write every keystroke');

  await blur(inputById(tree, 'plugin-config-auto-review-provider'));
  assert.deepEqual(opsOf(box.mutates), [
    { ops: [{ op: 'set', path: ['provider'], value: 'prov-b' }], at: 4 },
  ], 'leaving the field writes the draft');
});

test('ignores the Enter that confirms an IME candidate', async () => {
  const plugin = loadPlugin();
  const box = harness({
    value: { provider: 'prov-a' },
    models: { catalog: async () => { throw new Error('host not ready'); } },
  });
  const tree = await mount(plugin, box);

  await change(inputById(tree, 'plugin-config-auto-review-provider'), 'prov-b');
  await enter(inputById(tree, 'plugin-config-auto-review-provider'), true);
  assert.equal(box.mutates.length, 0, 'an Enter that confirms a candidate leaves the draft staged');

  await enter(inputById(tree, 'plugin-config-auto-review-provider'), false);
  assert.deepEqual(opsOf(box.mutates), [
    { ops: [{ op: 'set', path: ['provider'], value: 'prov-b' }], at: 4 },
  ], 'a plain Enter writes the draft');
});

test('surfaces a refused catalog read inside the form', async () => {
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({
    models: { catalog: async () => ({ ok: false, error: { message: 'catalog down' } }) },
  }));

  assert.match(textOf(tree.toJSON()), /catalog down/);
  assert.equal(selectById(tree, 'plugin-config-auto-review-provider'), undefined);
});

test('renders the read-only notice, disables every control, and offers no save', async () => {
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({ writable: false }));

  assert.match(textOf(tree.toJSON()), /t:readOnly/);
  assert.equal(switchByLabel(tree, 't:enabled').props.disabled, true);
  assert.equal(buttonByText(tree, 't:save'), undefined);
  assert.equal(textOf(tree.toJSON()).includes('t:autoSave'), false, 'the footer is hidden when nothing can be written');
});

test('renders the unavailable state for a page with no served form', async () => {
  const plugin = loadPlugin();

  const unavailable = await mount(plugin, harness({ status: 'unavailable' }));
  assert.match(textOf(unavailable.toJSON()), /t:unavailable/);

  const loading = await mount(plugin, harness({ status: 'loading' }));
  assert.match(textOf(loading.toJSON()), /t:unavailable/, 'a namespace that is still loading shows the unavailable line');

  const noForm = await mount(plugin, harness({ noForm: true }));
  assert.match(textOf(noForm.toJSON()), /t:unavailable/);
});

test('keeps an auto-saved value after the page is left', async () => {
  const plugin = loadPlugin();
  const box = harness({ value: { repair: true } });
  const tree = await mount(plugin, box);

  await click(switchByLabel(tree, 't:repair'));

  await act(async () => {
    tree.unmount();
  });

  const again = await renderCard(box.registered[0]);
  assert.equal(switchByLabel(again, 't:repair').props['aria-checked'], false, 'the value was written before the page left');
});

test('flushes a typed draft when the page is left', async () => {
  const plugin = loadPlugin();
  const box = harness({ models: { catalog: async () => { throw new Error('host not ready'); } } });
  const tree = await mount(plugin, box);

  await change(inputById(tree, 'plugin-config-auto-review-provider'), 'prov-b');
  assert.equal(box.mutates.length, 0);

  await act(async () => {
    tree.unmount();
    await tick();
    await tick();
  });

  assert.deepEqual(opsOf(box.mutates), [
    { ops: [{ op: 'set', path: ['provider'], value: 'prov-b' }], at: 4 },
  ], 'leaving the page writes the pending text');
});

test('keeps the route check for a queued write after the page is left', async () => {
  const form = configForm({
    hold: true,
    value: { provider: 'prov-a', model: 'model-y' },
    user: { provider: 'prov-a', model: 'model-y' },
  });
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({
    form,
    models: {
      catalog: async () => ({
        ok: true,
        value: {
          groups: [
            { id: 'prov-a', name: 'A', models: [{ id: 'model-y', name: 'MY' }, { id: 'model-z', name: 'MZ' }] },
            { id: 'prov-b', name: 'B', models: [{ id: 'model-y', name: 'MY' }] },
          ],
        },
      }),
    },
  }));

  // A write that does not touch the route is in flight.
  await click(switchByLabel(tree, 't:repair'));
  assert.equal(form.mutates.length, 1);

  // Choosing provider B keeps model Y because B serves it; the edit queues.
  await change(selectById(tree, 'plugin-config-auto-review-provider'), 'prov-b');
  assert.equal(form.mutates.length, 1, 'the route edit waits for the in-flight write');

  // Another client moves the model to one only provider A serves.
  await act(async () => {
    form.update('model', 'model-z');
    await tick();
  });

  // Leave the page while the first write is still crossing the wire.
  await act(async () => {
    tree.unmount();
    await tick();
  });

  await act(async () => {
    form.release();
    await tick();
    await tick();
    await tick();
  });

  assert.equal(form.mutates.length, 2);
  assert.deepEqual(opsOf(form.mutates[1].ops), [
    { op: 'set', path: ['provider'], value: 'prov-b' },
    { op: 'set', path: ['model'], value: '' },
  ], 'the queued round still clears a model the new provider cannot serve');
  assert.equal(form.mutates[1].at, 6, 'the queued round fences at the revision it read');
});

test('reports the write in flight and settles back to the hint', async () => {
  const form = configForm({ hold: true });
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({ form }));

  await click(switchByLabel(tree, 't:enabled'));
  assert.match(textOf(tree.toJSON()), /t:saving/);
  assert.equal(textOf(tree.toJSON()).includes('t:autoSave'), false, 'the idle hint is gone while saving');

  await act(async () => {
    form.release();
    await tick();
    await tick();
  });

  assert.match(textOf(tree.toJSON()), /t:autoSave/);
  assert.equal(textOf(tree.toJSON()).includes('t:saving'), false);
});

test('clears the effort when the chosen model does not offer it', async () => {
  const form = configForm({
    value: { provider: 'prov-a', model: 'model-a', reasoningEffort: 'high' },
    user: { provider: 'prov-a', model: 'model-a', reasoningEffort: 'high' },
  });
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({
    form,
    models: {
      catalog: async () => ({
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

  assert.equal(selectById(tree, 'plugin-config-auto-review-effort').props.value, '', 'the stale effort is dropped');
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
  assert.equal(switchByLabel(tree, 't:repair').props['aria-checked'], true, 'the reset shows the inherited value');
  assert.deepEqual(opsOf(form.mutates[0].ops), [{ op: 'unset', path: ['repair'] }]);
});

test('clears the effort when a provider change keeps the model but not the effort', async () => {
  const form = configForm({
    value: { provider: 'prov-a', model: 'model-x', reasoningEffort: 'high' },
    user: { provider: 'prov-a', model: 'model-x', reasoningEffort: 'high' },
  });
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({
    form,
    models: {
      catalog: async () => ({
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
    models: {
      catalog: async () => ({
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

  assert.equal(selectById(tree, 'plugin-config-auto-review-provider').props.value, 'prov-b', 'the reset shows the inherited provider');
  assert.equal(selectById(tree, 'plugin-config-auto-review-model').props.value, '', 'a model the inherited provider cannot serve is dropped');
  assert.deepEqual(opsOf(form.mutates[0].ops), [
    { op: 'unset', path: ['provider'] },
    { op: 'set', path: ['model'], value: '' },
  ]);
});

test('leaves an unrelated write out of the route check', async () => {
  const form = configForm({
    value: { provider: 'prov-b', model: 'model-y' },
    user: { provider: 'prov-b', model: 'model-y' },
  });
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({
    form,
    models: {
      catalog: async () => ({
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

  assert.deepEqual(opsOf(form.mutates[0].ops), [{ op: 'set', path: ['repair'], value: false }]);
});

test('matches an untrimmed model draft to the catalog it writes as', async () => {
  let calls = 0;
  const box = harness({
    value: { provider: 'prov-a' },
    models: {
      catalog: async () => {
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
  assert.equal(box.mutates.length, 0, 'typing stays staged');
  await blur(inputById(tree, 'plugin-config-auto-review-model'));

  await click(buttonByText(tree, 't:reloadCatalog'));
  assert.equal(
    selectById(tree, 'plugin-config-auto-review-model').props.value,
    'model-b',
    'the reloaded picker shows the trimmed id the write stored',
  );

  assert.deepEqual(opsOf(box.mutates), [
    { ops: [{ op: 'set', path: ['model'], value: 'model-b' }], at: 4 },
  ], 'the served model survives the compatibility check');
});

/**
 * The card's stylesheet as it reaches the document.
 *
 * The rules that decide how a control looks are the ones a browser applies, so
 * the assertions below read the rendered <style> element rather than the
 * exported constant: what ships is what the tests check.
 */
function stylesheetOf(tree) {
  const nodes = findAll(tree, (node) => node.type === 'style');
  assert.equal(nodes.length, 1, 'the card renders its stylesheet once');
  return String(nodes[0].props.children);
}

/** Every declaration block whose selector list matches one of these fragments. */
function rulesFor(css, selector) {
  const rules = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = pattern.exec(css)) !== null) {
    const selectors = match[1].replace(/\/\*[\s\S]*?\*\//g, '').trim();
    if (selectors.split(',').some((one) => one.includes(selector))) rules.push(match[2]);
  }
  return rules;
}

test('keeps the select fill opaque so the open list stays readable', async () => {
  const box = harness(twoProviderCatalog());
  const plugin = loadPlugin();
  const tree = await mount(plugin, box);
  const css = stylesheetOf(tree);

  // Chromium copies the menu list's computed background-color into the popup
  // document, so a translucent fill there blends with the popup's white body
  // and leaves the light option text unreadable on Windows and Linux. macOS
  // opens a native menu instead, which is why only those platforms broke.
  const fills = rulesFor(css, '.ar-select').filter((body) => /background(-color)?\s*:/.test(body));
  assert.ok(fills.length > 0, 'the picker declares a fill');
  for (const body of fills) {
    const value = body.match(/background(?:-color)?\s*:\s*([^;]+)/)[1].trim();
    assert.ok(
      !/rgba\(|color-mix\(|\btransparent\b/.test(value),
      `a select fill must stay opaque, found: ${value}`,
    );
  }

  // The state that actually caused the bug: opening a menu list means pointing
  // at it, so the hover fill is what the popup copied.
  for (const body of rulesFor(css, '.ar-select:hover')) {
    const value = body.match(/background(?:-color)?\s*:\s*([^;]+)/)?.[1];
    assert.equal(
      value,
      undefined,
      `the picker must not change its fill on hover, found: ${value}`,
    );
  }
});
