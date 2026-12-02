import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';

const root = new URL('../docs/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('content.json', root)));

test('all 141 audio mappings match verified hashes and preserve review metadata', async () => {
  const hashes = JSON.parse(await readFile(new URL('audio-hashes.json', root)));
  assert.equal(manifest.entries.length, 141);
  assert.equal(Object.keys(hashes).length, 141);
  assert.equal(manifest.entries.filter(entry => entry.timing_review_flags.length).length, 18);
  assert.equal(manifest.text_review.resolved_chunk_ids.length, 13);
  for (const [i, entry] of manifest.entries.entries()) {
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
  const text = manifest.entries.map(entry => entry.text).join('\n');
  for (const correction of ['鞞弊', '突悉乏', '昕', '乂耆唎']) assert.ok(text.replaceAll(' ', '').includes(correction), correction);
  assert.equal(manifest.entries.find(entry => entry.chunk_id === 'S2-P09-A-N04').text, '虎昕 都卢雍 波啰瑟地耶 三般叉 擎羯啰');
});

test('user boundary adjustments transfer requested durations without altering outer coverage', () => {
  for (const [left, right, start, oldBoundary, boundary, end, shift] of [
    [28, 29, 181.245, 185.795, 185.495, 190.515, -0.3],
    [52, 53, 300.565, 304.07, 303.57, 307.745, -0.5],
    [70, 71, 400.915, 406.12, 405.12, 409.575, -1],
    [100, 101, 570.295, 575.555, 576.155, 581.235, 0.6],
    [140, 141, 746.725, 751.58, 751.08, 756.947312, -0.5],
  ]) {
    const a = manifest.entries[left - 1], b = manifest.entries[right - 1];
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
    await page.goto(address);
    await page.locator('.entry').last().waitFor();
    assert.equal(await page.locator('.entry').count(), 141);
    const reviewWarnings = /时界待复核|未人工试听|试听批准|复核状态|全文校勘/;
    assert.equal(await page.locator('.flag, #review-summary, #review-details').count(), 0);
    assert.doesNotMatch(await page.locator('body').innerText(), reviewWarnings);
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
    assert.equal(await page.locator('.focus-entry.current').getAttribute('data-id'), '1');
    await page.getByRole('button', { name: '放大经文字号' }).click();
    assert.equal(await page.locator('#focus-font').textContent(), '30');
    const firstAudio = await page.locator('audio').getAttribute('src');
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
    await page.getByRole('button', { name: '停止', exact: true }).click();
    await page.reload();
    await page.locator('.entry').last().waitFor();
    assert.equal(await page.locator('#selection-total').textContent(), '已选 2 段');
    assert.ok((await page.locator('#saved-sets').textContent()).includes('测试温习'));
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
    for (const viewport of [{ width: 320, height: 568 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
      await page.setViewportSize(viewport);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, JSON.stringify(viewport));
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
    await page.waitForFunction(() => document.getElementById('offline-status').textContent.includes('141 / 141'), { timeout: 60000 });
    await context.setOffline(true);
    await page.reload();
    await page.locator('.entry').last().waitFor();
    const offline = await page.evaluate(async () => {
      const response = await fetch('./audio/141.m4a', { headers: { Range: 'bytes=0-99' } });
      return { status: response.status, size: (await response.arrayBuffer()).byteLength, range: response.headers.get('Content-Range') };
    });
    assert.equal(offline.status, 206);
    assert.equal(offline.size, 100);
    assert.match(offline.range, /^bytes 0-99\/\d+$/);
    await page.getByRole('button', { name: '播放所选', exact: true }).click();
    await page.waitForFunction(() => !document.getElementById('audio').paused && document.getElementById('audio').currentTime > 0);
    await page.getByRole('button', { name: '停止', exact: true }).click();
    await context.setOffline(false);
    // All supported upgrade routes must retain downloads and replace only the
    // clips changed since that version, not merely rename caches.
    for (const version of ['v1', 'v2', 'v3', 'v4']) {
    await page.goto(`${address}migration-seed.html`);
    const changedIDs = version === 'v1' ? ['028', '029', '052', '053', '070', '071', '100', '101', '140', '141'] :
      version === 'v2' ? ['028', '029', '140', '141'] : ['140', '141'];
    await page.evaluate(async ({ version, changedIDs }) => {
      const old = await caches.open(`lengyan-audio-${version}`);
      const current = await caches.open('lengyan-audio-v5');
      for (const request of await current.keys()) await old.put(request, await current.match(request));
      for (const id of changedIDs) await old.put(new URL(`audio/${id}.m4a`, location.href), new Response('stale-audio'));
      await caches.delete('lengyan-audio-v5');
      for (const registration of await navigator.serviceWorker.getRegistrations()) await registration.unregister();
    }, { version, changedIDs });
    audioRequests.length = 0;
    await page.goto(address);
    await page.locator('.entry').last().waitFor();
    await page.waitForFunction(() => document.getElementById('offline-status').textContent.includes('已缓存 141 / 141'));
    const migrated = await page.evaluate(async () => {
      const cache = await caches.open('lengyan-audio-v5');
      const hashes = {};
      for (const id of ['028', '029', '052', '053', '070', '071', '100', '101', '140', '141', '001']) {
        const response = await cache.match(new URL(`audio/${id}.m4a`, location.href));
        if (!response) throw new Error(`Missing ${id}: ${JSON.stringify((await cache.keys()).map(request => request.url))}; location=${location.href}`);
        hashes[`audio/${id}.m4a`] = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await response.arrayBuffer()))).map(n => n.toString(16).padStart(2, '0')).join('');
      }
      return hashes;
    });
    const expected = JSON.parse(await readFile(new URL('audio-hashes.json', root)));
    for (const [file, hash] of Object.entries(migrated)) assert.equal(hash, expected[file], file);
    assert.deepEqual([...new Set(audioRequests)].sort(), changedIDs.map(id => `audio/${id}.m4a`).sort(), `${version} migration downloads`);
    }
    assert.deepEqual(errors, []);
    console.log('Verified 320/390 portrait, 844×390 landscape, 768/1440 layouts; focus + font + resize + repeats + saved sets + 141 offline clips + Range + offline playback; no browser errors.');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
