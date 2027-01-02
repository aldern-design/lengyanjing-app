export const layerKeys = ['showSutra', 'showPinyin', 'showFanyin', 'showMeaning'];
export const layerDefaults = { showSutra: true, showPinyin: false, showFanyin: false, showMeaning: false };
export const defaults = { mode: 'once', count: 3, gap: 1, speed: 1, font: 28, ...layerDefaults };
const settingInputs = ['mode', 'count', 'gap', 'speed', 'font'];
export { settingInputs };

export function normalizeLayers(source = {}) {
  const layers = {
    showSutra: typeof source.showSutra === 'boolean' ? source.showSutra : true,
    showPinyin: typeof source.showPinyin === 'boolean' ? source.showPinyin : false,
    showFanyin: typeof source.showFanyin === 'boolean' ? source.showFanyin : false,
    showMeaning: typeof source.showMeaning === 'boolean' ? source.showMeaning : false,
  };
  if (!layerKeys.some(key => layers[key])) layers.showSutra = true;
  return layers;
}

export function toggleLayerState(current, key) {
  if (!layerKeys.includes(key)) throw new Error('未知显示层级');
  const layers = normalizeLayers(current);
  if (layers[key] && layerKeys.filter(k => layers[k]).length <= 1) {
    return { layers, blocked: true };
  }
  return { layers: { ...layers, [key]: !layers[key] }, blocked: false };
}

export function alignSutraPinyin(text = '', pinyin = '') {
  const tGroups = String(text).trim().split(/\s+/).filter(Boolean);
  const pGroups = String(pinyin).trim().split(/\s{2,}/).filter(Boolean);
  return tGroups.map((tGroup, idx) => {
    const pTokens = (pGroups[idx] || '').match(/\(|\)|[a-zü]+/gi) || [];
    let pIndex = 0;
    const tokens = [];
    for (const ch of Array.from(tGroup)) {
      if (ch === '(' || ch === ')' || ch === '（' || ch === '）') {
        if (pTokens[pIndex] === '(' || pTokens[pIndex] === ')') pIndex++;
        tokens.push({ char: ch, py: '', punct: true });
      } else if (/[\u4e00-\u9fff]/.test(ch)) {
        tokens.push({ char: ch, py: pTokens[pIndex++] || '', punct: false });
      } else {
        tokens.push({ char: ch, py: '', punct: true });
      }
    }
    return tokens;
  });
}

export function orderedSelection(ids, order) {
  const selected = new Set(ids);
  return order.filter(id => selected.has(id));
}

export function nextPosition(index, repetition, length, mode, count) {
  if (!length) return null;
  if (mode === 'each' && repetition < count) return { index, repetition: repetition + 1 };
  if (index + 1 < length) return { index: index + 1, repetition: 1 };
  return mode === 'loop' ? { index: 0, repetition: 1 } : null;
}

export function parseSaved(raw, order) {
  const value = JSON.parse(raw);
  if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error('保存内容格式错误');
  const rawSettings = value.settings ?? {};
  if (typeof rawSettings !== 'object' || Array.isArray(rawSettings)) throw new Error('保存的设置格式错误');
  for (const key of layerKeys) {
    if (key in rawSettings && typeof rawSettings[key] !== 'boolean') throw new Error('显示开关格式错误');
  }
  const settings = {
    ...defaults,
    ...rawSettings,
    ...normalizeLayers(rawSettings),
  };
  if (!['once', 'loop', 'each'].includes(settings.mode) ||
      !Number.isInteger(settings.count) || settings.count < 1 || settings.count > 99 ||
      !Number.isFinite(settings.gap) || settings.gap < 0 || settings.gap > 30 ||
      !Number.isFinite(settings.speed) || settings.speed < 0.5 || settings.speed > 1.5 ||
      !Number.isInteger(settings.font) || settings.font < 22 || settings.font > 42) {
    throw new Error('保存的设置超出范围');
  }
  const ids = list => {
    if (!Array.isArray(list) || list.some(id => !order.includes(id))) throw new Error('保存的段落无效');
    return orderedSelection(list, order);
  };
  const selected = ids(value.selected ?? [order[0]]);
  const favorites = ids(value.favorites ?? []);
  if (!Array.isArray(value.sets ?? []) || (value.sets?.length ?? 0) > 50) throw new Error('练习集格式错误');
  const sets = (value.sets ?? []).map(set => {
    if (!set || typeof set.name !== 'string' || !set.name.trim() || set.name.length > 40) throw new Error('练习集名称无效');
    return { name: set.name.trim(), ids: ids(set.ids), ...normalizeLayers(set) };
  });
  return { settings, selected, favorites, sets };
}

