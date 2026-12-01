import assert from 'node:assert/strict';
import test from 'node:test';

import { apply } from '../src/index.ts';
import { REASON_ID } from '../src/reason.ts';

/**
 * Build a context that records the approval wrapper, the questions it asks, and
 * the context messages it injects.
 *
 * @param options - fake question answer, agent origin, and the run's config.
 */
function harness(options = {}) {
  const questions = [];
  const injected = [];
  let approvalListener;
  let reviewListener;

  const agent = {
    session: { header: options.origin === undefined ? {} : { origin: options.origin } },
    inject(message) {
      injected.push(message);
    },
  };
  const userQuestions = {
    async ask(request) {
      questions.push(request);
      if (options.ask !== undefined) return options.ask(request);
      return { answers: [{ id: REASON_ID, selected: [], custom: 'back up the file first' }] };
    },
  };

  const scope = {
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
    get(name) {
      return name === 'userQuestions' && options.noQuestionsService !== true ? userQuestions : undefined;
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

test('asks one question at a time', async () => {
  let release;
  const run = harness({
    ask: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  });
  apply(run.ctx, {});
  const first = run.dispatch({}, REJECTED);
  await new Promise((resolve) => {
    setTimeout(resolve, 10);
  });
  // The composer seat holds one pending question, so a second rejection must
  // settle without competing for it.
  assert.equal(await run.dispatch({ callId: 'call-2' }, REJECTED), REJECTED);
  assert.equal(run.questions.length, 1, 'the second rejection asks nothing');
  release({ answers: [{ id: REASON_ID, selected: [], custom: 'first reason' }] });
  assert.equal(await first, REJECTED);
  assert.equal(run.injected.length, 1);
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
  await new Promise((resolve) => {
    setTimeout(resolve, 10);
  });

  // B and C arrive while A still holds the only question slot.
  assert.equal(await run.dispatch({ callId: 'call-2' }, REJECTED), REJECTED);
  assert.equal(await run.dispatch({ callId: 'call-3' }, REJECTED), REJECTED);
  assert.equal(run.questions.length, 1, 'a turned-away rejection must not ask');

  answers[0]({ answers: [{ id: REASON_ID, selected: [], custom: 'first reason' }] });
  assert.equal(await first, REJECTED);

  // The holder released the slot, so the next rejection may ask again.
  const later = run.dispatch({ callId: 'call-4' }, REJECTED);
  await new Promise((resolve) => {
    setTimeout(resolve, 10);
  });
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
        }, 10);
      }),
  });
  apply(run.ctx, {});
  const outcome = await run.dispatch({ signal: controller.signal }, REJECTED);

  assert.equal(outcome, REJECTED);
  assert.equal(run.questions.length, 1);
  assert.equal(run.injected.length, 0, 'a withdrawn turn must not collect a reason');
});

test('a withdrawn approval aborts the open question', async () => {
  let asked;
  const run = harness({
    ask: (request) =>
      new Promise((_, reject) => {
        asked = request;
        request.signal.addEventListener('abort', () => {
          reject(new Error('aborted'));
        }, { once: true });
      }),
  });
  apply(run.ctx, {});
  const controller = new AbortController();
  const pending = run.dispatch({ signal: controller.signal }, REJECTED);
  await new Promise((resolve) => {
    setTimeout(resolve, 10);
  });
  assert.notEqual(asked, undefined, 'the question must be open');
  controller.abort(new Error('turn cancelled'));
  assert.equal(await pending, REJECTED, 'the rejection still settles');
  assert.equal(asked.signal.aborted, true, 'the card must not wait for the timeout');
  assert.equal(run.injected.length, 0);
});

test('a late answer still lands because there is no deadline', async () => {
  const run = harness({
    ask: () =>
      new Promise((resolve) => {
        setTimeout(() => {
          resolve({ answers: [{ id: REASON_ID, selected: [], custom: 'use mv, not rm' }] });
        }, 250);
      }),
  });
  apply(run.ctx, {});
  const outcome = await run.dispatch({}, REJECTED);

  assert.equal(outcome, REJECTED);
  assert.equal(run.injected.length, 1, 'a slow answer is still the answer');
  assert.match(run.injected[0].content[0].text, /use mv, not rm/);
});

test('registers the review repair next to the approval wrapper', () => {
  const run = harness();
  apply(run.ctx, {});

  assert.equal(typeof run.reviewListener, 'function', 'the llm/stream listener still installs');
  assert.equal(typeof run.approvalListener, 'function', 'the approval wrapper installs beside it');
});
