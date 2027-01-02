import {
  defaults, settingInputs, normalizeLayers, toggleLayerState,
  alignSutraPinyin, orderedSelection, nextPosition, parseSaved,
  serializeBackup, applyBackup, GapTimer,
} from './core.mjs?v=10';

const TOTAL_ENTRIES = 145;
const isPrelude = entry => entry.section === '前言';
const groupHeading = entry => isPrelude(entry)
  ? '前言 · 开经仪轨与放光宣咒经文'
  : `${entry.section} · 原稿第 ${entry.printed_page} 页 · ${entry.block} 区`;
const badgeCode = entry => isPrelude(entry) ? `前${entry.left_number}` : String(entry.order).padStart(3, '0');
const entryLocation = entry => isPrelude(entry)
  ? `${entry.title} · ${entry.duration_seconds.toFixed(1)} 秒`
  : `左侧 ${entry.left_number} · ${entry.duration_seconds.toFixed(1)} 秒`;
const entryAriaLabel = entry => isPrelude(entry)
  ? `选择前言第 ${entry.left_number} 段：${entry.title}`
  : `选择第 ${entry.order} 段，左侧编号 ${entry.left_number}`;
const entryFavAriaLabel = (entry, starred) => isPrelude(entry)
  ? `${starred ? '取消重点留意' : '标记重点留意'}：前言第 ${entry.left_number} 段 ${entry.title}`
  : `${starred ? '取消重点留意' : '标记重点留意'}：第 ${entry.order} 段，左侧编号 ${entry.left_number}`;
const entryFullLabel = entry => isPrelude(entry)
  ? `前言 · 第 ${entry.left_number} 段 · ${entry.title}`
  : `${entry.section} · 第 ${entry.printed_page} 页 · ${entry.block} 区 · 左侧 ${entry.left_number}`;
const entryAlbumLabel = entry => isPrelude(entry)
  ? `前言 · ${entry.title}`
  : `${entry.section} · 第 ${entry.printed_page} 页`;

const $ = id => document.getElementById(id);
const audio = $('audio');
const key = 'lengyan-practice-v1';
const gapTimer = new GapTimer();
let entries = [], order = [], selected = new Set(), favorites = new Set(), sets = [], settings = { ...defaults };
let queue = [], position = { index: 0, repetition: 1 }, active = false, started = false, generation = 0;
let worker = null;
const notify = message => { $('notice').textContent = message; $('focus-notice').textContent = message; };
const time = seconds => `${Math.floor((seconds || 0) / 60)}:${String(Math.floor((seconds || 0) % 60)).padStart(2, '0')}`;
const current = () => entries.find(entry => entry.order === queue[position.index]);
const playerLabelText = entry => favorites.has(entry.order) ? `★ 重点留意 · ${entryFullLabel(entry)}` : entryFullLabel(entry);

function persist() {
  try {
    localStorage.setItem(key, JSON.stringify({
      settings,
      selected: [...selected],
      favorites: orderedSelection([...favorites], order),
      sets,
    }));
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
    row.querySelector('.entry-check input').checked = checked;
  }
}

function syncFavorites() {
  for (const row of document.querySelectorAll('.entry')) {
    const id = Number(row.dataset.id);
    const entry = entries.find(item => item.order === id);
    const fav = favorites.has(id);
    row.classList.toggle('is-fav', fav);
    const btn = row.querySelector('.entry-fav');
    if (btn && entry) {
      btn.classList.toggle('active', fav);
      btn.setAttribute('aria-pressed', String(fav));
      btn.setAttribute('aria-label', entryFavAriaLabel(entry, fav));
      btn.textContent = fav ? '★' : '☆';
    }
    const badge = row.querySelector('.fav-badge');
    if (badge) badge.hidden = !fav;
  }
  for (const card of document.querySelectorAll('.focus-entry')) {
    const id = Number(card.dataset.id);
    const entry = entries.find(item => item.order === id);
    const fav = favorites.has(id);
    card.classList.toggle('is-fav', fav);
    const callout = card.querySelector('.fav-callout');
    if (callout) callout.hidden = !fav;
    const btn = card.querySelector('.focus-fav');
    if (btn && entry) {
      btn.classList.toggle('active', fav);
      btn.setAttribute('aria-pressed', String(fav));
      btn.setAttribute('aria-label', entryFavAriaLabel(entry, fav));
      btn.textContent = fav ? '★' : '☆';
    }
  }
  if (started && current()) {
    $('player-label').textContent = playerLabelText(current());
    $('player-label').classList.toggle('is-fav', favorites.has(current().order));
  } else {
    $('player-label').classList.remove('is-fav');
  }
}

