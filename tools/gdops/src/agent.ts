// 需求管家（控制 agent）模态：把 tools/gdagent 的 agent-plan / agent-run 机读口接到面板上。
// 规矩照 C# 的 AgentChatForm：
//   * 第一击「问一句」只出计划：改配置/预览/查表当场办，要真跑的步骤只列进计划（plan_id）；
//   * 第二击「确认执行」按 plan_id 取回那份计划，逐条重新过白名单闸再跑 —— 必须人手再点一次（两步确认）；
//   * 执行过或作废后就摘掉确认按钮；同一时刻只允许一个管家请求；
//   * 界面不判定任何东西：能不能跑、改了哪些键、闸怎么拦，全看 Python 信封里的 reply/items/results。
import { $, esc } from './util';
import type { Bridge } from './bridge';
import { openModal } from './modal';
import type { AgentJournalRow, AgentPlanItem, AgentPlanResult, AgentRollbackResult, AgentRunItem, AgentRunResult, AgentState } from './types';

let bridge: Bridge | null = null;
let state: AgentState | null = null;
let busy: '' | 'plan' | 'run' | 'state' | 'rb' = '';
let askText = '';
let lastPlan: AgentPlanResult | null = null;
let lastRun: AgentRunResult | null = null;
let pendingId = '';
let armed = false;
let armTimer = 0;
let rollback: AgentRollbackResult | null = null;
let rollbackArmed = false;
let rollbackArmTimer = 0;
let requestSeq = 0;
let wired = false;

function sayOf(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  try { return JSON.stringify(v); } catch { return String(v); }
}

function itemsHtml(items: AgentPlanItem[] | undefined): string {
  if (!items || !items.length) return '';
  return items.map((it, i) =>
    '<div class="agItem"><span class="agNo">〔' + (i + 1) + '〕</span>' + esc(it.desc || '(无描述)') +
    (it.args && it.args.length ? ' <code class="agArgs">← ' + esc(it.args.join(' ')) + '</code>' : '') + '</div>').join('');
}

function resultsHtml(results: AgentRunItem[] | undefined): string {
  if (!results || !results.length) return '';
  return results.map((r, i) => {
    const st = r.status || '';
    const cls = st === '已执行' ? 'asTgOk' : (st === '被拒' || st === '没成' ? 'asTgErr' : 'asTgWarn');
    const exit = r.exit === null || r.exit === undefined ? '—' : String(r.exit);
    return '<div class="agRes ' + cls + '"><span class="agNo">〔' + (i + 1) + '〕</span><b>' + esc(st || '结果') + '</b> · ' +
      esc(r.desc || '') + ' · 退出码 ' + esc(exit) +
      (r.detail ? '<div class="agDetail">' + esc(r.detail).replace(/\n/g, '<br>') + '</div>' : '') + '</div>';
  }).join('');
}

function journalHtml(rows: AgentJournalRow[]): string {
  if (!rows.length) return '<span class="mut">还没有变更记录（state/agent/journal.jsonl 为空）</span>';
  return rows.slice().reverse().map((r) => {
    const op = r.op || '?';
    let desc = '';
    if (r.path) desc = r.path + ' : ' + esc(sayOf(r.old)) + ' → ' + esc(sayOf(r.new));
    else if (op === 'run-plan') desc = '执行计划 · ' + (r.items ?? 0) + ' 项';
    else if (op === 'rollback') desc = '回滚 · ' + (r.items ?? 0) + ' 项';
    return '<div class="agJournal"><span class="mut">' + esc(r.ts || '') + '</span> <b>' + esc(op) + '</b> · ' + desc + '</div>';
  }).join('');
}

