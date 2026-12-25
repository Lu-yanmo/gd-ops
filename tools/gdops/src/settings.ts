// 完整设置：只消费后端安全投影，DOM 创建控件；不接收路径、密钥或自由输入 URL。
import type { Bridge } from './bridge';
import { closeDrawer, drawerKey, drawerOpen, openDrawer, type DrawerHandle } from './drawer';
import { refreshRuntimeFlags } from './render';
import type { SettingsChoice, SettingsEdit, SettingsGroup, SettingsItem, SettingsModel } from './types';
import { pushLog } from './state';

let requestSeq = 0;
let active: DrawerHandle | null = null;
let dirty = new Map<string, unknown>();
let busy = false;
let dangerArmed = false;
let dangerTimer = 0;

function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function clone<T>(v: T): T { return structuredClone(v); }
function same(a: unknown, b: unknown): boolean { return JSON.stringify(a) === JSON.stringify(b); }
function strings(v: unknown): string[] { return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; }
function initialValue(item: SettingsItem): unknown {
  if (item.control === 'multi' && typeof item.value === 'string') return item.value.split(/[,，、;；\s]+/).map((x) => x.trim()).filter(Boolean);
  return clone(item.value);
}

// 大候选项列表（616 个关卡、7 个星期下拉各一份）一次性塞进 DOM 会让打开设置先「卡一会儿」：
// 这里改为先用 DocumentFragment 写全部 option（小列表），超过阈值只放「空标签 + 当前选中值」，
// 等用户首次按下/聚焦这个 select 时再一次性补齐全部候选并恢复选中。select 的可选值不变，
// 只是把 ~5000 个 option 节点的创建从「打开抽屉」挪到「真的要点开那个下拉」。
const LAZY_CHOICES_AT = 80;
function fillChoices(select: HTMLSelectElement, choices: SettingsChoice[], wanted: Set<string>, emptyLabel?: string): void {
  const frag = document.createDocumentFragment();
  if (emptyLabel) {
    const o = node('option', '', emptyLabel); o.value = ''; frag.appendChild(o);
  }
  for (const c of choices) {
    const o = node('option', '', c.label); o.value = String(c.value);
    if (wanted.has(o.value)) o.selected = true;
    frag.appendChild(o);
  }
  select.replaceChildren(frag);
}
function addChoices(select: HTMLSelectElement, choices: SettingsChoice[], selected: string | string[], emptyLabel?: string): void {
  const wanted = new Set(Array.isArray(selected) ? selected : [selected]);
  if (choices.length <= LAZY_CHOICES_AT) { fillChoices(select, choices, wanted, emptyLabel); return; }
  const frag = document.createDocumentFragment();
  if (emptyLabel) {
    const o = node('option', '', emptyLabel); o.value = ''; frag.appendChild(o);
  }
  for (const v of wanted) {
    const c = choices.find((x) => String(x.value) === v);
    const o = node('option', '', c ? c.label : v); o.value = v; o.selected = true; frag.appendChild(o);
  }
  if (!frag.childNodes.length) frag.appendChild(node('option', '', '展开选择…'));
  select.replaceChildren(frag);
  let armed = true;
  const relax = (): void => {
    if (!armed) return;
    armed = false;
    fillChoices(select, choices, wanted, emptyLabel);
  };
  select.addEventListener('mousedown', relax, { once: true });
  select.addEventListener('focus', relax, { once: true });
  select.addEventListener('touchstart', relax, { once: true });
}

