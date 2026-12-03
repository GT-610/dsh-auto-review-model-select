import assert from 'node:assert/strict';
import test from 'node:test';

import {
  REASON_ID,
  REASON_MAX_CHARS,
  askerReasonOf,
  createRejectionMessage,
  reasonOf,
  rejectionQuestion,
} from '../src/reason.ts';

test('asks one free-text question naming the rejected tool', () => {
  const question = rejectionQuestion('bash');
  assert.equal(question.id, REASON_ID);
  assert.match(question.question, /bash/);
  assert.match(question.question, /为什么拒绝/);
  // One language, deliberately: the Host cannot read the browser's language, so
  // a half-bilingual prompt would only be worse than either single language.
  assert.match(question.detail, /模型/);
});

test('quotes the reason the approval request carried, preferring the card’s copy', () => {
  const reason = askerReasonOf({
    reason: 'Auto review denied tool "bash": writes outside the project',
    displayReason: {
      en: 'Auto review denied this call: writes outside the project',
      zh: 'Auto review 拒绝了此调用：写到项目之外',
    },
  });
  // The card showed the localized copy; the quote follows it rather than the
  // audited sentence the model and the log see.
  assert.equal(reason, 'Auto review 拒绝了此调用：写到项目之外');
});

test('falls back from a missing locale to English, then to the audited sentence', () => {
  assert.equal(askerReasonOf({ displayReason: { en: 'escalate sandbox: reads ~/.ssh' } }), 'escalate sandbox: reads ~/.ssh');
  assert.equal(askerReasonOf({ displayReason: { zh: '', en: 'english copy' } }), 'english copy');
  // A blank candidate is cleaned before it is judged, so it cannot shadow the
  // copy behind it.
  assert.equal(askerReasonOf({ displayReason: { zh: ' \r\n ', en: 'english copy' } }), 'english copy');
  assert.equal(
    askerReasonOf({ displayReason: { zh: '\u0000', en: '  ' }, reason: 'audited sentence' }),
    'audited sentence',
  );
  assert.equal(askerReasonOf({ displayReason: { zh: ' ', en: '' } }), undefined);
  assert.equal(askerReasonOf({ displayReason: 'not a record', reason: 'audited sentence' }), 'audited sentence');
  assert.equal(askerReasonOf({ reason: 'audited sentence' }), 'audited sentence');
  assert.equal(askerReasonOf({}), undefined);
  assert.equal(askerReasonOf({ reason: '   ' }), undefined);
});

test('normalizes and bounds a quoted reason', () => {
  assert.equal(askerReasonOf({ reason: '  a\r\nb\u0000c  ' }), 'a\nbc');
  const long = 'x'.repeat(REASON_MAX_CHARS * 2);
  const quoted = askerReasonOf({ reason: long });
  assert.equal(quoted.length, REASON_MAX_CHARS);
  assert.ok(quoted.endsWith('…'));
});

test('quotes the asker’s reason above the standing explanation', () => {
  const question = rejectionQuestion('bash', 'Auto review 拒绝了此调用：写到项目之外');
  assert.equal(question.detail, [
    '这次审批给出的理由：',
    '',
    '> Auto review 拒绝了此调用：写到项目之外',
    '',
    '你的理由会进入模型下一步的上下文，而不是让模型猜你的意图。',
  ].join('\n'));
  assert.equal(rejectionQuestion('bash').detail, '你的理由会进入模型下一步的上下文，而不是让模型猜你的意图。');
});

test('keeps a multi-line quote inside one blockquote', () => {
  const question = rejectionQuestion('bash', 'first line\nsecond line');
  assert.ok(question.detail.includes('> first line\n> second line'));
});

test('reads the typed reason out of an answer batch', () => {
  assert.equal(reasonOf({ answers: [{ id: REASON_ID, selected: [], custom: '不要用 rm，先备份' }] }), '不要用 rm，先备份');
});

test('treats a skipped, empty, or malformed answer as no reason', () => {
  assert.equal(reasonOf({ answers: [{ id: REASON_ID, selected: [] }] }), undefined);
  assert.equal(reasonOf({ answers: [{ id: REASON_ID, selected: [], custom: '   ' }] }), undefined);
  assert.equal(reasonOf({ answers: [] }), undefined);
  assert.equal(reasonOf({}), undefined);
  assert.equal(reasonOf(undefined), undefined);
  assert.equal(reasonOf('reason'), undefined);
});

test('normalizes line breaks and drops control characters', () => {
  assert.equal(reasonOf({ answers: [{ id: REASON_ID, custom: '  a\r\nb\u0000c  ' }] }), 'a\nbc');
});

test('caps an over-long reason', () => {
  const long = 'x'.repeat(REASON_MAX_CHARS * 2);
  const reason = reasonOf({ answers: [{ id: REASON_ID, custom: long }] });
  assert.equal(reason.length, REASON_MAX_CHARS);
  assert.ok(reason.endsWith('…'));
});

test('builds a notice-form context message under this plugin’s own source kind', () => {
  const message = createRejectionMessage('bash', 'back up first\nthen retry', 'message-1');
  assert.equal(message.id, 'message-1');
  assert.equal(message.role, 'user');
  assert.equal(message.source.kind, REASON_ID);
  assert.equal(message.source.form, 'notice');
  assert.equal(message.content.length, 1);
  assert.equal(message.content[0].type, 'text');
  assert.match(message.content[0].text, /rejected this bash call/);
  assert.match(message.content[0].text, /back up first\nthen retry/);
  assert.match(message.content[0].text, /do not ask them to repeat the reason/);
  assert.match(message.source.summary, /^User rejected bash: /);
  assert.doesNotMatch(message.source.summary, /\n/);
  assert.ok(message.source.summary.length <= 120);
  assert.ok(createRejectionMessage('bash', 'a'.repeat(400), 'message-2').source.summary.length <= 120);
});
