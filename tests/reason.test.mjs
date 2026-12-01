import assert from 'node:assert/strict';
import test from 'node:test';

import {
  REASON_ID,
  REASON_MAX_CHARS,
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