function field(item: SettingsItem): HTMLElement {
  const row = node('div', 'setRow');
  row.dataset.settingKey = item.key;
  if (item.danger) row.classList.add('danger');
  const head = node('div', 'setHead');
  const label = node('label', 'setLabel', item.label); label.htmlFor = 'set-' + item.key;
  head.append(label);
  if (item.status !== 'known') head.append(node('span', 'setState bad', item.status === 'missing' ? '缺键' : '类型异常'));
  if (item.danger) head.append(node('span', 'setState warn', '注意'));
  const hint = node('div', 'setHint', item.hint);
  row.append(head, hint);
  if (!item.writable) {
    row.append(node('div', 'setReadonly', typeof item.value === 'string' ? item.value : '只读'));
    return row;
  }
  const control = node('div', 'setControl');
  if (item.control === 'toggle') {
    const b = node('button', 'setToggle'); b.type = 'button'; b.id = 'set-' + item.key;
    b.dataset.setToggle = item.key; b.setAttribute('aria-pressed', String(item.value === true));
    b.textContent = item.value === true ? '开' : '关'; b.classList.toggle('on', item.value === true);
    b.addEventListener('click', () => {
      if (busy) return;
      const on = b.getAttribute('aria-pressed') !== 'true';
      b.setAttribute('aria-pressed', String(on)); b.textContent = on ? '开' : '关'; b.classList.toggle('on', on);
      dirty.set(item.key, on); changed();
    });
    control.append(b);
  } else if (item.control === 'select') {
    const s = node('select'); s.id = 'set-' + item.key; s.dataset.setSelect = item.key;
    addChoices(s, item.choices, typeof item.value === 'number' ? String(item.value) : String(item.value ?? ''));
    s.addEventListener('change', () => {
      const c = item.choices.find((x) => String(x.value) === s.value);
      dirty.set(item.key, c && typeof c.value === 'number' ? c.value : s.value); changed();
    });
    control.append(s);
  } else if (item.control === 'multi') {
    const s = node('select'); s.id = 'set-' + item.key; s.dataset.setMulti = item.key; s.multiple = true;
    s.size = Math.min(7, Math.max(3, item.choices.length));
    addChoices(s, item.choices, strings(initialValue(item)));
    s.addEventListener('change', () => {
      const values = Array.from(s.selectedOptions).map((x) => x.value);
      dirty.set(item.key, item.key === 'ark.defaultStage' ? values.join(',') : values); changed();
    });
    control.append(s);
  } else if (item.control === 'weekday') {
    const grid = node('div', 'setWeek');
    const current = item.value && typeof item.value === 'object' ? item.value as Record<string, unknown> : {};
    ['1', '2', '3', '4', '5', '6', '7'].forEach((day, i) => {
      const line = node('label', 'setWeekRow');
      line.append(node('span', '', ['周一', '周二', '周三', '周四', '周五', '周六', '周日'][i]));
      const s = node('select'); s.dataset.setDay = day; s.setAttribute('aria-label', ['周一', '周二', '周三', '周四', '周五', '周六', '周日'][i] + '关卡');
      addChoices(s, item.choices, typeof current[day] === 'string' ? current[day] as string : '');
      s.addEventListener('change', () => {
        const value = clone(current) as Record<string, unknown>; value[day] = s.value;
        dirty.set(item.key, value); changed();
      });
      line.append(s); grid.append(line);
    });
    control.append(grid);
  } else if (item.control === 'farm') {
    control.append(farmControl(item));
  } else if (item.control === 'text') {
    const t = node('input', 'setInput'); t.type = 'text'; t.id = 'set-' + item.key; t.dataset.setText = item.key;
    t.value = typeof item.value === 'string' ? item.value : item.value == null ? '' : String(item.value);
    t.autocomplete = 'off'; t.spellcheck = false;
    t.addEventListener('input', () => { dirty.set(item.key, t.value); changed(); });
    control.append(t);
  } else if (item.control === 'secretEdit') {
    // 只写不读的密钥：只显示「已配置/未配置」状态文本（item.value），输入框永远是空的；
    // 填了才进 dirty，保存时只把新值交给后端（写前备份、写后回读），旧值从不回传。
    const wrap = node('div', 'setSecret');
    wrap.append(node('div', 'setSecretState', typeof item.value === 'string' ? item.value : ''));
    const t = node('input', 'setInput setSecretInput'); t.type = 'password'; t.id = 'set-' + item.key; t.dataset.setSecret = item.key;
    t.value = ''; t.autocomplete = 'new-password'; t.spellcheck = false;
    t.placeholder = '输入新的 API Key（留空=不改）';
    t.addEventListener('input', () => {
      if (t.value.trim()) dirty.set(item.key, t.value); else dirty.delete(item.key);
      changed();
    });
    wrap.append(t);
    control.append(wrap);
  }
  row.append(control);
  return row;
}