function plansHtml(plans: AgentState['plans']): string {
  if (!plans.length) return '<span class="mut">state/agent/plans 里还没有落盘的计划</span>';
  return plans.map((p) =>
    '<div class="agPlanRow" data-plan-row="' + esc(p.id) + '"><code>' + esc(p.id) + '</code> · ' +
    esc(p.created || '') + ' · ' + p.items + ' 步' + (p.reply ? ' · ' + esc(p.reply.length > 60 ? p.reply.slice(0, 60) + '…' : p.reply) : '') +
    ' <button class="btn mini" data-ag="pick" data-pid="' + esc(p.id) + '">用这份</button></div>').join('');
}

function bodyHtml(): string {
  const py = state ? (state.python ? '在位' : '未找到') : '—';
  const runLabel = state ? (state.running ? '有一轮在跑' : '空闲') : '—';
  const chips = '<div class="asHead">' +
    '<span class="asChip' + (state?.python ? ' on' : '') + '">Python <b>' + esc(py) + '</b></span>' +
    '<span class="asChip' + (state?.running ? '' : ' on') + '">运行锁 <b>' + esc(runLabel) + '</b></span>' +
    '<span class="asChip' + (pendingId ? ' on' : '') + '">待确认计划 <b>' + esc(pendingId || '无') + '</b></span>' +
    (busy ? '<span class="asChip"><b class="mwarn">' + (busy === 'plan' ? '正在问管家…' : busy === 'run' ? '正在执行计划…' : '刷新中…') + '</b></span>' : '') +
    '</div>';

  const ask = '<div class="sec">问一句（改配置 / 预览 / 查表会当场办；要真跑一轮的步骤只列成计划，等你确认）</div>' +
    '<div class="agAsk">' +
    '<input id="agAsk" class="setInput" type="text" autocomplete="off" spellcheck="false" value="' + esc(askText) + '"' + (busy ? ' disabled' : '') + '>' +
    '<button class="btn mini" data-ag="ask"' + (busy ? ' disabled' : '') + '>问一句</button>' +
    '</div>' +
    '<div class="mut asNote">比如「周末只刷 CE-5，别碰活动图」。管家不改系统级设置（-Force/-NoElevate/-SkipCleanup 永远不给模型）；模型要 API key（视觉密钥 / DASHSCOPE_API_KEY），被拒会照实报。</div>';

  let reply = '';
  if (lastPlan) {
    const p = lastPlan;
    reply = '<div class="sec">管家回应</div>';
    if (p.reply) reply += '<div class="agReply">' + esc(p.reply).replace(/\n/g, '<br>') + '</div>';
    if (p.why) reply += '<div class="' + (p.ok ? 'mut' : 'mwarn') + '">' + (p.ok ? '说明：' : '原因：') + esc(p.why) + '</div>';
    if (p.items && p.items.length) {
      reply += '<div class="sec">等你当面确认的步骤（第 2 击才会真跑，逐条还要再过一次闸）</div><div class="agPlan">' + itemsHtml(p.items) + '</div>';
    }
    if (p.plan_id) {
      reply += '<div class="mut">计划代号 <code>' + esc(p.plan_id) + '</code>' + (p.created ? ' · 落盘于 ' + esc(p.created) : '') + '</div>';
    } else if (p.items && p.items.length) {
      reply += '<div class="mwarn">步骤列出来了却没落盘（没有 plan_id），所以不能确认执行。</div>';
    }
    if (p.stderr && p.stderr.length) reply += '<div class="agErr mut">' + p.stderr.map((l) => esc(l)).join('<br>') + '</div>';
    if (!p.ok && p.error) reply += '<div class="mwarn">' + esc(p.error) + '</div>';
  }
  if (!reply) reply = '<div class="sec">管家回应</div><span class="mut">还没有问答记录。</span>';

  let plan = '';
  if (pendingId) {
    const n = (lastPlan && lastPlan.plan_id === pendingId && lastPlan.items) ? lastPlan.items.length : 0;
    plan = '<div class="sec">待确认的计划</div><div class="agPending">' +
      '<span>代号 <code>' + esc(pendingId) + '</code></span> ' +
      '<button class="btn mini' + (armed ? ' fire' : '') + '" data-ag="run"' + (busy || state?.running ? ' disabled' : '') + '>' +
      (armed ? '再点一次确认真跑' : ('确认执行' + (n ? '（' + n + ' 步）' : ''))) + '</button> ' +
      '<button class="btn mini" data-ag="drop"' + (busy ? ' disabled' : '') + '>作废这份</button>' +
      (state?.running ? ' <span class="mwarn">运行锁在位：等本轮结束才能确认</span>' : '') +
      '</div>';
  }

  let run = '';
  if (lastRun) {
    const r = lastRun;
    run = '<div class="sec">执行结果' + (r.plan_id ? '（' + esc(r.plan_id) + '）' : '') + '</div>';
    if (r.results && r.results.length) run += resultsHtml(r.results);
    else if (r.ok) run += '<span class="mut">没有需要执行的步骤。</span>';
    if (r.why) run += '<div class="' + (r.ok ? 'mut' : 'mwarn') + '">' + esc(r.why) + '</div>';
    if (r.error) run += '<div class="mwarn">' + esc(r.error) + '</div>';
    if (r.stderr && r.stderr.length) run += '<div class="agErr mut">' + r.stderr.map((l) => esc(l)).join('<br>') + '</div>';
  }

  let rb = '<div class="sec">回滚上次变更（journal 回滚点之后的 set 逆序恢复；恢复本身也记一笔账，可以再回滚）</div>' +
    '<div class="agActions">' +
    '<button class="btn mini" data-ag="rb-dry"' + (busy ? ' disabled' : '') + '>查看待回滚</button>' +
    '<button class="btn mini' + (rollbackArmed ? ' fire' : '') + '" data-ag="rb-run"' + (busy ? ' disabled' : '') + '>' +
    (rollbackArmed ? '再点一次确认回滚' : '回滚上次变更') + '</button>' +
    '</div>';
  if (rollback) {
    const r = rollback;
    const ops = r.ops || [];
    if (ops.length) {
      rb += '<div class="agPlan">' + ops.map((o, i) => '<div class="agItem"><span class="agNo">〔' + (i + 1) + '〕</span>' +
        esc(o.path || '') + ' : ' + esc(sayOf(o.new)) + ' → ' + esc(sayOf(o.old)) + '</div>').join('') + '</div>';
    }
    if (r.why) rb += '<div class="' + (r.ok ? 'mut' : 'mwarn') + '">' + esc(r.why) + '</div>';
    if (r.text) rb += '<div class="agReply">' + esc(r.text) + '</div>';
    if (r.error) rb += '<div class="agErr mwarn">' + esc(r.error) + '</div>';
    if (!ops.length && !r.why && !r.text && r.ok) rb += '<span class="mut">上次回滚之后没有变更。</span>';
  }

  const st = state
    ? '<div class="sec">最近变更（journal 尾 12 条，只读）</div><div class="agJournalList">' + journalHtml(state.journal) + '</div>' +
      '<div class="sec">最近计划（plans，只读）</div><div class="agPlanList">' + plansHtml(state.plans) + '</div>' +
      (state.calls ? '<div class="mut">模型调用账 state/agent/calls.jsonl · ' + state.calls.calls + ' 条</div>' : '')
    : '<div class="sec">状态</div><span class="mwarn">管家状态读不出（agent_state 没回来）。</span>';

  return chips + ask + reply + plan + run +
    '<div class="agActions"><button class="btn mini" data-ag="refresh"' + (busy ? ' disabled' : '') + '>刷新状态</button></div>' + st;
}

