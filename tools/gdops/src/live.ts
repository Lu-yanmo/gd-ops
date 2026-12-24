// 实况：轮询核内 summary（状态真身）+ Rust 快照（日志/截图/进程/运行锁），灌进状态机。
// 只在这里做「协议/文件 → 状态机」的映射；渲染层照旧订阅事件。
import type { Bridge } from './bridge';
import type { Level, Snapshot } from './types';
import * as S from './state';
import { esc, emit, humanAge, pad } from './util';
import { parseLine, lineHtml } from './logline';
import { chain, onChainEnd, onChainLine, syncChainButtons, wireChain } from './chain';

let seen = new Set<string>();
let curFile = '';
let polling = false;
let streaming = false;   // 预演流进行中：暂停快照重灌日志，免得流到一半被新日志文件整页替换
let pendingEnd: { lv: 'OK' | 'WARN'; msg: string } | null = null;  // 整页重灌后要把「预演结束」补回面板
let warned = { summary: false, snapshot: false };
let bound: Bridge | null = null;

// 控制动作之后要立刻看到新状态：借同一条 tick（summary→snapshot），不必等下一个 6s 拍。
export function kick(): void {
  if (bound) void tick(bound);
}

export async function startLive(bridge: Bridge): Promise<void> {
  bound = bridge;
  wireChain(bridge, {
    setStreaming: (v) => {
      streaming = v;
      if (v) pendingEnd = null;
    },
    refresh: () => { void tick(bridge); },
  });
  bridge.onChainLine((stream, line) => onChainLine(stream, line));
  bridge.onChainEnd((p) => { pendingEnd = onChainEnd(p); });
  syncChainButtons();
  const first = await bridge.snapshot(true);
  if (first && first.ok) apply(first);
  else {
    const chip = document.getElementById('modeChip');
    if (chip) { chip.textContent = '本地实况 · 根目录未找到'; chip.classList.add('live'); }
    const core = document.getElementById('coreChip');
    if (core) core.textContent = '—';
    const beat = document.getElementById('svBeat');
    if (beat) beat.textContent = '—';
    const dot = document.getElementById('svDot');
    if (dot) dot.className = 'dot warn';
    const mt = document.getElementById('modeTag');
    if (mt) mt.textContent = 'LOCAL · 实况（根目录未找到）';
    S.pushLogs([{ lv: 'WARN', html: lineHtml('WARN', '快照不可用：找不到仓库根目录（把 gdops.exe 放进仓库，或设 GDOPS_ROOT）') }]);
  }
  await tick(bridge);
  window.setInterval(() => { void tick(bridge); }, 6000);
}

async function tick(bridge: Bridge): Promise<void> {
  if (polling) return;
  polling = true;
  try {
    // 先 summary 后 snapshot：summary 会重建游戏卡（插件注册表驱动），snapshot 再补计划行/日志/锁。
    const m = await bridge.summary();
    if (m) S.applySummary(m);
    else if (!warned.summary && bridge.mode === 'live') {
      warned.summary = true;
      const why = bridge.summaryError ? bridge.summaryError() : null;
      S.pushLog('WARN', '内核 summary 读不出' + (why ? '：' + why : '（panel-cs.exe 未编译，或插件注册表为空/损坏）'));
    }
    const snap = await bridge.snapshot(true);
    if (snap && snap.ok) apply(snap);
    else if (!warned.snapshot) {
      warned.snapshot = true;
      S.pushLog('WARN', '现场快照读不出：日志/截图/进程/运行锁这次是空读数');
    }
  } finally {
    polling = false;
  }
}

function apply(s: Snapshot): void {
  applyPlans(s);
  applyTopbar(s);
  applyLivePanel(s);
  applyLastRound(s);
  applyTicker(s);
  seedLog(s);
}