type FarmDraft = { index: number; item: string; target: number; stages: string[] };
function farmCount(v: unknown): number | null {
  if (typeof v === 'number') return Number.isInteger(v) ? v : null;
  if (typeof v !== 'string' || !/^[+-]?\d+$/.test(v.trim())) return null;
  const n = Number(v.trim());
  return Number.isSafeInteger(n) ? n : null;
}
function farmRows(value: unknown): FarmDraft[] {
  if (!Array.isArray(value)) return [];
  return value.map((raw, index) => {
    if (typeof raw === 'string') {
      const m = raw.match(/^\s*(.+?)\s*[=＝]\s*(\d+)(?:\s*@\s*(.+))?\s*$/);
      return { index, item: m?.[1]?.trim() || '', target: Number(m?.[2] || 1), stages: (m?.[3] || '').split(/[,，、;；\s]+/).filter(Boolean) };
    }
    const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    const item = typeof o.item === 'string' ? o.item : typeof o.name === 'string' ? o.name : '';
    const parsedTarget = farmCount(o.target);
    const target = parsedTarget === 0 ? (farmCount(o.count) ?? 1) : (parsedTarget ?? farmCount(o.count) ?? 1);
    const stages = typeof o.stages === 'string' ? o.stages.split(/[,，、;；\s]+/).filter(Boolean) : strings(o.stages);
    return { index, item, target: Number.isInteger(target) && target > 0 ? target : 1, stages };
  });
}
const FARM_TARGETS = [1, 5, 10, 20, 30, 50, 100, 200, 500, 1000];

function farmControl(item: SettingsItem): HTMLElement {
  const wrap = node('div', 'setFarm');
  const list = node('div', 'setFarmList');
  let rows = farmRows(item.value);
  const paint = (): void => {
    list.replaceChildren();
    if (!rows.length) list.append(node('div', 'setEmpty', '还没有补刷目标；保存前至少添加一条。'));
    rows.forEach((r, i) => {
      const line = node('div', 'setFarmRow'); line.dataset.farmIndex = String(i);
      const no = node('span', 'setFarmNo', String(i + 1).padStart(2, '0'));
      const material = node('select'); material.dataset.farmItem = String(i); material.setAttribute('aria-label', '第 ' + (i + 1) + ' 条材料');
      addChoices(material, item.choices, r.item);
      const target = node('select'); target.dataset.farmTarget = String(i); target.setAttribute('aria-label', '第 ' + (i + 1) + ' 条目标数量');
      const targetChoices = FARM_TARGETS.map((n) => ({ value: n, label: String(n) }));
      if (!FARM_TARGETS.includes(r.target)) targetChoices.push({ value: r.target, label: r.target + '（现值）' });
      addChoices(target, targetChoices, String(r.target));
      const stages = node('select'); stages.dataset.farmStages = String(i); stages.multiple = true; stages.size = Math.min(5, Math.max(3, item.stageChoices?.length || 3));
      stages.setAttribute('aria-label', '第 ' + (i + 1) + ' 条关卡');
      addChoices(stages, item.stageChoices || [], r.stages);
      material.addEventListener('change', () => { rows[i].item = material.value; sync(); });
      target.addEventListener('change', () => { rows[i].target = Number(target.value); sync(); });
      stages.addEventListener('change', () => { rows[i].stages = Array.from(stages.selectedOptions).map((x) => x.value); sync(); });
      const del = node('button', 'setDel', '删除末条'); del.type = 'button'; del.dataset.farmDelete = String(i); del.disabled = i !== rows.length - 1;
      if (!del.disabled) del.addEventListener('click', () => { rows.pop(); paint(); sync(); });
      line.append(no, material, target, stages, del); list.append(line);
    });
  };
  const sync = (): void => { dirty.set(item.key, rows.map((r) => ({ ...r, stages: [...r.stages] }))); changed(); };
  const add = node('button', 'btn mini setAdd', '添加材料'); add.type = 'button';
  add.addEventListener('click', () => {
    if (busy || rows.length >= 128) return;
    rows.push({ index: rows.length, item: String(item.choices[0]?.value ?? ''), target: 1, stages: [] }); paint(); sync();
  });
  paint(); wrap.append(list, add); return wrap;
}

function collect(item: SettingsItem): unknown {
  if (item.control === 'toggle') return dirty.get(item.key) ?? item.value;
  if (item.control === 'select' || item.control === 'multi') {
    if (item.key === 'ark.defaultStage') return dirty.has(item.key) ? dirty.get(item.key) : item.value;
    return dirty.has(item.key) ? dirty.get(item.key) : initialValue(item);
  }
  if (item.control === 'weekday') return dirty.has(item.key) ? dirty.get(item.key) : clone(item.value);
  if (item.control === 'farm') return dirty.has(item.key) ? dirty.get(item.key) : clone(item.value);
  if (item.control === 'text') return dirty.has(item.key) ? dirty.get(item.key) : (typeof item.value === 'string' ? item.value : '');
  // 只写不读的密钥：不 dirty 时与 base(null) 相等 → 不算未保存改动；dirty 时给新值。
  if (item.control === 'secretEdit') return dirty.has(item.key) ? dirty.get(item.key) : null;
  return item.value;
}