function render(): void {
  const body = $('#mBody');
  body.innerHTML = bodyHtml();
  const input = document.getElementById('agAsk') as HTMLInputElement | null;
  if (input) input.addEventListener('input', () => { askText = input.value; });
  if (busy) $('#modal').classList.add('busy');
  else $('#modal').classList.remove('busy');
}

function disarm(): void {
  armed = false;
  if (armTimer) { window.clearTimeout(armTimer); armTimer = 0; }
}

function disarmRollback(): void {
  rollbackArmed = false;
  if (rollbackArmTimer) { window.clearTimeout(rollbackArmTimer); rollbackArmTimer = 0; }
}

async function doRollbackDry(): Promise<void> {
  if (!bridge || busy) return;
  disarmRollback();
  const seq = ++requestSeq;
  busy = 'rb'; render();
  const r = await bridge.agentRollback(true);
  if (seq !== requestSeq) return;
  rollback = r;
  busy = ''; render();
}

async function doRollback(): Promise<void> {
  if (!bridge || busy) return;
  disarmRollback();
  const seq = ++requestSeq;
  busy = 'rb'; render();
  const r = await bridge.agentRollback(false);
  if (seq !== requestSeq) return;
  rollback = r;
  busy = ''; render();
  await refreshState(seq);
}

