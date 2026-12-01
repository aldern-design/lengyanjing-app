import { defaults, orderedSelection, nextPosition, parseSaved, GapTimer } from './core.mjs';

const $ = id => document.getElementById(id);
const audio = $('audio');
const key = 'lengyan-practice-v1';
const gapTimer = new GapTimer();
let entries = [], order = [], selected = new Set(), sets = [], settings = { ...defaults };
let queue = [], position = { index: 0, repetition: 1 }, active = false, started = false, generation = 0;
let worker = null;
const notify = message => { $('notice').textContent = message; $('focus-notice').textContent = message; };
const time = seconds => `${Math.floor((seconds || 0) / 60)}:${String(Math.floor((seconds || 0) % 60)).padStart(2, '0')}`;
const current = () => entries.find(entry => entry.order === queue[position.index]);

function persist() {
  try {
    localStorage.setItem(key, JSON.stringify({ settings, selected: [...selected], sets }));
  } catch (error) {
    notify(`无法保存练习：${error.message}。请检查浏览器储存权限。`);
  }
}

function paintSets() {
  $('saved-sets').replaceChildren(new Option('选择练习集', ''));
  sets.forEach((set, i) => $('saved-sets').add(new Option(`${set.name} · ${set.ids.length} 段`, String(i))));
}

function syncSelection() {
  $('selection-total').textContent = `已选 ${selected.size} 段`;
  $('play').disabled = !selected.size;
  for (const row of document.querySelectorAll('.entry')) {
    const checked = selected.has(Number(row.dataset.id));
    row.classList.toggle('check-selected', checked);
    row.querySelector('input').checked = checked;
  }
}

function applySettings() {
  for (const name of Object.keys(defaults)) $(name).value = settings[name];
  $('count').disabled = settings.mode !== 'each';
  $('speed-value').value = `${settings.speed}×`;
  $('font-value').value = settings.font;
  document.documentElement.style.setProperty('--font', `${settings.font}px`);
  audio.playbackRate = settings.speed;
  audio.preservesPitch = true;
  if ('webkitPreservesPitch' in audio) audio.webkitPreservesPitch = true;
}

function visibleEntries() {
  return entries.filter(entry => [
    ['section', entry.section], ['page', entry.printed_page],
    ['block', entry.block], ['number', entry.left_number],
  ].every(([id, value]) => !$(id).value || String(value) === $(id).value));
}

function renderEntries() {
  const visible = visibleEntries();
  $('visible-count').textContent = `${visible.length} / 141 段`;
  const fragment = document.createDocumentFragment();
  let pageKey = '';
  for (const entry of visible) {
    const group = `${entry.section} · 原稿第 ${entry.printed_page} 页 · ${entry.block} 区`;
    if (group !== pageKey) {
      const heading = document.createElement('h3');
      heading.className = 'page-title';
      heading.textContent = group;
      fragment.append(heading);
      pageKey = group;
    }
    const row = document.createElement('article');
    row.className = 'entry';
    row.id = `entry-${entry.order}`;
    row.dataset.id = entry.order;
    row.innerHTML = `<label class="entry-check"><input type="checkbox"></label><div><div class="entry-meta"><span class="entry-no"></span><span class="location"></span></div><p class="entry-text"></p></div><button class="entry-play" aria-label="播放此段">▷</button>`;
    row.querySelector('input').setAttribute('aria-label', `选择第 ${entry.order} 段，左侧编号 ${entry.left_number}`);
    row.querySelector('.entry-no').textContent = String(entry.order).padStart(3, '0');
    row.querySelector('.location').textContent = `左侧 ${entry.left_number} · ${entry.duration_seconds.toFixed(1)} 秒`;
    row.querySelector('.entry-text').textContent = entry.text;
    if (entry.timing_review_flags.length) {
      const flag = document.createElement('span');
      flag.className = 'flag';
      flag.textContent = '时界待复核';
      flag.title = entry.timing_review_flags.join('；');
      row.querySelector('.entry-meta').append(flag);
    }
    row.querySelector('input').addEventListener('change', event => {
      stop();
      event.target.checked ? selected.add(entry.order) : selected.delete(entry.order);
      syncSelection();
      persist();
    });
    row.querySelector('button').addEventListener('click', () => {
      stop();
      selected = new Set([entry.order]);
      syncSelection();
      persist();
      begin();
    });
    fragment.append(row);
  }
  if (!visible.length) {
    const empty = document.createElement('p');
    empty.className = 'loading';
    empty.textContent = '没有匹配段落，请调整上方筛选。已选段落仍保留。';
    fragment.append(empty);
  }
  $('entries').replaceChildren(fragment);
  $('entries').setAttribute('aria-busy', 'false');
  syncSelection();
  highlight(false);
}