// 跑马灯：今日条数/成功率/版本/活动门/日志年龄/监督心跳 —— 全读 S.model（核内 summary 真身）。
function applyTicker(s: Snapshot): void {
  const train = document.getElementById('train');
  if (!train) return;
  const d = new Date();
  const today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());

  // history 退化：只数今日条数 + 成功率。协议 v2 没有 history 族，历史只来自快照 s.history。
  const hist = s.history || [];
  const rows = hist.filter((r) => r.time.slice(0, 10) === today);
  const ok = rows.filter((r) => r.status === 'ok').length;
  const pct = rows.length ? Math.round((ok / rows.length) * 100) : 0;

  // GATE：注册表里的每一路，取第一条 ok/warn 门（不写死 ark；无注册表门时显示 —）
  let gate = '—';
  if (S.model) {
    const byGame = S.model.gates.find((g) => S.GAME_IDS.includes(g.game) && (g.kind === 'ok' || g.kind === 'warn'));
    if (byGame) gate = byGame.text;
  }

  // SUPERVISOR：从 S.model.sv 取文本（无数值 ageSecs/beats）
  let svText = '无监督心跳文件';
  if (S.model?.sv) {
    svText = S.model.sv.text || '监督心跳';
    if (S.model.sv.details?.length) svText += ' · ' + S.model.sv.details.join(' · ');
  }

  const items = [
    'TODAY <b>' + rows.length + ' 条</b>',
    'OK <b>' + pct + '%</b>',
    'KERNEL <b>v' + esc(s.version || '?') + '</b>',
    'GATE <b>' + esc(gate) + '</b>',
    'RUN <b>' + (s.run && s.run.alive ? 'pid ' + s.run.pid : 'idle') + '</b>',
    'LOG <b>' + (s.log ? humanAge(s.log.ageSecs) + '前' : '—') + '</b>',
    'SUPERVISOR <b>' + esc(svText) + '</b>',
    'MODE <b>受控</b>',
  ];
  const half = items.map((x) => '<span>' + x + '</span>').join('');
  train.innerHTML = half + half;
}

// 计划行：从日志头（s.log.head）解析，不再读 Rust 侧 plans 字段（已裁掉）。
function applyPlans(s: Snapshot): void {
  if (!s.log?.head?.length) return;
  let changed = false;
  for (const k of S.GAME_IDS) {
    const g = S.GAMES[k];
    if (!g) continue;
    // 从 head 里按游戏 id 找方案行（格式：<mode> · <stage> · <reason>，或 实例[xxx]）
    const raw = s.log.head.find((line) => line.includes(k) && /^(event|idle|dry)\b/.test(line.trim())) ?? null;
    const p = shortPlan(raw, k);
    if (p && g.plan !== p) { g.plan = p; changed = true; }
  }
  if (changed) emit('games');
}

// 方案行很长（含活动起止/理由），卡片只留「模式 · 关键锚」。不写死游戏 id：
// 有关卡号的方案（如 ark 的 UR-8）显示「模式 · 关卡」，有实例名的（如 r1999 的 实例[日常]）显示「模式 · 实例」，
// 其余截断到 24 字。注册表里新加的游戏照此自动适配。
function shortPlan(raw: string | null, _game: string): string | null {
  if (!raw) return null;
  const mode = (raw.match(/^([a-z0-9-]+)/) || [])[1] || '';
  const stage = raw.match(/(TL|CE|LS|AP|SK|PR|CA|GT|UR)-?\d+/i);
  const inst = raw.match(/实例\[([^\]]+)\]/);
  if (stage) return (mode ? mode + ' · ' : '') + stage[0] + ' 全刷';
  if (inst) return (mode ? mode + ' · ' : '') + inst[1];
  const cut = raw.split(/[—→]/)[0].trim();
  return cut.length > 24 ? cut.slice(0, 24) + '…' : cut;
}