async function refreshState(seq: number): Promise<void> {
  if (!bridge) return;
  busy = 'state'; render();
  const s = await bridge.agentState();
  if (seq !== requestSeq) return;
  state = s;
  busy = ''; render();
}

async function doAsk(): Promise<void> {
  if (!bridge || busy) return;
  const text = askText.trim();
  if (!text) return;
  disarm();
  const seq = ++requestSeq;
  busy = 'plan'; render();
  const r = await bridge.agentPlan(text);
  if (seq !== requestSeq) return;
  lastPlan = r;
  lastRun = null;
  if (r.ok && r.plan_id) pendingId = r.plan_id; else pendingId = '';
  if (r.ok) askText = '';
  busy = ''; render();
  await refreshState(seq);
}

async function doRun(): Promise<void> {
  if (!bridge || busy || !pendingId) return;
  const planId = pendingId;
  disarm();
  const seq = ++requestSeq;
  busy = 'run'; render();
  const r = await bridge.agentRun(planId);
  if (seq !== requestSeq) return;
  lastRun = r;
  pendingId = '';
  busy = ''; render();
  await refreshState(seq);
}

export function openAgent(b: Bridge): void {
  bridge = b;
  requestSeq++;
  disarm();
  disarmRollback();
  busy = '';
  lastPlan = null; lastRun = null; pendingId = '';
  rollback = null;
  askText = '';
  openModal('需求管家 · AGENT', '');
  const modal = $('#modal');
  modal.classList.add('assist');
  modal.classList.add('agentModal');
  const body = $('#mBody');
  if (!wired) {
    wired = true;
    body.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest('[data-ag]') as HTMLElement | null;
      if (!t) return;
      const ag = t.dataset.ag;
      if (ag === 'refresh') { void refreshState(requestSeq); return; }
      if (ag === 'ask') { void doAsk(); return; }
      if (ag === 'drop') { pendingId = ''; disarm(); render(); return; }
      if (ag === 'pick') {
        const pid = t.dataset.pid || '';
        if (pid) { pendingId = pid; disarm(); lastPlan = null; render(); }
        return;
      }
      if (ag === 'run') {
        if (!pendingId || busy) return;
        if (state?.running) return;
        if (!armed) {
          armed = true;
          if (armTimer) window.clearTimeout(armTimer);
          armTimer = window.setTimeout(() => { armed = false; armTimer = 0; render(); }, 5000);
          render();
          return;
        }
        void doRun();
        return;
      }
      if (ag === 'rb-dry') { void doRollbackDry(); return; }
      if (ag === 'rb-run') {
        if (busy) return;
        if (!rollbackArmed) {
          rollbackArmed = true;
          if (rollbackArmTimer) window.clearTimeout(rollbackArmTimer);
          rollbackArmTimer = window.setTimeout(() => { rollbackArmed = false; rollbackArmTimer = 0; render(); }, 5000);
          render();
          return;
        }
        void doRollback();
      }
    });
    body.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.target as HTMLElement).id === 'agAsk') { e.preventDefault(); void doAsk(); }
    });
  }
  render();
  void refreshState(requestSeq);
}