function highlight(scroll = true) {
  for (const paragraph of document.querySelectorAll('.focus-entry')) {
    const isCurrent = started && Number(paragraph.dataset.id) === current()?.order;
    paragraph.classList.toggle('current', isCurrent);
    if (isCurrent) paragraph.setAttribute('aria-current', 'true');
    else paragraph.removeAttribute('aria-current');
    if (isCurrent && scroll && !$('focus-view').hidden) paragraph.scrollIntoView({ behavior: 'instant', block: 'center' });
  }
  for (const row of document.querySelectorAll('.entry.current')) {
    row.classList.remove('current');
    row.removeAttribute('aria-current');
  }
  if (!started || !current()) return;
  const row = $(`entry-${current().order}`);
  if (!row) {
    // Playback must stay visible even when the queue crosses a filter boundary.
    for (const id of ['section', 'page', 'block', 'number']) $(id).value = '';
    renderEntries();
    return highlight(scroll);
  }
  row.classList.add('current');
  row.setAttribute('aria-current', 'true');
  if (scroll && $('focus-view').hidden) row.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center' });
}

function enterFocus() {
  const ids = started ? queue : orderedSelection([...selected], order);
  if (!ids.length) return notify('请先选择要听诵的段落。');
  const fragment = document.createDocumentFragment();
  for (const id of ids) {
    const entry = entries.find(item => item.order === id);
    const article = document.createElement('article');
    article.className = 'focus-entry';
    article.dataset.id = id;
    const label = document.createElement('h3');
    label.textContent = `${entry.section} · 第 ${entry.printed_page} 页 · ${entry.block} 区 · 左侧 ${entry.left_number}${entry.timing_review_flags.length ? ' · 时界待复核' : ''}`;
    const paragraph = document.createElement('p');
    paragraph.className = 'entry-text';
    paragraph.textContent = entry.text;
    article.append(label, paragraph);
    fragment.append(article);
  }
  $('focus-scroll').replaceChildren(fragment);
  $('focus-view').hidden = false;
  document.body.classList.add('focused');
  document.querySelector('main').inert = true;
  document.querySelector('.masthead').inert = true;
  $('focus-font').value = settings.font;
  $('focus-exit').focus({ preventScroll: true });
  highlight();
}

function exitFocus() {
  $('focus-view').hidden = true;
  document.body.classList.remove('focused');
  document.querySelector('main').inert = false;
  document.querySelector('.masthead').inert = false;
  $('focus-enter').focus({ preventScroll: true });
}

function updatePlayer(message) {
  $('play').textContent = active ? '暂停' : started ? '继续' : '播放所选';
  if (message) $('play-status').textContent = message;
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = active ? 'playing' : started ? 'paused' : 'none';
}

function stop(message = '已停止') {
  generation++;
  active = false;
  started = false;
  gapTimer.cancel();
  audio.pause();
  audio.currentTime = 0;
  updatePlayer(message);
  highlight(false);
}

async function playAudio() {
  const attempt = ++generation;
  try {
    await audio.play();
    if (attempt !== generation) return;
    updatePlayer(`所选 ${position.index + 1} / ${queue.length} 段 · 第 ${position.repetition} / ${settings.mode === 'each' ? settings.count : 1} 遍${settings.mode === 'loop' ? ' · 循环中' : ''}`);
  } catch (error) {
    if (attempt !== generation) return;
    active = false;
    gapTimer.pause();
    updatePlayer('播放中断，点继续重试');
    notify(`无法播放音频：${error.message}。请检查网络或离线下载，必要时再次点击继续。`);
  }
}

function loadPosition(next) {
  position = next;
  const entry = current();
  audio.src = new URL(entry.audio_file, import.meta.url).href;
  audio.playbackRate = settings.speed;
  $('player-label').textContent = `${entry.section} · 第 ${entry.printed_page} 页 · ${entry.block} 区 · 左侧 ${entry.left_number}`;
  $('now-text').textContent = entry.text;
  $('duration').textContent = time(entry.duration_seconds);
  $('progress').value = 0;
  $('elapsed').textContent = '0:00';
  if ('mediaSession' in navigator && 'MediaMetadata' in window) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: entry.text, artist: '楞严咒记忆', album: `${entry.section} · 第 ${entry.printed_page} 页` });
  }
  highlight();
  if (active) void playAudio();
}

function begin() {
  queue = orderedSelection([...selected], order);
  if (!queue.length) return;
  active = true;
  started = true;
  enterFocus();
  loadPosition({ index: 0, repetition: 1 });
}

function pause() {
  if (!active) return;
  generation++;
  active = false;
  audio.pause();
  gapTimer.pause();
  updatePlayer(gapTimer.action ? '留白已暂停；继续时重新计时' : '已暂停');
}