function toggleFavorite(entryOrder) {
  if (favorites.has(entryOrder)) favorites.delete(entryOrder);
  else favorites.add(entryOrder);
  if ($('section').value === '__fav__') renderEntries();
  else syncFavorites();
  persist();
}

function syncLayerChips() {
  for (const chip of document.querySelectorAll('.layer-chip')) {
    const on = Boolean(settings[chip.dataset.layer]);
    chip.classList.toggle('active', on);
    chip.setAttribute('aria-pressed', String(on));
  }
}

function nowSummary(entry) {
  if (!entry) return '选几句，开始今天的练习';
  if (settings.showSutra) return entry.text;
  if (settings.showPinyin) return entry.pinyin.replace(/\s{2,}/g, ' · ');
  if (settings.showFanyin) return entry.fanyin;
  return entry.meaning;
}

function buildEntryContent(entry) {
  const wrap = document.createElement('div');
  wrap.className = 'entry-layers';
  if (settings.showSutra && settings.showPinyin) {
    const p = document.createElement('p');
    p.className = 'entry-text entry-ruby';
    const groups = alignSutraPinyin(entry.text, entry.pinyin);
    groups.forEach((tokens, gIdx) => {
      if (gIdx > 0) p.append(' ');
      const phrase = document.createElement('span');
      phrase.className = 'ruby-phrase';
      for (const token of tokens) {
        if (token.punct) {
          const punct = document.createElement('span');
          punct.className = 'ruby-punct';
          punct.textContent = token.char;
          phrase.append(punct);
        } else {
          const ruby = document.createElement('ruby');
          ruby.className = 'ruby-char';
          ruby.append(token.char);
          const rt = document.createElement('rt');
          rt.textContent = token.py;
          ruby.append(rt);
          phrase.append(ruby);
        }
      }
      p.append(phrase);
    });
    wrap.append(p);
  } else if (settings.showSutra) {
    const p = document.createElement('p');
    p.className = 'entry-text';
    p.textContent = entry.text;
    wrap.append(p);
  } else if (settings.showPinyin) {
    const p = document.createElement('p');
    p.className = 'entry-text entry-pinyin-only';
    p.textContent = entry.pinyin.replace(/\s{2,}/g, ' · ');
    wrap.append(p);
  }
  if (settings.showFanyin && entry.fanyin) {
    const fanyin = document.createElement('p');
    fanyin.className = 'entry-fanyin';
    const tag = document.createElement('span');
    tag.className = 'layer-tag';
    tag.textContent = '梵音';
    fanyin.append(tag, entry.fanyin);
    wrap.append(fanyin);
  }
  if (settings.showMeaning && entry.meaning) {
    const meaning = document.createElement('p');
    meaning.className = 'entry-meaning';
    const tag = document.createElement('span');
    tag.className = 'layer-tag';
    tag.textContent = '释义';
    meaning.append(tag, entry.meaning);
    wrap.append(meaning);
  }
  return wrap;
}

function refreshDisplayedLayers() {
  syncLayerChips();
  for (const row of document.querySelectorAll('.entry')) {
    const entry = entries.find(item => item.order === Number(row.dataset.id));
    const body = row.querySelector('.entry-body');
    if (entry && body) {
      const oldLayers = body.querySelector('.entry-layers');
      const nextLayers = buildEntryContent(entry);
      if (oldLayers) oldLayers.replaceWith(nextLayers);
      else body.append(nextLayers);
    }
  }
  for (const card of document.querySelectorAll('.focus-entry')) {
    const entry = entries.find(item => item.order === Number(card.dataset.id));
    if (entry) {
      const oldLayers = card.querySelector('.entry-layers');
      const nextLayers = buildEntryContent(entry);
      if (oldLayers) oldLayers.replaceWith(nextLayers);
      else card.append(nextLayers);
    }
  }
  if (started && current()) $('now-text').textContent = nowSummary(current());
}

function applySettings() {
  for (const name of settingInputs) $(name).value = settings[name];
  $('count').disabled = settings.mode !== 'each';
  $('speed-value').value = `${settings.speed}×`;
  $('font-value').value = settings.font;
  $('focus-font').value = settings.font;
  document.documentElement.style.setProperty('--font', `${settings.font}px`);
  audio.playbackRate = settings.speed;
  audio.preservesPitch = true;
  if ('webkitPreservesPitch' in audio) audio.webkitPreservesPitch = true;
  syncLayerChips();
}

