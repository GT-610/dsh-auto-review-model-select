import assert from 'node:assert/strict';
import test from 'node:test';

import { apply, Config } from '../src/index.ts';
import { drain } from './helpers.mjs';

/** Build the chunk list one reviewer attempt streams. */
function attempt(reply, reason = { kind: 'stop' }) {
  return [
    { type: 'text-delta', index: 0, text: reply },
    { type: 'finish', reason },
  ];
}

/**
 * Build a context whose `llm.stream` re-enters the registered waterfall
 * listener, exactly like the LlmRuntime does.
 */
function harness(adapter, setup = {}) {
  let listener;
  const ctx = {
    on(event, fn) {
      assert.equal(event, 'llm/stream');
      listener = fn;
      return () => {
        listener = undefined;
      };
    },
    effect(fn) {
      const cleanup = fn();
      return typeof cleanup === 'function' ? cleanup : () => {};
    },
    /** These tests read the review path only; no question seam is composed. */
    inject() {
      return {};
    },
    get(name) {
      if (name === 'profileContext' && setup.version !== undefined) {
        return { runtimeVersion: setup.version };
      }
      return undefined;
    },
    llm: {
      stream(options) {
        return listener === undefined ? adapter(options) : listener(options, () => adapter(options));
      },
    },
  };
  return {
    ctx,
    dispatch: (options) => ctx.llm.stream(options),
  };
}

/** One review request shaped like the Auto review gate's. */
function reviewRequest() {
  return {
    provider: 'main-provider',
    model: 'main-model',
    purpose: 'auto-review',
    temperature: 0,
    sessionId: 'session-1',
    system: 'REVIEW_POLICY',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'ENVIRONMENT' }] }],
  };
}

/** One 0.4.1+ review request, whose answer is the `verdict` tool call. */
function verdictReviewRequest() {
  return {
    ...reviewRequest(),
    tools: [{
      name: 'verdict',
      description: 'Record verdicts for the pending calls.',
      parameters: { type: 'object', properties: { verdicts: { type: 'array' } }, required: ['verdicts'] },
    }],
  };
}

