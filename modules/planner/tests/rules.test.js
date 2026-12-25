// The server and the screens read repeat rules each in their own language. rules.json says what both have to answer; see also test_repeat.py.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dateOf, dayOf } from '../web/days.js';
import { firstDay, formatRule, moveRule, parseRule } from '../web/rules.js';

const cases = JSON.parse(readFileSync(new URL('rules.json', import.meta.url), 'utf8'));

test('rules are read strictly and written back in one way', () => {
  for (const [text, wanted] of cases.read) { const r = parseRule(text); assert.equal(r && formatRule(r), wanted, text); }
});
test('the first day that fits', () => {
  for (const [text, start, wanted] of cases.first) assert.equal(dateOf(firstDay(parseRule(text), dayOf(start))), wanted, text);
});
test('a rule follows when one of its days moves', () => {
  for (const [text, from, to, wanted] of cases.move) assert.equal(formatRule(moveRule(parseRule(text), dayOf(from), dayOf(to))), wanted, `${text} ${from} ${to}`);
});