function visibleEntries() {
  const sectionValue = $('section').value;
  return entries.filter(entry => {
    if (sectionValue === '__fav__') {
      if (!favorites.has(entry.order)) return false;
    } else if (sectionValue && String(entry.section) !== sectionValue) {
      return false;
    }
    return [
      ['page', entry.printed_page],
      ['block', entry.block],
      ['number', entry.left_number],
    ].every(([id, value]) => !$(id).value || String(value) === $(id).value);
  });
}

function renderEntries() {
  const visible = visibleEntries();
  $('visible-count').textContent = `${visible.length} / ${entries.length} 段`;
  const fragment = document.createDocumentFragment();
  let pageKey = '';
  for (const entry of visible) {
    const group = groupHeading(entry);
    if (group !== pageKey) {
      const heading = document.createElement('h3');
      heading.className = 'page-title';
      heading.textContent = group;
      fragment.append(heading);
      pageKey = group;
    }
    const row = document.createElement('article');
    row.className = isPrelude(entry) ? 'entry entry-prelude' : 'entry';
    row.id = `entry-${entry.order}`;
    row.dataset.id = entry.order;
    row.innerHTML = `<div class="entry-controls"><button type="button" class="entry-fav" aria-pressed="false">☆</button><label class="entry-check"><input type="checkbox"></label></div><div class="entry-body"><div class="entry-meta"><span class="entry-no"></span><span class="location"></span><span class="fav-badge" hidden>★ 重点留意</span></div></div><button class="entry-play" aria-label="播放此段">▷</button>`;
    row.querySelector('.entry-check input').setAttribute('aria-label', entryAriaLabel(entry));
    row.querySelector('.entry-no').textContent = badgeCode(entry);
    row.querySelector('.location').textContent = entryLocation(entry);
    row.querySelector('.entry-body').append(buildEntryContent(entry));
    row.querySelector('.entry-fav').addEventListener('click', () => toggleFavorite(entry.order));
    row.querySelector('.entry-check input').addEventListener('change', event => {
      stop();
      event.target.checked ? selected.add(entry.order) : selected.delete(entry.order);
      syncSelection();
      persist();
    });
    row.querySelector('.entry-play').addEventListener('click', () => {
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
    empty.textContent = $('section').value === '__fav__' && !favorites.size
      ? '尚未标记重点段落。点击段落左侧勾选框上方的「☆」即可标记易错句，方便集中温习。'
      : '没有匹配段落，请调整上方筛选。已选段落仍保留。';
    fragment.append(empty);
  }
  $('entries').replaceChildren(fragment);
  $('entries').setAttribute('aria-busy', 'false');
  syncSelection();
  syncFavorites();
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
    const head = document.createElement('div');
    head.className = 'focus-entry-head';
    const label = document.createElement('h3');
    label.textContent = entryFullLabel(entry);
    const actions = document.createElement('div');
    actions.className = 'focus-entry-actions';
    const callout = document.createElement('span');
    callout.className = 'fav-callout';
    callout.textContent = '★ 重点留意';
    callout.hidden = true;
    const favBtn = document.createElement('button');
    favBtn.type = 'button';
    favBtn.className = 'focus-fav';
    favBtn.setAttribute('aria-pressed', 'false');
    favBtn.textContent = '☆';
    favBtn.addEventListener('click', () => toggleFavorite(entry.order));
    actions.append(callout, favBtn);
    head.append(label, actions);
    article.append(head, buildEntryContent(entry));
    fragment.append(article);
  }
  $('focus-scroll').replaceChildren(fragment);
  syncFavorites();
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
  $('player-label').classList.remove('is-fav');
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
  $('player-label').textContent = playerLabelText(entry);
  $('player-label').classList.toggle('is-fav', favorites.has(entry.order));
  $('now-text').textContent = nowSummary(entry);
  $('duration').textContent = time(entry.duration_seconds);
  $('progress').value = 0;
  $('elapsed').textContent = '0:00';
  if ('mediaSession' in navigator && 'MediaMetadata' in window) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: entry.text, artist: '楞严咒记忆', album: entryAlbumLabel(entry) });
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

