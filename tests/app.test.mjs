// The real src/app.tsx through the real @forge/react reconciler against a fake host bridge: what
// the screen shows for each answer. Add a test here for every state a resource can show (loading,
// each refusal, each failure, a late or repeated answer) and every write button (pressTwice).
import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { deferred, mount, ok, refused, tick } from './support/ui-render.mjs';

const space = (key) => ({ spaceId: '42', spaceKey: key, name: 'Synthetic space' });

test('the page loads nothing until asked, then names the space the user can read', async () => {
  const ui = await mount('app.tsx', { answer: () => ok(space('TEST')) });
  assert.match(ui.text(), /Ready\./);
  assert.equal(ui.count('load'), 0);
  await ui.press('Check space access');
  assert.deepEqual(ui.invokes, [{ name: 'load', payload: undefined }]);
  assert.match(ui.text(), /You can read TEST\./);
});

test('only the latest of two checks sets the result, whichever answers last', async () => {
  const first = deferred();
  const second = deferred();
  const ui = await mount('app.tsx', {
    answer: (_name, _payload, n) => (n === 1 ? first.promise : second.promise),
  });
  await ui.pressTwice('Check space access');
  assert.equal(ui.button('Check space access').loading, true);
  second.resolve(ok(space('NEW')));
  await tick();
  first.resolve(ok(space('OLD')));
  await tick();
  assert.match(ui.text(), /You can read NEW\./);
  assert.equal(ui.button('Check space access').loading, false);
});

test("a refusal shows the resolver's public message; anything else a fixed one", async () => {
  const refusal = await mount('app.tsx', {
    answer: () => refused('Factory Probe has no active subscription on this site.'),
  });
  await refusal.press('Check space access');
  assert.match(refusal.text(), /has no active subscription on this site\./);

  for (const answer of [
    () => {
      throw Error('socket hang up');
    },
    () => ok({ spaceKey: 'TEST' }),
  ]) {
    const failure = await mount('app.tsx', { answer });
    await failure.press('Check space access');
    assert.match(failure.text(), /Could not check space access\. Try again\./);
    assert.doesNotMatch(failure.text(), /socket|TEST/);
  }
});
