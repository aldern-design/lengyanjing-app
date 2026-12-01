export const defaults = { mode: 'once', count: 3, gap: 1, speed: 1, font: 28 };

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
  const settings = { ...defaults, ...value.settings };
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
  if (!Array.isArray(value.sets ?? []) || (value.sets?.length ?? 0) > 50) throw new Error('练习集格式错误');
  const sets = (value.sets ?? []).map(set => {
    if (!set || typeof set.name !== 'string' || !set.name.trim() || set.name.length > 40) throw new Error('练习集名称无效');
    return { name: set.name, ids: ids(set.ids) };
  });
  return { settings, selected, sets };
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
