import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import React from 'react';
import jsxRuntime from 'react/jsx-runtime';
import renderer from 'react-test-renderer';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { act, create } = renderer;

/** The shipped client artifact the web shell loads. */
const source = readFileSync(new URL('../dist/client.cjs', import.meta.url), 'utf8');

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
    if (name === 'react') return React;
    if (name === 'react/jsx-runtime') return jsxRuntime;
    throw new Error(`unexpected require: ${name}`);
  });
}

/** One form snapshot shaped like `ConfigFormController.getSnapshot()`. */
function snapshot(value = {}, { writable = true, status = 'ready' } = {}) {
  return { status, value, writable };
}

/**
 * Build the Client context and record what the plugin does with it.
 * @param options - snapshot overrides, catalog Remote, and write acceptance.
 */
function harness(options = {}) {
  const { value = {}, writable = true, status = 'ready', remote, accept, noForm = false } = options;
  const records = [];
  const sets = [];
  const registered = [];
  const cleanups = [];
  let localeDicts;
  let localeDisposed = false;
  let formDisposed = false;
  const store = snapshot(value, { writable, status });

  const form = {
    getSnapshot: () => store,
    subscribe: () => () => {},
    set: async (field, next) => {
      sets.push([field, next]);
      return accept === undefined ? true : accept(field, next);
    },
    // The provider owns this form. The card must never call this.
    dispose: async () => {
      formDisposed = true;
    },
  };

  const ctx = {
    get(name) {
      if (name === 'configForms' && !noForm) {
        return {
          get: (id) => {
            records.push(['form', id]);
            return form;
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
      bind: () => (key) => key,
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
    records,
    sets,
    registered,
    dicts: () => localeDicts,
    localeDisposed: () => localeDisposed,
    formDisposed: () => formDisposed,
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

/** Mount the registered card with an identity-plus translator. */
async function mount(plugin, box) {
  plugin.apply(box.ctx);
  return renderCard(box.registered[0]);
}

/** Render one already-registered card. */
async function renderCard(Card) {
  assert.equal(typeof Card, 'function');
  let tree;
  await act(async () => {
    tree = create(React.createElement(Card, { t: (key) => `t:${key}` }));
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

/** The one `<select>` labelled with a translator key, if any. */
function selectByLabel(tree, label) {
  return findAll(tree, (node) => node.type === 'select' && node.props['aria-label'] === label)[0];
}

/** Every rendered `<input>` of one type, in tree order. */
function inputsOfType(tree, type) {
  return findAll(tree, (node) => node.type === 'input' && node.props.type === type);
}

/** The one checkbox whose wrapping label reads as this translator key. */
function checkboxByLabel(tree, label) {
  const row = findAll(tree, (node) => node.type === 'label' && textOf(node) === label)[0];
  return row === undefined ? undefined : row.findAll((node) => node.type === 'input')[0];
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

test('owns the locale dictionary registration', () => {
  const plugin = loadPlugin();
  const box = harness();
  plugin.apply(box.ctx);

  box.dispose();

  assert.equal(box.localeDisposed(), true, 'the dictionary must be released with the plugin');
});

test('leaves the shared configuration form owned by its provider', async () => {
  const plugin = loadPlugin();
  const box = harness();
  await mount(plugin, box);

  box.dispose();

  assert.equal(box.formDisposed(), false, 'disposing the cached form would break the next mount');
});

test('renders values from the configuration snapshot', async () => {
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

  assert.match(textOf(tree.toJSON()), /t:intro/);
  const [provider, model] = inputsOfType(tree, 'text');
  assert.equal(provider.props.value, 'main-provider');
  assert.equal(model.props.value, 'main-model');
  assert.equal(checkboxByLabel(tree, 't:enabled').props.checked, false, 'the plugin is switched off');
  assert.equal(checkboxByLabel(tree, 't:repair').props.checked, false, 'repair is off');
  assert.equal(checkboxByLabel(tree, 't:hint').props.checked, true, 'hint is on');
  assert.equal(checkboxByLabel(tree, 't:askReason').props.checked, true, 'the reason question defaults on');
  assert.equal(selectByLabel(tree, 't:retry').props.value, '2');
  assert.equal(selectByLabel(tree, 't:fallback').props.value, 'fail');
});

test('commits the rejection-reason switch', async () => {
  const plugin = loadPlugin();
  const box = harness({ value: { askReason: false } });
  const tree = await mount(plugin, box);

  const toggle = checkboxByLabel(tree, 't:askReason');
  assert.equal(toggle.props.checked, false);
  await act(async () => {
    toggle.props.onChange({ target: { checked: true } });
  });

  assert.deepEqual(box.sets, [['askReason', true]]);
});

test('loads the model catalog and offers provider and model selects', async () => {
  const plugin = loadPlugin();
  const box = harness({
    remote: {
      modelCatalog: async () => ({
        ok: true,
        value: {
          groups: [
            {
              id: 'prov-a',
              name: 'Provider A',
              models: [{ id: 'model-a', name: 'Model A', reasoning: { efforts: [{ id: 'high', name: 'High' }] } }],
            },
          ],
        },
      }),
    },
  });
  const tree = await mount(plugin, box);

  const provider = selectByLabel(tree, 't:provider');
  assert.ok(provider, 'the provider becomes a select when the catalog is available');
  assert.deepEqual(
    provider.findAll((node) => node.type === 'option').map((node) => node.props.value),
    ['', 'prov-a'],
  );
  const model = selectByLabel(tree, 't:model');
  assert.deepEqual(
    model.findAll((node) => node.type === 'option').map((node) => node.props.value),
    [''],
    'no model is offered until a provider is chosen',
  );
});

test('saves a field through the form and surfaces a refusal', async () => {
  const plugin = loadPlugin();
  const box = harness({ accept: () => false });
  const tree = await mount(plugin, box);

  await act(async () => {
    checkboxByLabel(tree, 't:repair').props.onChange({ target: { checked: false } });
  });

  assert.deepEqual(box.sets, [['repair', false]]);
  assert.match(textOf(tree.toJSON()), /t:saveFailed/);
});

test('keeps the model when the provider write is refused', async () => {
  const plugin = loadPlugin();
  const box = harness({
    value: { provider: 'prov-a', model: 'model-a' },
    accept: (field) => field !== 'provider',
    remote: twoProviderCatalog(),
  });
  const tree = await mount(plugin, box);

  await act(async () => {
    selectByLabel(tree, 't:provider').props.onChange({ target: { value: 'prov-b' } });
  });

  assert.deepEqual(box.sets, [['provider', 'prov-b']], 'the refused write must not clear the model');
});

test('clears the model when the new provider does not serve it', async () => {
  const plugin = loadPlugin();
  const box = harness({
    value: { provider: 'prov-a', model: 'model-a' },
    remote: twoProviderCatalog(),
  });
  const tree = await mount(plugin, box);

  await act(async () => {
    selectByLabel(tree, 't:provider').props.onChange({ target: { value: 'prov-b' } });
  });

  assert.deepEqual(box.sets, [
    ['provider', 'prov-b'],
    ['model', ''],
  ]);
});

test('reloads the catalog after a failed read', async () => {
  const plugin = loadPlugin();
  let calls = 0;
  const box = harness({
    remote: {
      modelCatalog: async () => {
        calls += 1;
        if (calls === 1) throw new Error('host not ready');
        return { ok: true, value: { groups: [{ id: 'prov-a', name: 'A', models: [] }] } };
      },
    },
  });
  const tree = await mount(plugin, box);

  assert.match(textOf(tree.toJSON()), /host not ready/);
  assert.equal(selectByLabel(tree, 't:provider'), undefined, 'no catalog means free-text fields');

  const reload = findAll(tree, (node) => node.type === 'button' && node.props.children === 't:reloadCatalog')[0];
  assert.ok(reload, 'the failure offers a reload action');
  await act(async () => {
    reload.props.onClick();
  });

  assert.equal(calls, 2);
  assert.ok(selectByLabel(tree, 't:provider'), 'the second read switches to selects');
});

test('renders the loading and unavailable states', async () => {
  const plugin = loadPlugin();

  const loading = await mount(plugin, harness({ status: 'loading' }));
  assert.match(textOf(loading.toJSON()), /t:loading/);

  const unavailable = await mount(plugin, harness({ status: 'unavailable' }));
  assert.match(textOf(unavailable.toJSON()), /t:unavailable/);

  const noForm = await mount(plugin, harness({ noForm: true }));
  assert.match(textOf(noForm.toJSON()), /t:unavailable/);
});

test('renders the read-only hint and disables the controls', async () => {
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({ writable: false }));

  assert.match(textOf(tree.toJSON()), /t:writableHint/);
  assert.equal(checkboxByLabel(tree, 't:enabled').props.disabled, true);
});

test('commits a free-text field on Enter', async () => {
  const plugin = loadPlugin();
  const box = harness({ value: { provider: 'prov-a' } });
  const tree = await mount(plugin, box);

  const provider = inputsOfType(tree, 'text')[0];
  await act(async () => {
    provider.props.onChange({ target: { value: 'prov-b' } });
  });
  await act(async () => {
    provider.props.onKeyDown({ key: 'Enter', preventDefault() {} });
  });

  assert.deepEqual(box.sets, [['provider', 'prov-b']]);
});

test('renders the reasoning efforts of the selected model', async () => {
  const plugin = loadPlugin();
  const box = harness({
    value: { provider: 'prov-a', model: 'model-a' },
    remote: {
      modelCatalog: async () => ({
        ok: true,
        value: {
          groups: [{
            id: 'prov-a',
            name: 'A',
            models: [{
              id: 'model-a',
              name: 'MA',
              reasoning: { efforts: [{ id: 'high', name: 'High' }, { id: 'low', name: 'Low' }] },
            }],
          }],
        },
      }),
    },
  });
  const tree = await mount(plugin, box);

  const effort = selectByLabel(tree, 't:effort');
  assert.ok(effort, 'a selected model with efforts offers the select');
  assert.deepEqual(
    effort.findAll((node) => node.type === 'option').map((node) => node.props.value),
    ['', 'high', 'low'],
  );
  await act(async () => {
    effort.props.onChange({ target: { value: 'high' } });
  });
  assert.deepEqual(box.sets, [['reasoningEffort', 'high']]);
});

test('surfaces a refused catalog read', async () => {
  const plugin = loadPlugin();
  const tree = await mount(plugin, harness({
    remote: { modelCatalog: async () => ({ ok: false, error: { message: 'catalog down' } }) },
  }));

  assert.match(textOf(tree.toJSON()), /catalog down/);
  assert.equal(selectByLabel(tree, 't:provider'), undefined, 'a refused catalog keeps the free-text fields');
});

test('surfaces a form write error', async () => {
  const plugin = loadPlugin();
  const box = harness({ accept: () => { throw new Error('boom'); } });
  const tree = await mount(plugin, box);

  await act(async () => {
    checkboxByLabel(tree, 't:repair').props.onChange({ target: { checked: false } });
  });

  assert.match(textOf(tree.toJSON()), /boom/);
});

/** The record rows of one kind. */
function recordsOf(box, kind) {
  return box.records.filter((entry) => entry[0] === kind);
}