function resume() {
  if (active) return;
  if (!started) return begin();
  active = true;
  if (gapTimer.action) {
    updatePlayer(`留白 ${settings.gap} 秒`);
    gapTimer.resume();
  } else {
    if (audio.error) audio.load();
    void playAudio();
  }
}

function skip(direction) {
  if (!started) return;
  const index = Math.max(0, Math.min(queue.length - 1, position.index + direction));
  generation++;
  gapTimer.cancel();
  audio.pause();
  loadPosition({ index, repetition: 1 });
  if (!active) updatePlayer('已暂停 · 点继续播放此段');
}

audio.addEventListener('ended', () => {
  if (!active) return;
  const next = nextPosition(position.index, position.repetition, queue.length, settings.mode, settings.count);
  if (!next) return stop('本次练习完成，愿有所获。');
  updatePlayer(`留白 ${settings.gap} 秒 · 随后${next.index === position.index ? '重复此段' : '进入下一段'}`);
  gapTimer.start(() => loadPosition(next), settings.gap * 1000);
});
audio.addEventListener('timeupdate', () => {
  $('elapsed').textContent = time(audio.currentTime);
  $('progress').value = audio.duration ? audio.currentTime / audio.duration : 0;
  const paragraph = document.querySelector('.focus-entry.current');
  const viewport = $('focus-scroll');
  if (paragraph && !$('focus-view').hidden && paragraph.offsetHeight > viewport.clientHeight && audio.duration) {
    const offset = paragraph.offsetTop;
    viewport.scrollTop = offset + (paragraph.offsetHeight - viewport.clientHeight) * audio.currentTime / audio.duration;
  }
});
audio.addEventListener('error', () => {
  if (!started) return;
  generation++;
  active = false;
  gapTimer.cancel();
  updatePlayer('音频载入失败');
  notify('音频载入失败。请检查网络；离线使用前需完成全部音频下载。恢复连接后可点继续重试。');
});

for (const name of Object.keys(defaults)) {
  $(name).addEventListener('input', () => {
    const value = name === 'mode' ? $(name).value : Number($(name).value);
    try {
      settings = parseSaved(JSON.stringify({ settings: { ...settings, [name]: value } }), order).settings;
    } catch (error) {
      notify(error.message);
      return;
    }
    if (['mode', 'count', 'gap'].includes(name)) stop('设置已更改，点播放开始新练习');
    applySettings();
    persist();
  });
}
$('play').addEventListener('click', () => active ? pause() : resume());
$('stop').addEventListener('click', () => stop());
$('prev').addEventListener('click', () => skip(-1));
$('next').addEventListener('click', () => skip(1));
$('focus-enter').addEventListener('click', enterFocus);
$('focus-exit').addEventListener('click', exitFocus);
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('focus-view').hidden) exitFocus(); });
for (const [id, delta] of [['font-less', -2], ['font-more', 2]]) $(id).addEventListener('click', () => {
  settings.font = Math.max(22, Math.min(42, settings.font + delta));
  applySettings();
  $('focus-font').value = settings.font;
  highlight();
  persist();
});
new ResizeObserver(([entry]) => {
  document.documentElement.style.setProperty('--player-height', `${entry.target.getBoundingClientRect().height}px`);
}).observe(document.querySelector('.player'));
for (const id of ['section', 'page', 'block', 'number']) $(id).addEventListener('change', renderEntries);
$('select-visible').addEventListener('click', () => {
  stop();
  visibleEntries().forEach(entry => selected.add(entry.order));
  syncSelection();
  persist();
});
$('clear').addEventListener('click', () => { stop(); selected.clear(); syncSelection(); persist(); });
$('save-set').addEventListener('click', () => {
  const name = $('set-name').value.trim();
  if (!name || !selected.size) return notify('请填写练习集名称，并至少选择一段。');
  if (sets.length >= 50) return notify('最多保存 50 个练习集，请先删除不再使用的练习集。');
  sets.push({ name, ids: orderedSelection([...selected], order) });
  persist();
  paintSets();
  $('set-name').value = '';
  notify(`已保存「${name}」。`);
});
$('load-set').addEventListener('click', () => {
  const set = $('saved-sets').value === '' ? null : sets[Number($('saved-sets').value)];
  if (!set) return notify('请先选择练习集。');
  stop();
  selected = new Set(set.ids);
  syncSelection();
  persist();
  notify(`已载入「${set.name}」，共 ${selected.size} 段。`);
});
$('delete-set').addEventListener('click', () => {
  if ($('saved-sets').value === '') return notify('请先选择要删除的练习集。');
  const index = Number($('saved-sets').value);
  sets.splice(index, 1);
  persist();
  paintSets();
  notify('练习集已删除。');
});
if ('mediaSession' in navigator) {
  for (const [action, handler] of Object.entries({ play: resume, pause, stop: () => stop(), previoustrack: () => skip(-1), nexttrack: () => skip(1) })) {
    try { navigator.mediaSession.setActionHandler(action, handler); }
    catch (error) { console.info(`系统媒体控制不支持 ${action}: ${error.message}`); }
  }
}
$('offline-open').addEventListener('click', () => $('help').showModal());
$('help-close').addEventListener('click', () => $('help').close());

