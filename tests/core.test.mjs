import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaults, layerDefaults, toggleLayerState, alignSutraPinyin,
  nextPosition, orderedSelection, parseSaved, serializeBackup, applyBackup, GapTimer,
} from '../docs/core.mjs';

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
  for (const raw of ['{', 'null', '[]', '{"settings":{"speed":99}}', '{"sets":[{"name":"x","ids":[999]}]}', '{"favorites":[999]}']) {
    assert.throws(() => parseSaved(raw, [1, 2]));
  }
  const saved = parseSaved('{"settings":{"speed":0.8},"selected":[2,1],"sets":[{"name":"晨课","ids":[2]}]}', [1, 2]);
  assert.equal(saved.settings.speed, 0.8);
  assert.deepEqual(saved.selected, [1, 2]);
  assert.deepEqual(saved.favorites, []);
  assert.equal(saved.settings.showSutra, true);
  assert.equal(saved.settings.showPinyin, false);
  assert.equal(saved.settings.showFanyin, false);
  assert.equal(saved.settings.showMeaning, false);
  assert.equal(saved.sets[0].showSutra, true);
  assert.equal(saved.sets[0].showPinyin, false);

  const savedWithFavs = parseSaved('{"selected":[1],"favorites":[2,1]}', [1, 2]);
  assert.deepEqual(savedWithFavs.favorites, [1, 2]);
});

test('display layer guard prevents turning off last active toggle and aligns ruby tokens', () => {
  assert.deepEqual(layerDefaults, { showSutra: true, showPinyin: false, showFanyin: false, showMeaning: false });
  const blocked = toggleLayerState(defaults, 'showSutra');
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.layers.showSutra, true);

  const twoOn = toggleLayerState(defaults, 'showPinyin');
  assert.equal(twoOn.blocked, false);
  assert.equal(twoOn.layers.showSutra, true);
  assert.equal(twoOn.layers.showPinyin, true);

  const pinyinOnly = toggleLayerState(twoOn.layers, 'showSutra');
  assert.equal(pinyinOnly.blocked, false);
  assert.equal(pinyinOnly.layers.showSutra, false);
  assert.equal(pinyinOnly.layers.showPinyin, true);

  const aligned = alignSutraPinyin('(南无)萨怛他 佛陀俱胝瑟尼钐', '(na mo) sa dan tuo  fo tuo ju zhi shai ni shan');
  assert.equal(aligned.length, 2);
  assert.deepEqual(aligned[0].filter(t => !t.punct).map(t => `${t.char}:${t.py}`), ['南:na', '无:mo', '萨:sa', '怛:dan', '他:tuo']);
  assert.deepEqual(aligned[1].map(t => `${t.char}:${t.py}`), ['佛:fo', '陀:tuo', '俱:ju', '胝:zhi', '瑟:shai', '尼:ni', '钐:shan']);

  const preludeAligned = alignSutraPinyin('南无楞严会上佛菩萨(三称) 妙湛总持不动尊', 'na mo leng yan hui shang fo pu sa (san cheng)  miao zhan zong chi bu dong zun');
  assert.equal(preludeAligned.length, 2);
  assert.deepEqual(preludeAligned[0].filter(t => !t.punct).slice(-2).map(t => `${t.char}:${t.py}`), ['三:san', '称:cheng']);
});

test('prelude orders precede mantra orders in selection and S0 backup round-trip', () => {
  const order = [1001, 1002, 1003, 1004, 1, 2, 3];
  assert.deepEqual(orderedSelection([2, 1003, 1, 1001], order), [1001, 1003, 1, 2]);
  const entries = [
    { order: 1001, chunk_id: 'S0-P00-A-N01' },
    { order: 1002, chunk_id: 'S0-P00-A-N02' },
    { order: 1, chunk_id: 'S1-P01-A-N01' },
  ];
  const backup = serializeBackup({ settings: defaults, selected: [1, 1001], sets: [] }, entries, '2026-04-19T00:00:00.000Z');
  assert.deepEqual(backup.selected, ['S0-P00-A-N01', 'S1-P01-A-N01']);
  const restored = applyBackup(JSON.stringify(backup), { settings: defaults, selected: [], sets: [] }, entries, 'replace');
  assert.deepEqual(restored.selected, [1001, 1]);
});

