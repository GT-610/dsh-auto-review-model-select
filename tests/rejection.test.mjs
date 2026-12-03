import assert from 'node:assert/strict';
import test from 'node:test';

import { apply } from '../src/index.ts';
import { REASON_ID } from '../src/reason.ts';
import { tick } from './helpers.mjs';

/**
 * Build a context that records the approval wrapper, the questions it asks, and
 * the context messages it injects.
 *
 * @param options - fake question answer, agent origin, and the run's config.
 */
function harness(options = {}) {
  const questions = [];
  let approvalListener;
  let reviewListener;

  // The real Agent.inject() calls this.send(), so the method must keep its receiver.
  const agent = {
    session: { header: options.origin === undefined ? {} : { origin: options.origin } },
    injected: [],
    inject(message) {
      this.injected.push(message);
    },
  };
  const injected = agent.injected;
  const userQuestions = {
    async ask(request) {
      questions.push(request);
      if (options.ask !== undefined) return options.ask(request);
      return { answers: [{ id: REASON_ID, selected: [], custom: 'back up the file first' }] };
    },
  };

  const scope = {
    userQuestions,
    effect(execute) {
      const cleanup = execute();
      return typeof cleanup === 'function' ? cleanup : () => {};
    },
    on(event, listener, settings) {
      assert.equal(event, 'approval/request');
      assert.deepEqual(settings, { prepend: true }, 'the wrapper must run before the browser answerer');
      approvalListener = listener;
      return () => {
        approvalListener = undefined;
      };
    },
  };

  const ctx = {
    on(event, listener) {
      assert.equal(event, 'llm/stream');
      reviewListener = listener;
      return () => {
        reviewListener = undefined;
      };
    },
    effect(execute) {
      const cleanup = execute();
      return typeof cleanup === 'function' ? cleanup : () => {};
    },
    inject(deps, callback) {
      assert.deepEqual(deps, ['userQuestions']);
      if (options.noQuestionsService !== true) callback(scope);
      return {};
    },
    llm: {
      stream() {
        return (async function* raw() {
          yield { type: 'finish', reason: { kind: 'stop' } };
        })();
      },
    },
  };

  return {
    ctx,
    agent,
    questions,
    injected,
    get reviewListener() {
      return reviewListener;
    },
    get approvalListener() {
      return approvalListener;
    },
    /**
     * Dispatch one approval through the registered wrapper.
     * @param request - approval fields; the agent is filled in unless overridden.
     * @param outcome - what the answerer chain resolves with.
     */
    async dispatch(request, outcome) {
      assert.notEqual(approvalListener, undefined, 'the approval wrapper must be registered');
      return approvalListener({ agent, toolName: 'bash', callId: 'call-1', ...request }, async () => outcome);
    },
  };
}

const REJECTED = 'rejected';

test('a rejection with a reason injects one notice and keeps the decision', async () => {
  const run = harness();
  apply(run.ctx, {});
  const outcome = await run.dispatch({}, REJECTED);

  assert.equal(outcome, REJECTED, 'the wrapper must never reshape the decision');
  assert.equal(run.questions.length, 1);
  const question = run.questions[0].questions[0];
  assert.equal(question.id, REASON_ID);
  assert.match(question.question, /bash/);
  assert.equal(run.injected.length, 1);
  assert.equal(run.injected[0].source.kind, 'rejection-reason');
  assert.match(run.injected[0].content[0].text, /back up the file first/);
});

test('quotes the approval card’s reason without touching the injected notice', async () => {
  const run = harness();
  apply(run.ctx, {});
  const displayReason = {
    en: 'Auto review denied this call: writes outside the project',
    zh: 'Auto review 拒绝了此调用：写到项目之外',
  };
  const outcome = await run.dispatch(
    { reason: 'Auto review denied tool "bash": writes outside the project', displayReason },
    REJECTED,
  );

  assert.equal(outcome, REJECTED);
  const question = run.questions[0].questions[0];
  assert.match(question.detail, /这次审批给出的理由/);
  assert.match(question.detail, /写到项目之外/);
  assert.doesNotMatch(question.detail, /denied tool/, 'the card’s copy is quoted, not the audited sentence');
  // The quote stays human-facing: the model still reads only the human's reason.
  assert.equal(run.injected.length, 1);
  assert.doesNotMatch(run.injected[0].content[0].text, /写到项目之外/);
});

test('quotes the audited sentence when the card carried no localized copy', async () => {
  const run = harness();
  apply(run.ctx, {});
  await run.dispatch({ reason: 'Auto review could not read a valid decision (timeout).' }, REJECTED);
  assert.match(run.questions[0].questions[0].detail, /could not read a valid decision/);
});

test('asks the plain question when the approval carried no reason', async () => {
  const run = harness();
  apply(run.ctx, {});
  await run.dispatch({}, REJECTED);
  assert.equal(
    run.questions[0].questions[0].detail,
    '你的理由会进入模型下一步的上下文，而不是让模型猜你的意图。',
  );
});

test('an allowed call asks nothing', async () => {
  const run = harness();
  apply(run.ctx, {});
  const outcome = await run.dispatch({}, 'allowed-once');

  assert.equal(outcome, 'allowed-once');
  assert.equal(run.questions.length, 0);
  assert.equal(run.injected.length, 0);
});