// 顶栏：模式芯片/核心版本/监督心跳（从 S.model.sv 文本；缺 SV 家族时 dot=warn）。
function applyTopbar(s: Snapshot): void {
  const chip = document.getElementById('modeChip');
  if (chip) { chip.textContent = '本地实况 LIVE · 受控'; chip.classList.add('live'); }
  const core = document.getElementById('coreChip');
  if (core) core.textContent = '受控 · v' + (s.version || '?');
  const beat = document.getElementById('svBeat');
  const dot = document.getElementById('svDot');
  if (beat) {
    if (S.model?.sv) {
      const sv = S.model.sv;
      beat.textContent = sv.text || '监督心跳';
      if (sv.details?.length) beat.textContent += ' · ' + sv.details.join(' · ');
      if (dot) dot.className = 'dot';
    } else {
      beat.textContent = '无监督心跳文件';
      if (dot) dot.className = 'dot warn';
    }
  }
  const mt = document.getElementById('modeTag');
  if (mt) mt.textContent = 'LOCAL · 本地实况 · 面板受控';
  const pt = document.getElementById('platTag');
  if (pt) pt.textContent = 'GDCore-K2.1 · v' + (s.version || '?') + ' · ' + s.platform + '/' + s.arch;
}

// 实况面板：运行锁是"这一轮在不在跑"的唯一真身；预演（chain）是面板自己起的 -DryRun，单独一档。
function applyLivePanel(s: Snapshot): void {
  // 运行锁只读视图（state\running.json）
  S.setRun(s.run || null);
  const runAlive = !!(s.run && s.run.alive);
  const busy = s.log ? s.log.ageSecs < 30 : false;
  S.live.state = chain.running ? 'dry-run' : (runAlive ? 'busy' : (busy ? 'busy' : 'idle'));
  // alive 文案：跑着则 pid+tag，否则 none
  S.live.alive = runAlive ? 'pid ' + s.run!.pid + ' · tag ' + (s.run!.tag || '?') : 'none';
  S.live.age = s.log ? humanAge(s.log.ageSecs) : '—';
  S.live.action = chain.running ? 'dry-run · pid ' + chain.pid : (runAlive ? 'run · pid ' + (s.run ? s.run.pid : 0) : 'none');
  S.live.hot = false;
  // vcalls：summary 无 vision 字段，留快照读数（若有）
  S.live.vcalls = s.vision ? 'calls.jsonl · ' + s.vision.calls + ' 条 · ' + humanAge(s.vision.ageSecs) + '前' : '—';
  emit('live');
}

function applyLastRound(s: Snapshot): void {
  if (s.lastNotice && s.lastNotice.time) {
    const ln = s.lastNotice;
    const first = (ln.text || '').split('\n').map((x) => x.trim()).find((x) => x.length > 0) || '';
    const tag = ln.level === 'ERROR' ? 'mcrit' : (ln.level === 'WARN' ? 'mwarn' : 'mok');
    S.setLastRound('上一轮：<b>' + esc(ln.time) + '</b> · <span class="' + tag + '">' + esc(ln.level) + '</span> · ' + esc(first));
    return;
  }
  const last = (s.history || [])[(s.history || []).length - 1];
  if (last) {
    const tag = last.status === 'ok' ? 'mok' : 'mcrit';
    S.setLastRound('上一轮：<b>' + esc(last.time) + '</b> · <span class="' + tag + '">' + esc(last.game + ' ' + last.status) + '</span> · ' + esc(last.detail));
  }
}

function seedLog(s: Snapshot): void {
  if (streaming || !s.log) return;
  let didReset = false;
  if (s.log.name !== curFile) {
    curFile = s.log.name;
    seen.clear();
    S.resetLog();
    didReset = true;
  }
  if (seen.size > 4000) seen = new Set(s.log.tail);
  const add: { lv: Level; html: string }[] = [];
  for (const raw of s.log.tail) {
    if (!raw || seen.has(raw)) continue;
    seen.add(raw);
    add.push(parseLine(raw));
  }
  S.pushLogs(add);
  // 预演结束后快照会切到这一轮自己的 run-*.log：整页重灌后把结论行补回末尾。
  if (didReset && pendingEnd) { S.pushLog(pendingEnd.lv, pendingEnd.msg); pendingEnd = null; }
}