test('backup export/import supports lengyan_backup_v1, xiuxing_suite_backup_v1, merge/replace, and clamping', () => {
  const sampleEntries = [
    { order: 1, chunk_id: 'S1-P01-A-N01' },
    { order: 2, chunk_id: 'S1-P01-A-N02' },
    { order: 3, chunk_id: 'S1-P01-A-N03' },
  ];
  const current = {
    settings: { mode: 'loop', count: 5, gap: 2, speed: 0.9, font: 30, showSutra: true, showPinyin: true, showFanyin: false, showMeaning: false },
    selected: [3, 1],
    favorites: [3],
    sets: [{ name: '晨课', ids: [1], showSutra: true, showPinyin: true, showFanyin: false, showMeaning: false }],
  };
  const exported = serializeBackup(current, sampleEntries, '2026-04-19T00:00:00.000Z');
  assert.equal(exported.schema, 'lengyan_backup_v1');
  assert.equal(exported.schemaVersion, 1);
  assert.deepEqual(exported.selected, ['S1-P01-A-N01', 'S1-P01-A-N03']);
  assert.deepEqual(exported.favorites, ['S1-P01-A-N03']);
  assert.equal(exported.settings.repeat, 5);
  assert.equal(exported.settings.fontSize, 30);
  assert.deepEqual(exported.sets['晨课'].selected, ['S1-P01-A-N01']);
  assert.equal(exported.sets['晨课'].showPinyin, true);

  const incoming = {
    schema: 'lengyan_backup_v1',
    schemaVersion: 1,
    exportedAt: '2026-04-19T01:00:00.000Z',
    selected: ['S1-P01-A-N02', 'UNKNOWN-CHUNK'],
    favorites: ['S1-P01-A-N01', 'UNKNOWN-CHUNK'],
    settings: { mode: 'each', repeat: 999, speed: 0.1, gap: -4, fontSize: 12, showSutra: false, showPinyin: false, showFanyin: false, showMeaning: false },
    sets: { '晚课': { selected: ['S1-P01-A-N02', 'S1-P01-A-N03'], showSutra: false, showPinyin: true, showFanyin: false, showMeaning: true } },
  };
  const merged = applyBackup(JSON.stringify(incoming), current, sampleEntries, 'merge');
  assert.deepEqual(merged.selected, [1, 3]);
  assert.deepEqual(merged.favorites, [1, 3]);
  assert.equal(merged.settings.speed, 0.9);
  assert.deepEqual(merged.sets.map(s => s.name), ['晨课', '晚课']);
  assert.equal(merged.sets[1].showMeaning, true);

  const replaced = applyBackup(JSON.stringify(incoming), current, sampleEntries, 'replace');
  assert.deepEqual(replaced.selected, [2]);
  assert.deepEqual(replaced.favorites, [1]);
  assert.equal(replaced.settings.count, 99);
  assert.equal(replaced.settings.speed, 0.5);
  assert.equal(replaced.settings.gap, 0);
  assert.equal(replaced.settings.font, 22);
  assert.equal(replaced.settings.showSutra, true);
  assert.deepEqual(replaced.sets.map(s => s.name), ['晚课']);

  const suiteBackup = {
    schema: 'xiuxing_suite_backup_v1',
    siblingSnapshots: {
      'lengyan-practice-v1': JSON.stringify({
        settings: { mode: 'once', count: 2, gap: 1, speed: 1.1, font: 26, showSutra: true, showPinyin: false, showFanyin: true, showMeaning: true },
        selected: [2, 3],
        favorites: [3, 1],
        sets: [{ name: '百宝箱同步', ids: [2], showSutra: true, showPinyin: false, showFanyin: true, showMeaning: false }],
      }),
    },
  };
  const fromSuite = applyBackup(JSON.stringify(suiteBackup), current, sampleEntries, 'replace');
  assert.deepEqual(fromSuite.selected, [2, 3]);
  assert.deepEqual(fromSuite.favorites, [1, 3]);
  assert.equal(fromSuite.settings.showFanyin, true);
  assert.equal(fromSuite.sets[0].name, '百宝箱同步');

  for (const bad of ['{bad', '{"schema":"other"}', '{"schema":"lengyan_backup_v1","selected":["ONLY-BAD"]}']) {
    assert.throws(() => applyBackup(bad, current, sampleEntries, 'replace'));
  }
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