function changed(): void {
  dangerArmed = false; window.clearTimeout(dangerTimer);
  if (!active) return;
  let count = 0; let risky = false;
  active.body.querySelectorAll<HTMLElement>('[data-setting-key]').forEach((row) => {
    const item = settingsItems.find((x) => x.key === row.dataset.settingKey);
    if (!item || !item.writable) return;
    const isDirty = !same(collect(item), item.base);
    row.classList.toggle('dirty', isDirty); if (isDirty) { count++; if (item.danger) risky = true; }
  });
  const save = active.foot.querySelector<HTMLButtonElement>('[data-settings-save]');
  if (save) { save.disabled = busy || count === 0; save.textContent = risky ? '确认危险项并保存' : '保存 ' + (count ? '(' + count + ')' : ''); }
  const hint = active.foot.querySelector<HTMLElement>('[data-settings-count]');
  if (hint) hint.textContent = count ? count + ' 项待保存' : '没有未保存改动';
  active.root.classList.toggle('hasDirty', count > 0);
}

function setBusy(on: boolean, text: string): void {
  busy = on; if (!active) return;
  active.body.querySelectorAll<HTMLElement>('button,select').forEach((e) => { (e as HTMLButtonElement | HTMLSelectElement).disabled = on; });
  const save = active.foot.querySelector<HTMLButtonElement>('[data-settings-save]');
  if (save) save.disabled = on;
  const status = active.foot.querySelector<HTMLElement>('[data-settings-status]');
  if (status) { status.textContent = text; status.className = 'drFootHint' + (on ? ' busy' : ''); }
  if (!on) changed();
}

function renderModel(model: SettingsModel): void {
  if (!active || !model.ok || !Array.isArray(model.groups)) throw new Error('完整设置回执形态异常');
  settingsItems = model.groups.flatMap((g) => g.items); dirty = new Map();
  const body = node('div', 'settingsDrawer');
  if (!model.settingsPresent) body.append(node('div', 'setMissing', 'config/settings.json 不在；当前只显示安全状态，不开放保存。'));
  if (model.note) body.append(node('div', 'setNote', model.note));
  for (const group of model.groups) {
    const section = node('section', 'setGroup'); section.dataset.setGroup = group.id;
    const h = node('div', 'setGroupHead'); h.append(node('span', '', group.label), node('i', '', group.hint));
    section.append(h);
    for (const item of group.items) {
      if (!model.settingsPresent) item.writable = false;
      section.append(field(item));
    }
    body.append(section);
  }
  active.body.replaceChildren(body); changed();
  if (focusGroup) {
    const sec = body.querySelector<HTMLElement>('section[data-set-group="' + focusGroup + '"]');
    if (sec) {
      sec.scrollIntoView({ block: 'start', behavior: 'smooth' });
      sec.classList.add('setFocus');
      window.setTimeout(() => sec.classList.remove('setFocus'), 2400);
    }
  }
}

