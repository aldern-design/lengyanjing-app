import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';

const root = new URL('../docs/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('content.json', root)));

test('all 145 audio mappings (4 prelude + 141 mantra) match verified hashes and preserve review metadata', async () => {
  const hashes = JSON.parse(await readFile(new URL('audio-hashes.json', root)));
  assert.equal(manifest.entries.length, 145);
  assert.equal(manifest.prelude_entry_count, 4);
  assert.equal(manifest.mantra_entry_count, 141);
  assert.equal(Object.keys(hashes).length, 145);
  const prelude = manifest.entries.slice(0, 4);
  const mantra = manifest.entries.slice(4);
  assert.deepEqual(prelude.map(e => e.order), [1001, 1002, 1003, 1004]);
  assert.deepEqual(prelude.map(e => e.chunk_id), ['S0-P00-A-N01', 'S0-P00-A-N02', 'S0-P00-A-N03', 'S0-P00-A-N04']);
  assert.deepEqual(prelude.map(e => e.audio_file), ['audio/pre-01.m4a', 'audio/pre-02.m4a', 'audio/pre-03.m4a', 'audio/pre-04.m4a']);
  assert.ok(prelude.every(e => e.section === '前言' && e.listening_review_status === 'user_supplied_clip'));
  assert.match(prelude[0].text, /^南无楞严会上佛菩萨\(三称\) 妙湛总持不动尊.*誓不于此取泥洹.*烁迦罗心无动转$/);
  assert.match(prelude[1].text, /^南无常住十方佛.*南无金刚藏菩萨$/);
  assert.match(prelude[2].text, /^尔时世尊.*十恒河沙$/);
  assert.match(prelude[3].text, /^金刚密迹.*宣说神咒$/);
  for (const entry of prelude) {
    assert.equal(createHash('sha256').update(await readFile(new URL(entry.audio_file, root))).digest('hex'), hashes[entry.audio_file]);
  }

  assert.equal(mantra.filter(entry => entry.timing_review_flags.length).length, 18);
  assert.equal(manifest.text_review.resolved_chunk_ids.length, 13);
  for (const [i, entry] of mantra.entries()) {
    assert.equal(entry.order, i + 1);
    assert.equal(entry.listening_review_status, entry.order >= 140 ? 'user_listening_approved' : 'not_human_reviewed');
    if (entry.order >= 140) {
      assert.deepEqual(entry.timing_review_flags, []);
      assert.equal(entry.listening_approval.approved_audio_sha256[String(entry.order)], hashes[entry.audio_file]);
    }
    assert.equal(entry.text_review_required, false);
    assert.ok(!entry.text.includes('？'));
    assert.equal(createHash('sha256').update(await readFile(new URL(entry.audio_file, root))).digest('hex'), hashes[entry.audio_file]);
  }
  const text = mantra.map(entry => entry.text).join('\n');
  for (const correction of ['鞞弊', '突悉乏', '昕', '乂耆唎', '宅祛革']) assert.ok(text.replaceAll(' ', '').includes(correction), correction);
  assert.ok(!text.includes('宅祛草'));
  assert.equal(mantra.find(entry => entry.chunk_id === 'S2-P09-A-N04').text, '虎昕 都卢雍 波啰瑟地耶 三般叉 擎羯啰');
  const chunk118 = mantra.find(entry => entry.chunk_id === 'S5-P19-A-N04');
  assert.equal(chunk118.order, 118);
  assert.equal(chunk118.text, '阿播萨摩啰 揭啰诃 宅祛革 茶耆尼 揭啰诃 唎佛帝 揭啰诃');
  assert.equal(chunk118.pinyin, 'e bo sa mo la  jie la he  zhai que ge  cha qi ni  jie la he  li fo di  jie la he');
  for (const entry of manifest.entries) {
    assert.ok(typeof entry.pinyin === 'string' && entry.pinyin.trim().length > 0, `missing pinyin ${entry.chunk_id}`);
    assert.ok(typeof entry.fanyin === 'string' && entry.fanyin.trim().length > 0, `missing fanyin ${entry.chunk_id}`);
    assert.ok(typeof entry.meaning === 'string' && entry.meaning.trim().length > 0, `missing meaning ${entry.chunk_id}`);
    const tGroups = entry.text.split(' ');
    const pGroups = entry.pinyin.split('  ');
    assert.equal(pGroups.length, tGroups.length, `group mismatch ${entry.chunk_id}`);
    for (let g = 0; g < tGroups.length; g++) {
      const hzCount = (tGroups[g].match(/[\u4e00-\u9fff]/g) || []).length;
      const pyCount = (pGroups[g].match(/[a-zü]+/g) || []).length;
      assert.equal(pyCount, hzCount, `syllable mismatch ${entry.chunk_id} group ${g}`);
    }
  }
  assert.match(prelude[0].pinyin, /^na mo leng yan hui shang fo pu sa \(san cheng\).*shuo jia luo xin wu dong zhuan$/);
  assert.match(prelude[1].pinyin, /na mo shi jia mou ni fo.*na mo jin gang zang pu sa$/);
  assert.match(mantra[0].pinyin, /^na mo sa dan tuo  su qie duo ye  e la he di  san miao san pu tuo xie$/);
  assert.match(mantra[1].pinyin, /^\(na mo\) sa dan tuo  fo tuo ju zhi shai ni shan$/);
  assert.match(mantra[2].pinyin, /bo tuo bo di  sa duo pi bi/);
  assert.match(mantra[4].pinyin, /^na mo lu ji e luo han duo nan$/);
  assert.match(mantra.find(e => e.chunk_id === 'S2-P09-A-N04').pinyin, /^hu xin  du lu yong/);
  assert.match(mantra[140].pinyin, /suo po he$/);
});

test('user boundary adjustments transfer requested durations without altering outer coverage', () => {
  const byOrder = new Map(manifest.entries.map(entry => [entry.order, entry]));
  for (const [left, right, start, oldBoundary, boundary, end, shift] of [
    [28, 29, 181.245, 185.795, 185.495, 190.515, -0.3],
    [52, 53, 300.565, 304.07, 303.57, 307.745, -0.5],
    [70, 71, 400.915, 406.12, 405.12, 409.575, -1],
    [100, 101, 570.295, 575.555, 576.155, 581.235, 0.6],
    [140, 141, 746.725, 751.58, 751.08, 756.947312, -0.5],
  ]) {
    const a = byOrder.get(left), b = byOrder.get(right);
    assert.equal(a.source_start_seconds, start);
    assert.equal(a.source_end_seconds, boundary);
    assert.equal(b.source_start_seconds, boundary);
    assert.equal(b.source_end_seconds, end);
    assert.equal(a.duration_seconds, Number((oldBoundary - start + shift).toFixed(6)));
    assert.equal(b.duration_seconds, Number((end - oldBoundary - shift).toFixed(6)));
    assert.equal(a.end_boundary_adjustment.previous_seconds, oldBoundary);
    assert.equal(b.start_boundary_adjustment.shift_seconds, shift);
  }
});

test('project-subpath browser: focus, resize, repeats, persistence and offline audio', { timeout: 180000 }, async () => {
  const types = { html: 'text/html', css: 'text/css', mjs: 'text/javascript', js: 'text/javascript',
    json: 'application/json', webmanifest: 'application/manifest+json', svg: 'image/svg+xml', png: 'image/png', m4a: 'audio/mp4' };
  const audioRequests = [];
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (!path.startsWith('/lengyanjing-app/')) { res.writeHead(404).end(); return; }
    const relative = path.slice('/lengyanjing-app/'.length) || 'index.html';
    if (relative.endsWith('.m4a')) audioRequests.push(relative);
    if (relative === 'migration-seed.html') { res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Migration test</title><link rel="icon" href="./icon.svg">'); return; }
    const file = new URL(relative, root);
    if (!file.href.startsWith(root.href)) { res.writeHead(403).end(); return; }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': types[relative.split('.').at(-1)] || 'application/octet-stream' });
      res.end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = `http://127.0.0.1:${server.address().port}/lengyanjing-app/`;
  let browser;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('response', response => { if (response.status() === 404) errors.push(`404 ${response.url()}`); });
    await page.goto(address);
    await page.locator('.entry').last().waitFor();
    assert.equal(await page.locator('.entry').count(), 145);
    assert.equal(await page.locator('.entry-prelude').count(), 4);
    assert.deepEqual(await page.locator('.entry-prelude .entry-no').allTextContents(), ['前1', '前2', '前3', '前4']);
    assert.match(await page.locator('.page-title').first().textContent(), /^前言 · 开经仪轨与放光宣咒经文$/);
    await page.locator('#section').selectOption('前言');
    assert.equal(await page.locator('.entry').count(), 4);
    assert.equal(await page.locator('#visible-count').textContent(), '4 / 145 段');
    await page.locator('#section').selectOption('');
    assert.equal(await page.locator('.entry').count(), 145);
    const reviewWarnings = /时界待复核|未人工试听|试听批准|复核状态|全文校勘/;
    assert.equal(await page.locator('.flag, #review-summary, #review-details').count(), 0);
    assert.doesNotMatch(await page.locator('body').innerText(), reviewWarnings);

    // Default toggle state: only 咒文 ON
    assert.equal(await page.locator('.layer-bar [data-layer="showSutra"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('.layer-bar [data-layer="showPinyin"]').getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('.layer-bar [data-layer="showFanyin"]').getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('.layer-bar [data-layer="showMeaning"]').getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('#entry-1001 ruby.ruby-char').count(), 0);
    assert.equal(await page.locator('#entry-1 ruby.ruby-char').count(), 0);
    assert.equal(await page.locator('#entry-1 .entry-fanyin').count(), 0);
    assert.equal(await page.locator('#entry-1 .entry-meaning').count(), 0);

    // Last-toggle guard prevents turning off 咒文 when it is the only active layer
    await page.locator('.layer-bar [data-layer="showSutra"]').click();
    assert.equal(await page.locator('.layer-bar [data-layer="showSutra"]').getAttribute('aria-pressed'), 'true');
    assert.match(await page.locator('#notice').textContent(), /至少保留一项显示内容/);

    // Toggle combinations in Browse view: 咒文+拼音 (ruby), 仅拼音, and all 4 layers ON across both prelude and mantra
    await page.locator('.layer-bar [data-layer="showPinyin"]').click();
    assert.ok(await page.locator('#entry-1001 ruby.ruby-char').count() > 100);
    assert.ok(await page.locator('#entry-1 ruby.ruby-char').count() > 10);
    await page.locator('.layer-bar [data-layer="showSutra"]').click();
    assert.equal(await page.locator('#entry-1001 .entry-pinyin-only').count(), 1);
    assert.equal(await page.locator('#entry-1 .entry-pinyin-only').count(), 1);
    await page.locator('.layer-bar [data-layer="showSutra"]').click();
    await page.locator('.layer-bar [data-layer="showFanyin"]').click();
    await page.locator('.layer-bar [data-layer="showMeaning"]').click();
    assert.equal(await page.locator('#entry-1001 .entry-fanyin').count(), 1);
    assert.equal(await page.locator('#entry-1001 .entry-meaning').count(), 1);
    assert.equal(await page.locator('#entry-1 .entry-fanyin').count(), 1);
    assert.equal(await page.locator('#entry-1 .entry-meaning').count(), 1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);

    // Restore default 咒文-only before continuing standard playback/focus checks (prelude #1001 + mantra #3)
    await page.locator('.layer-bar [data-layer="showPinyin"]').click();
    await page.locator('.layer-bar [data-layer="showFanyin"]').click();
    await page.locator('.layer-bar [data-layer="showMeaning"]').click();

    // Verify per-verse Favourite button sits directly on top of Checkbox, filters __fav__, and supports 选中重点 / 清空所选
    const starVsCheck = await page.evaluate(() => {
      const star = document.querySelector('#entry-3 .entry-fav').getBoundingClientRect();
      const check = document.querySelector('#entry-3 .entry-check input').getBoundingClientRect();
      return { starBottom: star.bottom, checkTop: check.top, centerDelta: Math.abs((star.left + star.width / 2) - (check.left + check.width / 2)) };
    });
    assert.ok(starVsCheck.starBottom <= starVsCheck.checkTop + 2, JSON.stringify(starVsCheck));
    assert.ok(starVsCheck.centerDelta < 4, JSON.stringify(starVsCheck));

    await page.locator('#section').selectOption('__fav__');
    assert.equal(await page.locator('.entry').count(), 0);
    assert.match(await page.locator('#entries').textContent(), /尚未标记重点段落/);
    await page.locator('#section').selectOption('');

    // Star verse #3 as a mistake/attention verse; selection checkbox stays unchanged until 选中重点
    await page.locator('#entry-3 .entry-fav').click();
    assert.equal(await page.locator('#entry-3 .entry-fav').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#entry-3 .fav-badge').isVisible(), true);
    assert.equal(await page.locator('#selection-total').textContent(), '已选 1 段');
    await page.locator('#section').selectOption('__fav__');
    assert.equal(await page.locator('.entry').count(), 1);
    assert.equal(await page.locator('.entry').first().getAttribute('id'), 'entry-3');
    await page.locator('#section').selectOption('');

    await page.locator('#select-favs').click();
    assert.equal(await page.locator('#selection-total').textContent(), '已选 1 段');
    assert.equal(await page.locator('#entry-3 .entry-check input').isChecked(), true);
    // 清空所选 clears checkboxes ONLY, never favorites
    await page.locator('#clear').click();
    assert.equal(await page.locator('#selection-total').textContent(), '已选 0 段');
    assert.equal(await page.locator('#entry-3 .entry-fav').getAttribute('aria-pressed'), 'true');

    // Re-select prelude #1001 + starred mantra #3 for Focus Reading & Player Bar attention verification
    await page.locator('#entry-1001 .entry-check input').check();
    await page.getByLabel('选择第 3 段，左侧编号 3', { exact: true }).check();
    assert.equal(await page.locator('#selection-total').textContent(), '已选 2 段');
    await page.getByLabel('保存当前所选', { exact: true }).fill('测试温习');
    await page.getByRole('button', { name: '保存', exact: true }).click();
    assert.equal(await page.locator('#selection-total').textContent(), '已选 2 段');
    await page.getByRole('button', { name: '播放所选', exact: true }).click();
    await page.waitForFunction(() => !document.getElementById('audio').paused);
    assert.equal(await page.locator('#focus-view').isVisible(), true);
    assert.doesNotMatch(await page.locator('#focus-view').innerText(), reviewWarnings);
    assert.equal(await page.locator('.focus-entry').count(), 2);
    assert.equal(await page.locator('.focus-entry.current').getAttribute('data-id'), '1001');
    assert.match(await page.locator('audio').getAttribute('src'), /pre-01\.m4a$/);
    // Upcoming verse #3 in Focus View already shows ★ 重点留意 callout before becoming current
    assert.equal(await page.locator('.focus-entry[data-id="1001"] .fav-callout').isVisible(), false);
    assert.equal(await page.locator('.focus-entry[data-id="3"]').evaluate(el => el.classList.contains('is-fav')), true);
    assert.equal(await page.locator('.focus-entry[data-id="3"] .fav-callout').isVisible(), true);
    // Live toggling star inside Focus View on #1001 updates #player-label without interrupting audio
    await page.locator('.focus-entry[data-id="1001"] .focus-fav').click();
    assert.match(await page.locator('#player-label').textContent(), /^★ 重点留意 · 前言/);
    assert.equal(await page.evaluate(() => document.getElementById('audio').paused), false);
    await page.locator('.focus-entry[data-id="1001"] .focus-fav').click();
    assert.doesNotMatch(await page.locator('#player-label').textContent(), /^★ 重点留意/);
    await page.getByRole('button', { name: '放大经文字号' }).click();
    assert.equal(await page.locator('#focus-font').textContent(), '30');
    const firstAudio = await page.locator('audio').getAttribute('src');
    // Live toggling inside Focus Reading must not interrupt audio playback
    await page.locator('#focus-view [data-layer="showPinyin"]').click();
    await page.locator('#focus-view [data-layer="showMeaning"]').click();
    assert.ok(await page.locator('.focus-entry.current ruby.ruby-char').count() > 10);
    assert.equal(await page.locator('.focus-entry.current .entry-meaning').count(), 1);
    assert.equal(await page.evaluate(() => document.getElementById('audio').paused), false);
    await page.locator('#focus-view [data-layer="showPinyin"]').click();
    await page.locator('#focus-view [data-layer="showMeaning"]').click();
    await page.setViewportSize({ width: 844, height: 390 });
    assert.equal(await page.locator('audio').getAttribute('src'), firstAudio);
    assert.equal(await page.locator('#selection-total').textContent(), '已选 2 段');
    assert.equal(await page.locator('#focus-font').textContent(), '30');
    const geometry = await page.evaluate(() => {
      const focus = document.querySelector('#focus-scroll').getBoundingClientRect();
      const player = document.querySelector('.player').getBoundingClientRect();
      return { bottom: focus.bottom, top: player.top, height: focus.height, overflow: document.documentElement.scrollWidth > innerWidth };
    });
    assert.ok(geometry.height > 100, JSON.stringify(geometry));
    assert.ok(geometry.bottom <= geometry.top + 1, JSON.stringify(geometry));
    assert.equal(geometry.overflow, false);
    await page.getByRole('button', { name: '返回选段', exact: true }).click();
    assert.equal(await page.locator('#focus-view').isVisible(), false);
    assert.equal(await page.evaluate(() => document.getElementById('audio').paused), false);
    await page.getByRole('button', { name: '暂停', exact: true }).click();
    assert.equal(await page.evaluate(() => document.getElementById('audio').paused), true);
    await page.getByRole('button', { name: '继续', exact: true }).click();
    await page.getByRole('button', { name: '下一段', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('audio').src.endsWith('003.m4a'));
    assert.equal(await page.locator('.entry.current').getAttribute('data-id'), '3');
    assert.match(await page.locator('#player-label').textContent(), /^★ 重点留意 · 第一会/);
    // Toggling .entry-fav in Browse view while playing must NOT pause or reset audio playback
    await page.locator('#entry-1 .entry-fav').click();
    assert.equal(await page.evaluate(() => document.getElementById('audio').paused), false);
    assert.equal(await page.locator('#entry-1 .entry-fav').getAttribute('aria-pressed'), 'true');
    await page.locator('#entry-1 .entry-fav').click();
    await page.getByRole('button', { name: '停止', exact: true }).click();
    await page.reload();
    await page.locator('.entry').last().waitFor();
    assert.equal(await page.locator('#selection-total').textContent(), '已选 2 段');
    assert.equal(await page.locator('#entry-3 .entry-fav').getAttribute('aria-pressed'), 'true');
    assert.ok((await page.locator('#saved-sets').textContent()).includes('测试温习'));

    // Legacy localStorage migration (without the 4 show* booleans or favorites) + JSON Export/Import round-trip
    await page.evaluate(() => {
      localStorage.setItem('lengyan-practice-v1', JSON.stringify({
        settings: { mode: 'once', count: 3, gap: 1, speed: 0.95, font: 30 },
        selected: [1, 3],
        sets: [{ name: '测试温习', ids: [1, 3] }],
      }));
    });
    await page.reload();
    await page.locator('.entry').last().waitFor();
    assert.equal(await page.locator('#selection-total').textContent(), '已选 2 段');
    assert.equal(await page.locator('#entry-3 .entry-fav').getAttribute('aria-pressed'), 'false');
    await page.locator('#entry-3 .entry-fav').click();
    assert.equal(await page.locator('.layer-bar [data-layer="showSutra"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('.layer-bar [data-layer="showPinyin"]').getAttribute('aria-pressed'), 'false');

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-backup').click(),
    ]);
    assert.match(download.suggestedFilename(), /^lengyan-backup-\d{8}\.json$/);
    const exportedText = await new Response(await download.createReadStream()).text();
    const exportedJson = JSON.parse(exportedText);
    assert.equal(exportedJson.schema, 'lengyan_backup_v1');
    assert.deepEqual(exportedJson.selected, ['S1-P01-A-N01', 'S1-P01-A-N03']);
    assert.deepEqual(exportedJson.favorites, ['S1-P01-A-N03']);

    // Import in merge mode adds new set and unions favorites while keeping existing '测试温习'
    const mergePayload = JSON.stringify({
      schema: 'lengyan_backup_v1',
      schemaVersion: 1,
      exportedAt: '2026-04-19T00:00:00.000Z',
      selected: ['S1-P01-A-N05'],
      favorites: ['S1-P01-A-N05'],
      settings: { mode: 'once', repeat: 2, speed: 1, gap: 0, fontSize: 26, showSutra: true, showPinyin: true, showFanyin: false, showMeaning: true },
      sets: { '导入晚课': { selected: ['S1-P01-A-N05'], showSutra: true, showPinyin: true, showFanyin: false, showMeaning: true } },
    });
    await page.locator('#import-mode').selectOption('merge');
    await page.locator('#import-file').setInputFiles({ name: 'merge.json', mimeType: 'application/json', buffer: Buffer.from(mergePayload, 'utf8') });
    await page.waitForFunction(() => document.getElementById('saved-sets').options.length === 3);
    assert.equal(await page.locator('#selection-total').textContent(), '已选 2 段');
    assert.equal(await page.locator('#entry-3 .entry-fav').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#entry-5 .entry-fav').getAttribute('aria-pressed'), 'true');

    // Import in replace mode replaces selected, favorites, settings, and sets, then restore original exported backup
    await page.locator('#import-mode').selectOption('replace');
    await page.locator('#import-file').setInputFiles({ name: 'replace.json', mimeType: 'application/json', buffer: Buffer.from(mergePayload, 'utf8') });
    await page.waitForFunction(() => document.getElementById('selection-total').textContent === '已选 1 段');
    assert.equal(await page.locator('#entry-3 .entry-fav').getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('#entry-5 .entry-fav').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('.layer-bar [data-layer="showPinyin"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('.layer-bar [data-layer="showMeaning"]').getAttribute('aria-pressed'), 'true');

    await page.locator('#import-file').setInputFiles({ name: 'restore.json', mimeType: 'application/json', buffer: Buffer.from(exportedText, 'utf8') });
    await page.waitForFunction(() => document.getElementById('selection-total').textContent === '已选 2 段');
    assert.equal(await page.locator('#entry-3 .entry-fav').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#entry-5 .entry-fav').getAttribute('aria-pressed'), 'false');
    await page.locator('#mode').selectOption('each');
    await page.locator('#count').fill('2');
    await page.locator('#count').press('Tab');
    await page.locator('#gap').fill('0');
    await page.locator('#gap').press('Tab');
    await page.getByRole('button', { name: '播放所选', exact: true }).click();
    await page.waitForFunction(() => {
      const audio = document.getElementById('audio');
      return !audio.paused && Number.isFinite(audio.duration);
    });
    // Seeking to the real end exercises the browser's ended event and real queue integration.
    await page.evaluate(() => { const audio = document.getElementById('audio'); audio.currentTime = audio.duration - 0.05; });
    await page.waitForFunction(() => document.getElementById('play-status').textContent.includes('第 2 / 2 遍'));
    await page.getByRole('button', { name: '停止', exact: true }).click();
    await page.getByRole('button', { name: '返回选段', exact: true }).click();
    for (const chip of ['showPinyin', 'showFanyin', 'showMeaning']) {
      await page.locator(`.layer-bar [data-layer="${chip}"]`).click();
    }
    for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 320, height: 568 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
      await page.setViewportSize(viewport);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `all-4-layers ${JSON.stringify(viewport)}`);
    }
    for (const chip of ['showPinyin', 'showFanyin', 'showMeaning']) {
      await page.locator(`.layer-bar [data-layer="${chip}"]`).click();
    }
    await page.setViewportSize({ width: 320, height: 568 });
    const longest = manifest.entries.reduce((a, b) => a.text.length > b.text.length ? a : b);
    await page.locator(`#entry-${longest.order} .entry-play`).click();
    await page.waitForFunction(() => {
      const audio = document.getElementById('audio');
      return !audio.paused && Number.isFinite(audio.duration);
    });
    for (let i = 0; i < 6; i++) await page.getByRole('button', { name: '放大经文字号' }).click();
    await page.evaluate(() => { const audio = document.getElementById('audio'); audio.currentTime = audio.duration / 2; });
    await page.waitForFunction(() => {
      const paragraph = document.querySelector('.focus-entry.current');
      const scroller = document.getElementById('focus-scroll');
      const audio = document.getElementById('audio');
      const target = paragraph.offsetTop + (paragraph.offsetHeight - scroller.clientHeight) * audio.currentTime / audio.duration;
      return paragraph.offsetHeight > scroller.clientHeight && Math.abs(scroller.scrollTop - target) < 10;
    });
    await page.getByRole('button', { name: '停止', exact: true }).click();
    await page.getByRole('button', { name: '返回选段', exact: true }).click();
    await page.getByRole('button', { name: /离线与使用说明/ }).click();
    assert.doesNotMatch(await page.locator('#help').innerText(), reviewWarnings);
    assert.match(await page.locator('#help').innerText(), /无法保证 iPhone 锁屏/);
    await page.getByRole('button', { name: '下载 / 检查全部离线音频' }).waitFor({ state: 'visible' });
    await page.getByRole('button', { name: '下载 / 检查全部离线音频' }).click();
    await page.waitForFunction(() => document.getElementById('offline-status').textContent.includes('145 / 145'), { timeout: 60000 });
    await context.setOffline(true);
    await page.reload();
    await page.locator('.entry').last().waitFor();
    const offline = await page.evaluate(async () => {
      const pre = await fetch('./audio/pre-01.m4a', { headers: { Range: 'bytes=0-99' } });
      const response = await fetch('./audio/141.m4a', { headers: { Range: 'bytes=0-99' } });
      return {
        preStatus: pre.status,
        preSize: (await pre.arrayBuffer()).byteLength,
        status: response.status,
        size: (await response.arrayBuffer()).byteLength,
        range: response.headers.get('Content-Range'),
      };
    });
    assert.equal(offline.preStatus, 206);
    assert.equal(offline.preSize, 100);
    assert.equal(offline.status, 206);
    assert.equal(offline.size, 100);
    assert.match(offline.range, /^bytes 0-99\/\d+$/);
    await page.getByRole('button', { name: '播放所选', exact: true }).click();
    await page.waitForFunction(() => !document.getElementById('audio').paused && document.getElementById('audio').currentTime > 0);
    await page.getByRole('button', { name: '停止', exact: true }).click();
    await context.setOffline(false);
    // All supported upgrade routes (v1..v5 -> v6) must retain existing mantra downloads,
    // fetch the 4 new prelude clips, and replace only the mantra clips changed since that version.
    const preludeIDs = ['pre-01', 'pre-02', 'pre-03', 'pre-04'];
    for (const version of ['v1', 'v2', 'v3', 'v4', 'v5']) {
    await page.goto(`${address}migration-seed.html`);
    const changedIDs = version === 'v5' ? [] :
      version === 'v1' ? ['028', '029', '052', '053', '070', '071', '100', '101', '140', '141'] :
      version === 'v2' ? ['028', '029', '140', '141'] : ['140', '141'];
    await page.evaluate(async ({ version, changedIDs, preludeIDs }) => {
      const old = await caches.open(`lengyan-audio-${version}`);
      const current = await caches.open('lengyan-audio-v6');
      for (const request of await current.keys()) {
        if (preludeIDs.some(id => request.url.endsWith(`/${id}.m4a`))) continue;
        await old.put(request, await current.match(request));
      }
      for (const id of changedIDs) await old.put(new URL(`audio/${id}.m4a`, location.href), new Response('stale-audio'));
      await caches.delete('lengyan-audio-v6');
      for (const registration of await navigator.serviceWorker.getRegistrations()) await registration.unregister();
    }, { version, changedIDs, preludeIDs });
    audioRequests.length = 0;
    await page.goto(address);
    await page.locator('.entry').last().waitFor();
    await page.waitForFunction(() => document.getElementById('offline-status').textContent.includes('已缓存 145 / 145'));
    const migrated = await page.evaluate(async () => {
      const cache = await caches.open('lengyan-audio-v6');
      const hashes = {};
      for (const id of ['pre-01', 'pre-02', 'pre-03', 'pre-04', '028', '029', '052', '053', '070', '071', '100', '101', '140', '141', '001']) {
        const response = await cache.match(new URL(`audio/${id}.m4a`, location.href));
        if (!response) throw new Error(`Missing ${id}: ${JSON.stringify((await cache.keys()).map(request => request.url))}; location=${location.href}`);
        hashes[`audio/${id}.m4a`] = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await response.arrayBuffer()))).map(n => n.toString(16).padStart(2, '0')).join('');
      }
      return hashes;
    });
    const expected = JSON.parse(await readFile(new URL('audio-hashes.json', root)));
    for (const [file, hash] of Object.entries(migrated)) assert.equal(hash, expected[file], file);
    assert.deepEqual([...new Set(audioRequests)].sort(), [...preludeIDs, ...changedIDs].map(id => `audio/${id}.m4a`).sort(), `${version} migration downloads`);
    for (const name of await page.evaluate(() => caches.keys())) {
      if (name.startsWith('lengyan-audio-') && name !== 'lengyan-audio-v6') await page.evaluate(n => caches.delete(n), name);
    }
    }
    assert.deepEqual(errors, []);
    console.log('Verified 320/390 portrait, 844×390 landscape, 768/1440 layouts; 4 prelude + 141 mantra focus + font + resize + repeats + saved sets + 145 offline clips + Range + offline playback; no browser errors.');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('stale lengyan-shell-v6 service worker auto-upgrades to v10 and surfaces top 4 toggles + prelude without manual cache clear', { timeout: 60000 }, async () => {
  const types = { html: 'text/html', css: 'text/css', mjs: 'text/javascript', js: 'text/javascript',
    json: 'application/json', webmanifest: 'application/manifest+json', svg: 'image/svg+xml', png: 'image/png', m4a: 'audio/mp4' };
  let serveV6 = true;
  const v6Html = `<!doctype html><html lang="zh-Hans"><head><meta charset="utf-8"><link rel="icon" href="./icon.svg"><title>v6 stale</title></head><body><h1 id="legacy-v6">旧版缓存页面</h1><script type="module">await navigator.serviceWorker.register('./sw.js');</script></body></html>`;
  const v6Sw = `const SHELL_CACHE = 'lengyan-shell-v6';
const ROOT = new URL('./', self.location.href);
const SHELL = ['./', 'index.html', 'icon.svg'].map(p => new URL(p, ROOT).href);
self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL_CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))));
});
self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== ROOT.origin || !url.pathname.startsWith(ROOT.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(SHELL_CACHE);
    const cached = await cache.match(event.request.url);
    return cached || fetch(event.request);
  })());
});`;

  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (!path.startsWith('/lengyanjing-app/')) { res.writeHead(404).end(); return; }
    const relative = path.slice('/lengyanjing-app/'.length) || 'index.html';
    if (serveV6 && (relative === 'index.html' || relative === '')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(v6Html);
      return;
    }
    if (serveV6 && relative === 'sw.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(v6Sw);
      return;
    }
    const file = new URL(relative, root);
    if (!file.href.startsWith(root.href)) { res.writeHead(403).end(); return; }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': types[relative.split('.').at(-1)] || 'application/octet-stream' });
      res.end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = `http://127.0.0.1:${server.address().port}/lengyanjing-app/`;
  let browser;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });

    // Step 1: Returning user previously visited v6 and is actively controlled by lengyan-shell-v6
    await page.goto(address);
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await page.evaluate(() => {
      localStorage.setItem('lengyan-practice-v1', JSON.stringify({
        settings: { mode: 'loop', count: 5, gap: 1, speed: 0.9, font: 30 },
        selected: [2, 5],
        sets: [{ name: '旧版早课', ids: [2, 5] }],
      }));
    });
    assert.equal(await page.locator('.layer-chip').count(), 0);
    assert.deepEqual(await page.evaluate(() => caches.keys()), ['lengyan-shell-v6']);

    // Step 2: v8 deploys on server; user navigates once WITHOUT clearing cache or unregistering SW
    serveV6 = false;
    await page.goto(address);
    await page.locator('.practice-layers .layer-chip').first().waitFor({ state: 'visible', timeout: 15000 });
    await page.locator('.entry').last().waitFor({ timeout: 15000 });

    // Step 3: Verify v10 auto-activated, purged lengyan-shell-v6, preserved localStorage, and displays all 4 chips + 4 prelude cards
    const cacheNames = await page.evaluate(() => caches.keys());
    assert.ok(cacheNames.includes('lengyan-shell-v10'), JSON.stringify(cacheNames));
    assert.ok(!cacheNames.includes('lengyan-shell-v6'), JSON.stringify(cacheNames));
    assert.equal(await page.locator('.entry-prelude').count(), 4);
    assert.equal(await page.locator('#selection-total').textContent(), '已选 2 段');
    assert.ok((await page.locator('#saved-sets').textContent()).includes('旧版早课'));

    const topChipsBox = await page.locator('.practice-layers').boundingBox();
    assert.ok(topChipsBox && topChipsBox.y >= 0 && topChipsBox.y + topChipsBox.height < 680, JSON.stringify(topChipsBox));
    assert.deepEqual(
      await page.locator('.practice-layers .layer-chip').allTextContents(),
      ['咒文', '拼音', '梵音', '释义'],
    );

    // Clicking top practice-layers chip syncs both reading layer-bar and focus-view subbar
    await page.locator('.practice-layers [data-layer="showPinyin"]').click();
    assert.equal(await page.locator('.practice-layers [data-layer="showPinyin"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('.layer-bar [data-layer="showPinyin"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#focus-view [data-layer="showPinyin"]').getAttribute('aria-pressed'), 'true');
    assert.ok(await page.locator('#entry-1 ruby.ruby-char').count() > 10);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