test('leaves non-review requests untouched', async () => {
  const seen = [];
  const { ctx, dispatch } = harness((options) => {
    seen.push(options);
    return (async function* raw() {
      yield { type: 'text-delta', index: 0, text: 'hello' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    })();
  });
  apply(ctx, {});
  const request = { ...reviewRequest(), purpose: 'chat' };
  const output = await drain(dispatch(request));
  assert.equal(seen.length, 1);
  assert.equal(seen[0].purpose, 'chat');
  assert.equal(output[0].text, 'hello');
});

test('normalizes a review reply without touching the route', async () => {
  const seen = [];
  const { ctx, dispatch } = harness((options) => {
    seen.push(options);
    return (async function* raw() {
      for (const chunk of attempt('Here: ```json\n{"risk":"low","decision":"allow"}\n```')) yield chunk;
    })();
  });
  apply(ctx, {});
  const output = await drain(dispatch(reviewRequest()));
  assert.equal(seen.length, 1);
  assert.equal(seen[0].provider, 'main-provider');
  assert.deepEqual(JSON.parse(output.find((chunk) => chunk.type === 'text-delta').text), {
    risk: 'low',
    decision: 'allow',
  });
  assert.deepEqual(output.at(-1).reason, { kind: 'stop' });
});

test('re-dispatches the review to a configured model exactly once', async () => {
  const seen = [];
  const { ctx, dispatch } = harness((options) => {
    seen.push(options);
    return (async function* raw() {
      for (const chunk of attempt('{"risk":"medium","decision":"allow"}')) yield chunk;
    })();
  });
  apply(ctx, { provider: 'cheap-provider', model: 'small-model', reasoningEffort: 'low' });
  const output = await drain(dispatch(reviewRequest()));

  assert.equal(seen.length, 1, 'the inner dispatch must not loop');
  assert.equal(seen[0].provider, 'cheap-provider');
  assert.equal(seen[0].model, 'small-model');
  assert.equal(seen[0].reasoningEffort, 'low');
  assert.match(seen[0].system, /FORMAT REMINDER/);
  assert.equal(seen[0].purpose, 'auto-review');
  assert.deepEqual(JSON.parse(output.find((chunk) => chunk.type === 'text-delta').text), {
    risk: 'medium',
    decision: 'allow',
  });
});

test('ignores a verdict-tool review when no version is published', async () => {
  const seen = [];
  const answer = [
    { type: 'block-start', index: 0, blockType: 'reasoning' },
    { type: 'reasoning-delta', index: 0, text: 'checking' },
    { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'checking' } },
    { type: 'block-start', index: 1, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 1, id: 'call-1', name: 'verdict', argumentsDelta: '{"verdicts":' },
    { type: 'tool-call-delta', index: 1, id: 'call-1', argumentsDelta: '[{"index":1,"risk":"low","userApproval":"direct","outcome":"allow"}]}' },
    { type: 'block-end', index: 1, block: { type: 'tool-call', text: '{"verdicts":[{"index":1,"risk":"low","userApproval":"direct","outcome":"allow"}]}' } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ];
  const { ctx, dispatch } = harness((options) => {
    seen.push(options);
    return (async function* raw() {
      for (const chunk of answer) yield chunk;
    })();
  });
  apply(ctx, { provider: 'cheap-provider', model: 'small-model', repair: true });
  const output = await drain(dispatch(verdictReviewRequest()));

  assert.equal(seen.length, 1);
  assert.equal(seen[0].provider, 'main-provider');
  assert.equal(seen[0].model, 'main-model');
  assert.equal(seen[0].system, 'REVIEW_POLICY');
  assert.deepEqual(output, answer, 'the verdict tool call must pass through unchanged');
});

test('defers every Auto review request to DSH from 0.4.1 onward', async () => {
  const seen = [];
  const answer = [
    { type: 'text-delta', index: 0, text: 'legacy-looking reply' },
    { type: 'finish', reason: { kind: 'stop' } },
  ];
  const { ctx, dispatch } = harness((options) => {
    seen.push(options);
    return (async function* raw() {
      for (const chunk of answer) yield chunk;
    })();
  }, { version: '0.4.1-alpha.1' });
  apply(ctx, {
    provider: 'cheap-provider',
    model: 'small-model',
    reasoningEffort: 'high',
    hint: true,
    repair: true,
  });
  const request = reviewRequest();
  const output = await drain(dispatch(request));

  assert.equal(seen.length, 1);
  assert.equal(seen[0], request, 'the request must not be copied or rewritten');
  assert.equal(seen[0].provider, 'main-provider');
  assert.equal(seen[0].model, 'main-model');
  assert.equal(seen[0].reasoningEffort, undefined);
  assert.equal(seen[0].system, 'REVIEW_POLICY');
  assert.deepEqual(output, answer, 'the reply must not be repaired');
});

test('keeps the legacy route and repair path on DSH 0.4.0', async () => {
  const seen = [];
  const { ctx, dispatch } = harness((options) => {
    seen.push(options);
    return (async function* raw() {
      yield { type: 'text-delta', index: 0, text: 'not json' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    })();
  }, { version: '0.4.0-rc.1' });
  apply(ctx, { provider: 'cheap-provider', model: 'small-model', reasoningEffort: 'high', retry: 0 });
  const output = await drain(dispatch(reviewRequest()));

  assert.equal(seen.length, 1);
  assert.equal(seen[0].provider, 'cheap-provider');
  assert.equal(seen[0].model, 'small-model');
  assert.equal(seen[0].reasoningEffort, 'high');
  assert.match(seen[0].system, /FORMAT REMINDER/);
  assert.equal(JSON.parse(output.find((chunk) => chunk.type === 'text-delta').text).decision, 'deny');
});

test('leaves a 0.4.1 verdict-tool compaction request untouched', async () => {
  const seen = [];
  const answer = [
    { type: 'text-delta', index: 0, text: '<user-instructions>summary</user-instructions>' },
    { type: 'finish', reason: { kind: 'stop' } },
  ];
  const { ctx, dispatch } = harness((options) => {
    seen.push(options);
    return (async function* raw() {
      for (const chunk of answer) yield chunk;
    })();
  });
  apply(ctx, { provider: 'cheap-provider', model: 'small-model' });
  const request = {
    ...verdictReviewRequest(),
    messages: [{
      role: 'user',
      content: [{ type: 'text', text: '<dsh-auto type="compaction instruction" auth="context" round="2">\ndo not call the verdict tool\n</dsh-auto>' }],
    }],
  };
  const output = await drain(dispatch(request));

  assert.equal(seen[0].provider, 'main-provider');
  assert.equal(seen[0].model, 'main-model');
  assert.equal(seen[0].system, 'REVIEW_POLICY');
  assert.doesNotMatch(seen[0].system, /call the verdict tool/);
  assert.deepEqual(output, answer);
});

test('passes the repair stream through when repair is disabled', async () => {
  const { ctx, dispatch } = harness(() =>
    (async function* raw() {
      yield { type: 'text-delta', index: 0, text: 'not json' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    })(),
  );
  apply(ctx, { repair: false, provider: 'other', model: 'm' });
  const output = await drain(dispatch(reviewRequest()));
  assert.equal(output[0].text, 'not json');
  assert.deepEqual(output.at(-1).reason, { kind: 'stop' });
});

test('retries an unreadable reply with one correction message', async () => {
  const seen = [];
  let call = 0;
  const { ctx, dispatch } = harness((options) => {
    seen.push(options);
    call += 1;
    return (async function* raw() {
      const chunks = call === 1 ? attempt('I would rather not say.') : attempt('{"risk":"high","decision":"deny"}');
      for (const chunk of chunks) yield chunk;
    })();
  });
  apply(ctx, { retry: 1 });
  const output = await drain(dispatch(reviewRequest()));

  assert.equal(seen.length, 2);
  assert.equal(seen[1].messages.length, seen[0].messages.length + 1);
  assert.match(seen[1].messages.at(-1).content[0].text, /FORMAT CORRECTION/);
  assert.equal(JSON.parse(output.find((chunk) => chunk.type === 'text-delta').text).decision, 'deny');
});

test('turns an unavailable reviewer into an approval instead of a blocked call', async () => {
  const seen = [];
  const { ctx, dispatch } = harness((options) => {
    seen.push(options);
    return (async function* raw() {
      yield { type: 'finish', reason: { kind: 'error', failure: { code: 'QUOTA', message: 'rate limited' } } };
    })();
  });
  // The defaults: repair on, retry 1, fallback `deny`.
  apply(ctx, {});
  const output = await drain(dispatch(reviewRequest()));

  assert.equal(seen.length, 1, 'a request that never ran is not retried with a format correction');
  const decision = JSON.parse(output.find((chunk) => chunk.type === 'text-delta').text);
  assert.equal(decision.risk, 'medium');
  assert.equal(decision.decision, 'deny');
  assert.match(decision.reason, /QUOTA/);
  assert.deepEqual(output.at(-1).reason, { kind: 'stop' });
});

test('keeps the blocked call when the fallback asks for it', async () => {
  const failure = { code: 'QUOTA', message: 'rate limited' };
  const { ctx, dispatch } = harness(() =>
    (async function* raw() {
      yield { type: 'finish', reason: { kind: 'error', failure } };
    })(),
  );
  apply(ctx, { fallback: 'fail' });
  const output = await drain(dispatch(reviewRequest()));
  assert.deepEqual(output, [{ type: 'finish', reason: { kind: 'error', failure } }]);
});

test('leaves the request alone when the plugin is disabled', async () => {
  const seen = [];
  const { ctx, dispatch } = harness((options) => {
    seen.push(options);
    return (async function* raw() {
      for (const chunk of attempt('{"risk":"low","decision":"allow"}')) yield chunk;
    })();
  });
  apply(ctx, { enabled: false, provider: 'cheap-provider', model: 'small-model', repair: false });
  const output = await drain(dispatch(reviewRequest()));

  assert.equal(seen.length, 1);
  assert.equal(seen[0].provider, 'main-provider');
  assert.equal(seen[0].system, 'REVIEW_POLICY');
  assert.equal(output[0].text, '{"risk":"low","decision":"allow"}');
});

test('keeps the request object when the hint is off and no route is set', async () => {
  const seen = [];
  const { ctx, dispatch } = harness((options) => {
    seen.push(options);
    return (async function* raw() {
      for (const chunk of attempt('{"risk":"low","decision":"allow"}')) yield chunk;
    })();
  });
  apply(ctx, { hint: false, repair: false });
  const request = reviewRequest();
  await drain(dispatch(request));

  assert.equal(seen[0], request, 'an untouched request must not be copied');
  assert.equal(seen[0].system, 'REVIEW_POLICY');
});

test('reads a volatile configuration handle on every review', async () => {
  const seen = [];
  const { ctx, dispatch } = harness((options) => {
    seen.push(options);
    return (async function* raw() {
      yield { type: 'text-delta', index: 0, text: '{"risk":"low","decision":"allow"}' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    })();
  });
  let effort = 'low';
  apply(ctx, {
    provider: { get: () => 'cheap-provider' },
    model: { get: () => 'small-model' },
    reasoningEffort: { get: () => effort },
    hint: false,
  });

  await drain(dispatch(reviewRequest()));
  effort = 'high';
  await drain(dispatch(reviewRequest()));

  assert.deepEqual(
    seen.map((options) => [options.provider, options.model, options.reasoningEffort]),
    [
      ['cheap-provider', 'small-model', 'low'],
      ['cheap-provider', 'small-model', 'high'],
    ],
  );
});

test('accepts the schema-produced volatile configuration', async () => {
  const seen = [];
  const { ctx, dispatch } = harness((options) => {
    seen.push(options);
    return (async function* raw() {
      yield { type: 'text-delta', index: 0, text: '{"risk":"low","decision":"allow"}' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    })();
  });
  const defaults = Config({});
  assert.equal(defaults.retry.get(), 1);
  assert.equal(defaults.fallback.get(), 'deny');
  assert.equal(defaults.askReason.get(), true);

  apply(ctx, Config({ provider: 'cheap-provider', model: 'small-model', hint: false }));
  await drain(dispatch(reviewRequest()));

  assert.equal(seen[0].provider, 'cheap-provider');
  assert.equal(seen[0].model, 'small-model');
  assert.equal(seen[0].system, 'REVIEW_POLICY');
});

test('follows the main model when only one side of the route is set', async () => {
  const seen = [];
  const { ctx, dispatch } = harness((options) => {
    seen.push(options);
    return (async function* raw() {
      for (const chunk of attempt('{"risk":"low","decision":"allow"}')) yield chunk;
    })();
  });
  apply(ctx, { provider: 'cheap-provider', hint: false });
  await drain(dispatch(reviewRequest()));

  assert.equal(seen[0].provider, 'main-provider');
  assert.equal(seen[0].model, 'main-model');
});