let settingsItems: SettingsItem[] = [];
async function save(): Promise<void> {
  if (!active || busy) return;
  const edits: SettingsEdit[] = settingsItems.filter((x) => x.writable && !same(collect(x), x.base)).map((x) => ({ key: x.key, value: collect(x), base: clone(x.base) }));
  if (!edits.length) return;
  const stages = edits.find((x) => x.key === 'ark.defaultStage');
  if (stages && typeof stages.value === 'string' && !stages.value.split(/[,，、;；\s]+/).some(Boolean)) {
    const status = active.foot.querySelector<HTMLElement>('[data-settings-status]');
    if (status) status.textContent = 'ark.defaultStage 至少留一关，整次保存已取消。';
    pushLog('WARN', 'ark.defaultStage 至少留一关，整次保存已取消');
    return;
  }
  if (edits.some((e) => settingsItems.find((x) => x.key === e.key)?.danger) && !dangerArmed) {
    dangerArmed = true;
    const status = active.foot.querySelector<HTMLElement>('[data-settings-status]');
    if (status) status.textContent = '危险项已标出；4 秒内再次点保存才会写入。';
    dangerTimer = window.setTimeout(() => { dangerArmed = false; changed(); }, 4000);
    return;
  }
  const handle = active;
  const bridge = activeBridge;
  setBusy(true, '正在校验并写入…');
  let result: Awaited<ReturnType<Bridge['assistSavePlan']>>;
  try {
    result = await bridge.assistSavePlan(edits);
  } catch (e) {
    if (active !== handle || !handle.root.isConnected) {
      busy = false;
      if (active) setBusy(false, '上一次保存失败；当前抽屉可继续编辑');
      pushLog('ERROR', '完整设置保存失败：' + String(e));
      return;
    }
    setBusy(false, '保存失败：' + String(e) + '。草稿已保留。');
    return;
  }
  if (active !== handle || !handle.root.isConnected) {
    busy = false;
    if (active) setBusy(false, '上一次保存已返回；当前抽屉可继续编辑');
    pushLog(result.ok ? 'OK' : 'ERROR', result.ok ? '完整设置保存已返回；抽屉已关闭，以写后回读为准' : '完整设置保存失败：' + (result.error || result.note || '未知错误'));
    return;
  }
  if (!result.ok) {
    setBusy(false, '保存失败：' + (result.error || result.note || '未知错误') + '。草稿已保留。');
    pushLog('ERROR', '完整设置保存失败：' + (result.error || result.note || '未知错误'));
    return;
  }
  setBusy(true, '保存已回读验证，正在刷新开关…');
  try { await refreshRuntimeFlags(); }
  catch (e) { pushLog('WARN', '设置已保存并回读；右栏开关刷新失败：' + String(e)); }
  if (active !== handle || !handle.root.isConnected) {
    busy = false;
    if (active) setBusy(false, '上一次保存已返回；当前抽屉可继续编辑');
    return;
  }
  pushLog('OK', '完整设置已保存并回读验证：' + edits.map((e) => e.key).join('、'));
  if (result.note) pushLog('INFO', result.note);
  if (active === handle) {
    // 外部关闭后旧 pane 还会延迟 240ms 移除；只能关闭仍归自己所有的设置抽屉。
    if (drawerOpen() && drawerKey() === 'settings') handle.close();
    active = null;
  } else if (active) {
    setBusy(false, '上一次保存已返回；当前抽屉可继续编辑');
  }
  busy = false;
}

let activeBridge: Bridge;
let focusGroup = '';

export function openFullSettings(bridge: Bridge, focus = ''): void {
  activeBridge = bridge;
  focusGroup = focus;
  if (drawerOpen() && drawerKey() === 'settings') { requestSeq++; closeDrawer(); active = null; return; }
  const seq = ++requestSeq;
  active = openDrawer('完整设置', focus === 'vision' ? 'AI MODELS · READ-EDIT' : 'SETTINGS · SAFE EDIT', '', '', 'settings', { anchor: 'right' });
  const handle = active;
  handle.body.append(node('div', 'setLoading', '正在读取完整设置…'));
  const cancel = node('button', 'btn mini', '取消'); cancel.type = 'button'; cancel.addEventListener('click', () => handle.close());
  const saveBtn = node('button', 'btn mini primary', '保存'); saveBtn.type = 'button'; saveBtn.dataset.settingsSave = '1'; saveBtn.disabled = true;
  saveBtn.addEventListener('click', () => { void save(); });
  const status = node('span', 'drFootHint', '只提交实际变化项'); status.dataset.settingsStatus = '1';
  const count = node('span', 'drFootHint', '没有未保存改动'); count.dataset.settingsCount = '1';
  handle.foot.append(status, count, cancel, saveBtn);
  void bridge.fullSettings().then((model) => {
    if (seq !== requestSeq || !drawerOpen() || drawerKey() !== 'settings' || active !== handle || !handle.root.isConnected) return;
    try { renderModel(model); } catch (e) { setBusy(false, String(e)); }
  }).catch((e) => {
    if (seq === requestSeq && active === handle && handle.root.isConnected) {
      handle.body.replaceChildren(node('div', 'setMissing', '完整设置读取失败：' + String(e)));
      const status = handle.foot.querySelector<HTMLElement>('[data-settings-status]');
      if (status) status.textContent = '读取失败；请关闭后重试';
    }
  });
}