function clampInt(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function clampStep(value, min, max, step, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  const clamped = Math.max(min, Math.min(max, num));
  return Number((Math.round(clamped / step) * step).toFixed(4));
}

export function serializeBackup({ settings, selected, favorites, sets }, entries, exportedAt = new Date().toISOString()) {
  const order = entries.map(entry => entry.order);
  const orderToChunk = new Map(entries.map(entry => [entry.order, entry.chunk_id]));
  const layers = normalizeLayers(settings);
  const exportedSets = {};
  for (const set of sets ?? []) {
    const chunkIds = orderedSelection(set.ids ?? [], order).map(id => orderToChunk.get(id)).filter(Boolean);
    const setLayers = normalizeLayers(set);
    exportedSets[set.name] = {
      selected: chunkIds,
      ...setLayers,
    };
  }
  return {
    schema: 'lengyan_backup_v1',
    schemaVersion: 1,
    exportedAt,
    selected: orderedSelection(selected ?? [], order).map(id => orderToChunk.get(id)).filter(Boolean),
    favorites: orderedSelection(favorites ?? [], order).map(id => orderToChunk.get(id)).filter(Boolean),
    settings: {
      mode: ['once', 'loop', 'each'].includes(settings?.mode) ? settings.mode : defaults.mode,
      repeat: clampInt(settings?.count ?? settings?.repeat, 1, 99, defaults.count),
      speed: clampStep(settings?.speed, 0.5, 1.5, 0.05, defaults.speed),
      gap: clampStep(settings?.gap, 0, 30, 0.5, defaults.gap),
      fontSize: clampInt(settings?.font ?? settings?.fontSize, 22, 42, defaults.font),
      ...layers,
    },
    sets: exportedSets,
  };
}

function resolveChunkOrders(list, chunkToOrder, validOrders, order) {
  if (!Array.isArray(list)) throw new Error('备份段落列表格式错误');
  const mapped = [];
  for (const item of list) {
    if (typeof item === 'string' && chunkToOrder.has(item.trim())) {
      mapped.push(chunkToOrder.get(item.trim()));
    } else if (Number.isInteger(item) && validOrders.has(item)) {
      mapped.push(item);
    }
  }
  if (list.length > 0 && mapped.length === 0) throw new Error('备份中没有有效的楞严咒段落编号');
  return orderedSelection(mapped, order);
}

function normalizeBackupPayload(source, entries) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) throw new Error('备份内容格式错误');
  const order = entries.map(entry => entry.order);
  const validOrders = new Set(order);
  const chunkToOrder = new Map(entries.map(entry => [entry.chunk_id, entry.order]));

  const rawSettings = source.settings ?? {};
  if (typeof rawSettings !== 'object' || Array.isArray(rawSettings)) throw new Error('备份设置格式错误');
  const layers = normalizeLayers(rawSettings);
  const settings = {
    mode: ['once', 'loop', 'each'].includes(rawSettings.mode) ? rawSettings.mode : defaults.mode,
    count: clampInt(rawSettings.repeat ?? rawSettings.count, 1, 99, defaults.count),
    speed: clampStep(rawSettings.speed, 0.5, 1.5, 0.05, defaults.speed),
    gap: clampStep(rawSettings.gap, 0, 30, 0.5, defaults.gap),
    font: clampInt(rawSettings.fontSize ?? rawSettings.font, 22, 42, defaults.font),
    ...layers,
  };

  const hasSelected = source.selected !== undefined;
  const selected = hasSelected ? resolveChunkOrders(source.selected, chunkToOrder, validOrders, order) : [];
  const hasFavorites = source.favorites !== undefined;
  const favorites = hasFavorites ? resolveChunkOrders(source.favorites, chunkToOrder, validOrders, order) : [];

  const rawSets = source.sets ?? {};
  const normalizedSets = [];
  if (Array.isArray(rawSets)) {
    for (const item of rawSets) {
      if (!item || typeof item !== 'object' || typeof item.name !== 'string') throw new Error('备份练习集格式错误');
      const name = item.name.trim().slice(0, 40);
      if (!name) continue;
      const rawList = item.selected ?? item.chunks ?? item.ids ?? [];
      const ids = resolveChunkOrders(rawList, chunkToOrder, validOrders, order);
      if (ids.length) normalizedSets.push({ name, ids, ...normalizeLayers(item.settings ?? item) });
    }
  } else if (typeof rawSets === 'object' && rawSets !== null) {
    for (const [rawName, val] of Object.entries(rawSets)) {
      const name = String(rawName).trim().slice(0, 40);
      if (!name) continue;
      if (Array.isArray(val)) {
        const ids = resolveChunkOrders(val, chunkToOrder, validOrders, order);
        if (ids.length) normalizedSets.push({ name, ids, ...layerDefaults });
      } else if (val && typeof val === 'object') {
        const rawList = val.selected ?? val.chunks ?? val.ids ?? [];
        const ids = resolveChunkOrders(rawList, chunkToOrder, validOrders, order);
        if (ids.length) normalizedSets.push({ name, ids, ...normalizeLayers(val.settings ?? val) });
      } else {
        throw new Error('备份练习集条目格式错误');
      }
    }
  } else {
    throw new Error('备份练习集格式错误');
  }

  return { settings, selected, hasSelected, favorites, hasFavorites, sets: normalizedSets.slice(0, 50) };
}