for (const name of settingInputs) {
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
for (const chip of document.querySelectorAll('.layer-chip')) {
  chip.addEventListener('click', () => {
    const result = toggleLayerState(settings, chip.dataset.layer);
    if (result.blocked) {
      notify('至少保留一项显示内容');
      return;
    }
    settings = { ...settings, ...result.layers };
    refreshDisplayedLayers();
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
$('select-favs').addEventListener('click', () => {
  if (!favorites.size) return notify('尚未标记重点段落，请先点勾选框上方的「☆」标记易错句。');
  stop();
  selected = new Set(orderedSelection([...favorites], order));
  syncSelection();
  persist();
  notify(`已选中全部重点标记，共 ${selected.size} 段。`);
});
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
  sets.push({ name, ids: orderedSelection([...selected], order), ...normalizeLayers(settings) });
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
  settings = { ...settings, ...normalizeLayers(set) };
  applySettings();
  refreshDisplayedLayers();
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
$('export-backup').addEventListener('click', () => {
  if (!entries.length) return notify('资料尚未载入，暂无法导出。');
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const payload = serializeBackup({ settings, selected: [...selected], favorites: [...favorites], sets }, entries, now.toISOString());
  const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `lengyan-backup-${stamp}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  notify(`已导出备份 lengyan-backup-${stamp}.json。`);
});
$('import-backup').addEventListener('click', () => {
  $('import-file').value = '';
  $('import-file').click();
});
$('import-file').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const raw = await file.text();
    const importMode = $('import-mode').value;
    const next = applyBackup(raw, { settings, selected: [...selected], favorites: [...favorites], sets }, entries, importMode);
    stop();
    settings = next.settings;
    selected = new Set(next.selected);
    favorites = new Set(next.favorites);
    sets = next.sets;
    applySettings();
    paintSets();
    renderEntries();
    refreshDisplayedLayers();
    persist();
    notify(importMode === 'replace'
      ? `已完全覆盖导入备份：已选 ${selected.size} 段，重点 ${favorites.size} 段，练习集 ${sets.length} 个。`
      : `已合并导入备份：当前已选 ${selected.size} 段，重点 ${favorites.size} 段，练习集共 ${sets.length} 个。`);
  } catch (error) {
    notify(`导入备份失败：${error.message}`);
  }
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

let reloading = false;
async function setupOffline() {
  if (!('serviceWorker' in navigator) || !('caches' in window)) {
    $('download').textContent = '此浏览器不支持离线保存';
    $('offline-status').textContent = '请用 HTTPS 下的新版 Safari 或 Chrome 打开。';
    return;
  }
  try {
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || active || reloading) return;
      reloading = true;
      location.reload();
    });
    const registration = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
    registration.update().catch(() => {});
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
    worker = registration.active || navigator.serviceWorker.controller;
    if (!worker) throw new Error('离线组件尚未就绪，请刷新后重试');
    const status = await workerRequest('status');
    $('download-progress').max = TOTAL_ENTRIES;
    $('download-progress').value = status.count;
    $('offline-status').textContent = `已缓存 ${status.count} / ${TOTAL_ENTRIES} 段${status.count === TOTAL_ENTRIES ? '，离线准备完成。' : '，请下载后再离线使用。'}`;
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
      $('offline-status').textContent = `正在缓存 ${data.count} / ${TOTAL_ENTRIES} 段……`;
    });
    $('offline-status').textContent = `已缓存 ${result.count} / ${TOTAL_ENTRIES} 段，离线准备完成。浏览器仍可能回收储存空间。`;
  } catch (error) {
    $('offline-status').textContent = `下载未完成：${error.message}。请检查网络及剩余空间后重试，已下载段落会保留。`;
  } finally { $('download').disabled = false; }
});

try {
  const response = await fetch('./content.json?v=10');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const manifest = await response.json();
  entries = manifest.entries;
  if (entries.length !== TOTAL_ENTRIES) throw new Error('资料段数不符');
  order = entries.map(entry => entry.order);
  selected = new Set([order[0]]);
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null) {
      const saved = parseSaved(raw, order);
      settings = saved.settings;
      selected = new Set(saved.selected);
      favorites = new Set(saved.favorites);
      sets = saved.sets;
    }
  } catch (error) {
    notify(`读取已存练习失败：${error.message}。已使用初始设置；原有储存不会在本次载入时被覆盖。`);
  }
  for (const [id, field] of [['section', 'section'], ['page', 'printed_page'], ['block', 'block'], ['number', 'left_number']]) {
    for (const value of [...new Set(entries.map(entry => entry[field]))]) {
      const label = (field === 'printed_page' && value === 0) || (field === 'block' && value === 'P')
        ? '前言'
        : String(value);
      $(id).add(new Option(label, String(value)));
    }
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
