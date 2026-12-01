import test from 'node:test';
import assert from 'node:assert/strict';
import { nextPosition, orderedSelection, parseSaved, GapTimer } from '../docs/core.mjs';

test('nonadjacent selections always follow PDF order', () => {
  assert.deepEqual(orderedSelection([9, 1, 4, 4], [1, 2, 4, 9]), [1, 4, 9]);
});
test('once stops at last item, including a single selection', () => {
  assert.equal(nextPosition(0, 1, 1, 'once', 3), null);
  assert.deepEqual(nextPosition(0, 1, 2, 'once', 3), { index: 1, repetition: 1 });
  assert.equal(nextPosition(1, 1, 2, 'once', 3), null);
});
test('loop wraps and each mode repeats N times then finishes', () => {
  assert.deepEqual(nextPosition(1, 1, 2, 'loop', 3), { index: 0, repetition: 1 });
  assert.deepEqual(nextPosition(0, 1, 2, 'each', 2), { index: 0, repetition: 2 });
  assert.deepEqual(nextPosition(0, 2, 2, 'each', 2), { index: 1, repetition: 1 });
  assert.equal(nextPosition(1, 2, 2, 'each', 2), null);
  assert.equal(nextPosition(0, 1, 1, 'each', 1), null);
});
test('saved data rejects malformed or unsafe shapes instead of hiding corruption', () => {
  for (const raw of ['{', 'null', '[]', '{"settings":{"speed":99}}', '{"sets":[{"name":"x","ids":[999]}]}']) {
    assert.throws(() => parseSaved(raw, [1, 2]));
  }
  const saved = parseSaved('{"settings":{"speed":0.8},"selected":[2,1],"sets":[{"name":"晨课","ids":[2]}]}', [1, 2]);
  assert.equal(saved.settings.speed, 0.8);
  assert.deepEqual(saved.selected, [1, 2]);
});
test('pause and stop cancel gaps; resume runs pending advance once', () => {
  let callback, calls = 0;
  const timer = new GapTimer(fn => { callback = fn; return 1; }, () => {});
  timer.start(() => calls++, 100);
  const stale = callback;
  timer.pause();
  stale();
  assert.equal(calls, 0);
  timer.resume();
  callback();
  callback();
  assert.equal(calls, 1);
  timer.start(() => calls++, 100);
  const stopped = callback;
  timer.cancel();
  stopped();
  timer.resume();
  assert.equal(calls, 1);
});