test('a skipped question leaves the rejection unexplained', async () => {
  const run = harness({ ask: () => ({ answers: [{ id: REASON_ID, selected: [] }] }) });
  apply(run.ctx, {});
  const outcome = await run.dispatch({}, REJECTED);

  assert.equal(outcome, REJECTED);
  assert.equal(run.questions.length, 1);
  assert.equal(run.injected.length, 0);
});

test('turns the feature off without touching the decision', async () => {
  const run = harness();
  apply(run.ctx, { askReason: false });
  const outcome = await run.dispatch({}, REJECTED);

  assert.equal(outcome, REJECTED);
  assert.equal(run.questions.length, 0);
});

test('a disabled plugin asks nothing', async () => {
  const run = harness();
  apply(run.ctx, { enabled: false });
  await run.dispatch({}, REJECTED);
  assert.equal(run.questions.length, 0);
});

test('an approval without a correlated call asks nothing', async () => {
  const run = harness();
  apply(run.ctx, {});
  await run.dispatch({ callId: undefined }, REJECTED);
  assert.equal(run.questions.length, 0);
});

test('a subagent rejection asks nothing', async () => {
  const run = harness({ origin: 'subagent' });
  apply(run.ctx, {});
  await run.dispatch({}, REJECTED);
  assert.equal(run.questions.length, 0);
});

test('an agent that cannot take injected context asks nothing', async () => {
  const run = harness();
  apply(run.ctx, {});
  await run.dispatch({ agent: { session: {} } }, REJECTED);
  assert.equal(run.questions.length, 0);
});

test('a profile without the question seam registers no wrapper at all', () => {
  const run = harness({ noQuestionsService: true });
  apply(run.ctx, {});
  assert.equal(run.approvalListener, undefined, 'the dependency is what keeps the seam quiet');
});

test('a throwing question seam still rejects', async () => {
  const run = harness({ ask: () => Promise.reject(new Error('no answerer')) });
  apply(run.ctx, {});
  const outcome = await run.dispatch({}, REJECTED);

  assert.equal(outcome, REJECTED);
  assert.equal(run.injected.length, 0);
});

test('only the question holder clears the pending slot', async () => {
  const answers = [];
  const run = harness({
    ask: () =>
      new Promise((resolve) => {
        answers.push(resolve);
      }),
  });
  apply(run.ctx, {});
  const first = run.dispatch({}, REJECTED);
  await tick();

  // B and C arrive while A still holds the only question slot.
  assert.equal(await run.dispatch({ callId: 'call-2' }, REJECTED), REJECTED);
  assert.equal(await run.dispatch({ callId: 'call-3' }, REJECTED), REJECTED);
  assert.equal(run.questions.length, 1, 'a turned-away rejection must not ask');

  answers[0]({ answers: [{ id: REASON_ID, selected: [], custom: 'first reason' }] });
  assert.equal(await first, REJECTED);

  // The holder released the slot, so the next rejection may ask again.
  const later = run.dispatch({ callId: 'call-4' }, REJECTED);
  await tick();
  assert.equal(run.questions.length, 2, 'the holder released the slot');
  answers[1]({ answers: [{ id: REASON_ID, selected: [], custom: 'second reason' }] });
  assert.equal(await later, REJECTED);
  assert.equal(run.injected.length, 2);
});

test('a reason that arrives after the approval was withdrawn is not injected', async () => {
  const controller = new AbortController();
  const run = harness({
    ask: () =>
      new Promise((resolve) => {
        setTimeout(() => {
          // The answer lands in the same tick the turn is cancelled: too late.
          controller.abort(new Error('turn cancelled'));
          resolve({ answers: [{ id: REASON_ID, selected: [], custom: 'late reason' }] });
        }, 5);
      }),
  });
  apply(run.ctx, {});
  const outcome = await run.dispatch({ signal: controller.signal }, REJECTED);

  assert.equal(outcome, REJECTED);
  assert.equal(run.questions.length, 1);
  assert.equal(run.injected.length, 0, 'a withdrawn turn must not collect a reason');
});

test('passes the approval signal to the question', async () => {
  let asked;
  const run = harness({
    ask: (request) => {
      asked = request;
      return Promise.reject(new Error('aborted'));
    },
  });
  apply(run.ctx, {});
  const controller = new AbortController();
  const outcome = await run.dispatch({ signal: controller.signal }, REJECTED);

  assert.equal(outcome, REJECTED);
  assert.equal(asked.signal, controller.signal, 'the card must be able to close with the approval');
  assert.equal(run.injected.length, 0);
});

test('a late answer still lands because there is no deadline', async () => {
  const run = harness({
    ask: () =>
      new Promise((resolve) => {
        setTimeout(() => {
          resolve({ answers: [{ id: REASON_ID, selected: [], custom: 'use mv, not rm' }] });
        }, 25);
      }),
  });
  apply(run.ctx, {});
  const outcome = await run.dispatch({}, REJECTED);

  assert.equal(outcome, REJECTED);
  assert.equal(run.injected.length, 1, 'a slow answer is still the answer');
  assert.match(run.injected[0].content[0].text, /use mv, not rm/);
});