function workerRequest(type, onProgress) {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timeout = setTimeout(() => { channel.port1.close(); reject(new Error('离线操作超时，可稍后重试；已下载音频会保留')); }, 300000);
    channel.port1.onmessage = ({ data }) => {
      if (data.type === 'progress') return onProgress?.(data);
      clearTimeout(timeout);
      channel.port1.close();
      data.type === 'error' ? reject(new Error(data.message)) : resolve(data);
    };
    worker.postMessage({ type }, [channel.port2]);
  });
}

async function setupOffline() {
  if (!('serviceWorker' in navigator) || !('caches' in window)) {
    $('download').textContent = '此浏览器不支持离线保存';
    $('offline-status').textContent = '请用 HTTPS 下的新版 Safari 或 Chrome 打开。';
    return;
  }
  try {
    const registration = await navigator.serviceWorker.register('./sw.js');
    if (!registration.active) {
      const installing = registration.installing || registration.waiting;
      if (installing) await new Promise((resolve, reject) => {
        const check = () => {
          if (installing.state === 'activated') resolve();
          if (installing.state === 'redundant') reject(new Error('离线组件安装失败'));
        };
        installing.addEventListener('statechange', check);
        check();
      });
    }
    worker = registration.active;
    if (!worker) throw new Error('离线组件尚未就绪，请刷新后重试');
    const status = await workerRequest('status');
    $('download-progress').value = status.count;
    $('offline-status').textContent = `已缓存 ${status.count} / 141 段${status.count === 141 ? '，离线准备完成。' : '，请下载后再离线使用。'}`;
    $('download').disabled = false;
    $('download').textContent = '下载 / 检查全部离线音频';
  } catch (error) {
    $('offline-status').textContent = `离线功能不可用：${error.message}`;
    $('download').textContent = '刷新页面后重试离线准备';
  }
}
$('download').addEventListener('click', async () => {
  $('download').disabled = true;
  $('offline-status').textContent = '开始下载，请保持页面打开……';
  try {
    const result = await workerRequest('download', data => {
      $('download-progress').value = data.count;
      $('offline-status').textContent = `正在缓存 ${data.count} / 141 段……`;
    });
    $('offline-status').textContent = `已缓存 ${result.count} / 141 段，离线准备完成。浏览器仍可能回收储存空间。`;
  } catch (error) {
    $('offline-status').textContent = `下载未完成：${error.message}。请检查网络及剩余空间后重试，已下载段落会保留。`;
  } finally { $('download').disabled = false; }
});

try {
  const response = await fetch('./content.json');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const manifest = await response.json();
  entries = manifest.entries;
  if (entries.length !== 141) throw new Error('资料段数不符');
  const approved = entries.filter(entry => entry.listening_review_status === 'user_listening_approved').length;
  const flagged = entries.filter(entry => entry.timing_review_flags.length).length;
  const reviewText = `${approved} 段已由用户试听批准，${entries.length - approved} 段未人工试听；${flagged} 段保留时界待复核提示。未标记不代表已经核定。`;
  $('review-summary').textContent = `文字疑点已按用户确认读法修订。${reviewText}`;
  $('review-details').textContent = reviewText;
  order = entries.map(entry => entry.order);
  selected = new Set([order[0]]);
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null) {
      const saved = parseSaved(raw, order);
      settings = saved.settings;
      selected = new Set(saved.selected);
      sets = saved.sets;
    }
  } catch (error) {
    notify(`读取已存练习失败：${error.message}。已使用初始设置；原有储存不会在本次载入时被覆盖。`);
  }
  for (const [id, field] of [['section', 'section'], ['page', 'printed_page'], ['block', 'block'], ['number', 'left_number']]) {
    for (const value of [...new Set(entries.map(entry => entry[field]))]) $(id).add(new Option(String(value), String(value)));
  }
  applySettings();
  paintSets();
  renderEntries();
  void setupOffline();
} catch (error) {
  $('entries').setAttribute('aria-busy', 'false');
  $('entries').textContent = '经文暂未载入。恢复网络后刷新重试；离线使用需先完成离线准备。';
  notify(`无法载入资料：${error.message}`);
}