export function applyBackup(raw, current, entries, importMode = 'merge') {
  if (!['merge', 'replace'].includes(importMode)) throw new Error('未知导入方式');
  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('备份文件格式无效');

  let target = null;
  if (parsed.schema === 'lengyan_backup_v1') {
    if (parsed.schemaVersion !== undefined && parsed.schemaVersion !== 1) throw new Error('不支持的备份版本');
    target = parsed;
  } else if (parsed.schema === 'xiuxing_suite_backup_v1') {
    const snap = parsed.siblingSnapshots?.['lengyan-practice-v1'] ?? parsed.data?.siblingSnapshots?.['lengyan-practice-v1'];
    if (snap === undefined || snap === null) throw new Error('套件备份中未包含楞严咒记忆数据');
    target = typeof snap === 'string' ? JSON.parse(snap) : snap;
  } else {
    throw new Error('不支持的备份文件格式');
  }

  const imported = normalizeBackupPayload(target, entries);
  const order = entries.map(entry => entry.order);

  if (importMode === 'replace') {
    return {
      settings: imported.settings,
      selected: imported.selected.length ? imported.selected : [order[0]],
      favorites: imported.favorites,
      sets: imported.sets,
    };
  }

  const currentSelected = orderedSelection(current?.selected ?? [], order);
  const currentFavorites = orderedSelection(current?.favorites ?? [], order);
  const currentSets = (current?.sets ?? []).map(set => ({
    name: set.name,
    ids: orderedSelection(set.ids ?? [], order),
    ...normalizeLayers(set),
  }));
  const byName = new Map(currentSets.map(set => [set.name, set]));
  for (const set of imported.sets) {
    if (byName.has(set.name)) {
      const prev = byName.get(set.name);
      byName.set(set.name, {
        name: set.name,
        ids: orderedSelection([...prev.ids, ...set.ids], order),
        ...normalizeLayers(set),
      });
    } else if (byName.size < 50) {
      byName.set(set.name, set);
    }
  }
  return {
    settings: current?.settings ? { ...defaults, ...current.settings, ...normalizeLayers(current.settings) } : imported.settings,
    selected: currentSelected.length ? currentSelected : (imported.selected.length ? imported.selected : [order[0]]),
    favorites: orderedSelection([...currentFavorites, ...imported.favorites], order),
    sets: [...byName.values()].slice(0, 50),
  };
}

export class GapTimer {
  constructor(schedule = (action, delay) => setTimeout(action, delay), clear = handle => clearTimeout(handle)) {
    this.schedule = schedule;
    this.clear = clear;
    this.version = 0;
  }
  start(action, delay) {
    this.cancel();
    this.action = action;
    this.delay = delay;
    this.resume();
  }
  pause() {
    this.version++;
    this.clear(this.handle);
  }
  resume() {
    if (!this.action) return;
    const version = ++this.version;
    this.handle = this.schedule(() => {
      if (version !== this.version || !this.action) return;
      const action = this.action;
      this.action = null;
      action();
    }, this.delay);
  }
  cancel() {
    this.pause();
    this.action = null;
  }
}
