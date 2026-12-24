import assert from 'node:assert/strict';
import { test } from 'node:test';
import { call, ok, start } from './start.ts';

start('planner');
const P = '/apps/planner', FRI = '2026-12-25';

test('a note for each day, found by its words', async () => {
  assert.deepEqual(await ok('GET', `${P}/notes/${FRI}`), { text: '' });
  const text = `Christmas lunch at home.\n\n${'Long talk about many things. '.repeat(20)}Idea: a red kite for Anna, 100% sure.`;
  await ok('PUT', `${P}/notes/${FRI}`, { text });
  await ok('PUT', `${P}/notes/2026-12-24`, { text: 'Red wine' });
  assert.deepEqual(await ok('GET', `${P}/notes/${FRI}`), { text });
  const found = async (q: string) => (await ok('GET', `${P}/search?q=${encodeURIComponent(q)}`)).notes;
  assert.deepEqual((await found('red')).map((n: any) => n.day), [FRI, '2026-12-24']);
  assert.match((await found('kite ANNA'))[0].text, /^….*a red kite for Anna, 100% sure\.$/);
  assert.equal((await found('100%')).length, 1);
  assert.equal((await found('0%0')).length, 0);
  assert.match((await found('lunch'))[0].text, /^Christmas lunch at home\. Long talk .*…$/);
  await ok('PUT', `${P}/notes/${FRI}`, { text: '  \n' });
  assert.deepEqual(await ok('GET', `${P}/notes/${FRI}`), { text: '' });
  assert.equal((await call('PUT', `${P}/notes/${FRI}`, { text: 'x'.repeat(50_001) })).status, 400);
  assert.equal((await call('GET', `${P}/notes/today`)).status, 400);
});
