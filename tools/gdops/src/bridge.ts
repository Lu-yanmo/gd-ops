// 桥接层：UI 只依赖这个接口。web 浏览器走 DemoBridge（演示数据，与原型逐字同源）；
// Tauri 壳走 TauriBridge（mode=live：状态走核内 summary，控制走内核 verb / 入口脚本）。
// shell 表示宿主（web 浏览器 / tauri 桌面壳），mode 表示内核（demo 演示 / live 真实）。
import type { ActResult, AgentPlanResult, AgentRollbackResult, AgentRunResult, AgentState, AppInfo, AssistState, CaptureFrame, GameId, SettingsEdit, SettingsModel, Snapshot } from './types';
import type { SummaryModel } from './summary';
import { parseSummary } from './summary';
import { esc, humanAge, pad } from './util';

export type ChainStart = { ok: boolean; pid?: number; script?: string; error?: string };
export type ChainEnd = { code: number; secs: number; lines: number };

export interface Bridge {
  shell: 'web' | 'tauri';
  mode: 'demo' | 'live';
  appInfo(): Promise<AppInfo>;
  snapshot(fresh?: boolean): Promise<Snapshot | null>;  // 只读实况；浏览器/demo 恒 null
  captureFrame(game: GameId): Promise<CaptureFrame>;    // 实时画面独立通道；不读配置值到前端
  summary(fresh?: boolean): Promise<SummaryModel | null>; // 核内协议 v2（状态真身）；demo 恒 null
  summaryError?(): string | null;   // 上次 summary 失败的原因（如 panel-cs.exe 未编译），供日志显示
  chainRun(kind: 'dry'): Promise<ChainStart>;         // 起一轮 -DryRun 预演（只有 Tauri 壳能起）
  chainStop(): Promise<boolean>;                      // 结束本应用起的进程树
  onChainLine(cb: (stream: string, line: string) => void): void;
  onChainEnd(cb: (p: ChainEnd) => void): void;
  dryRun(): Promise<string>;         // 今天会跑什么 → 模态 HTML
  health(): Promise<string>;         // 环境体检 → 模态 HTML
  openLogDir(): Promise<string>;     // 打开日志目录
  visionAsk(): Promise<string>;      // 只问不点（说明/演示）
  visionAskLive(game: string | null): Promise<ActResult>;  // 真跑 vision-ask.ps1
  latestShot(): Promise<string>;     // 看最新截图
  fullSettings(): Promise<SettingsModel>;   // 完整设置（安全结构化投影）
  diagnostics(): Promise<string>;    // 诊断打包
  auditEvidence(): Promise<string>;  // 活动审计证据
  setSwitch(key: string, on: boolean): Promise<void>;
  ack1999(): Promise<void>;          // demo 用；live 走 markFlag
  shopMark(game: GameId, on: boolean): Promise<void>;      // demo 用；live 走 markFlag
  startRound(games: string | null): Promise<ActResult>;    // 真点火（task 优先，退回自提权入口）
  stopRound(): Promise<ActResult>;                          // run-via-task.ps1 -Stop
  markFlag(flag: string): Promise<ActResult>;              // -<flag> -DryRun -NoElevate
  rescheduleTimes(times: string[]): Promise<ActResult>;    // reschedule-daily.ps1（自提权）
  /* 助手通道（MAA / M9A）：读现状、改计划、几枚真操作。demo 恒不可用。 */
  assistState(): Promise<AssistState | null>;
  assistSavePlan(edits: SettingsEdit[]): Promise<ActResult>;
  assistM9aSwitch(id: string, name: string): Promise<ActResult>;
  assistM9aSaveInstance(id: string, name: string, patch: Record<string, unknown>): Promise<ActResult>;
  assistMaaSetTask(kind: string, enable: boolean): Promise<ActResult>;
  assistMaaSetAll(enable: boolean): Promise<ActResult>;
  /* 右侧二级框：一条 MAA 任务的若干键（原位改写；MAA 在跑拒写） */
  assistMaaSaveTask(idx: number, taskType: string, name: string, patch: Record<string, unknown>, base: Record<string, unknown>): Promise<ActResult>;
  assistMaaClose(): Promise<ActResult>;
  assistArkStart(): Promise<ActResult>;
  assistM9aStop(): Promise<ActResult>;
  assistMumuStart(): Promise<ActResult>;
  assistMumuStop(): Promise<ActResult>;
  assistM9aUpdate(): Promise<ActResult>;
  /* 需求管家（tools/gdagent 的 agent-plan / agent-run 机读口 + state/agent 只读视图）。demo 恒不可用。 */
  agentState(): Promise<AgentState | null>;
  agentPlan(ask: string): Promise<AgentPlanResult>;
  agentRun(planId: string): Promise<AgentRunResult>;
  agentRollback(dry: boolean): Promise<AgentRollbackResult>;
}

const DEMO_INFO: AppInfo = { app: 'gd-ops', version: '0.1.0', platform: 'web', arch: '—' };

// 模态文案与原型 hud.html 逐字同源；真实实现接内核后由 TauriBridge 返回现量。
export class DemoBridge implements Bridge {
  shell: 'web' | 'tauri' = 'web';
  mode: 'demo' | 'live' = 'demo';
  async appInfo(): Promise<AppInfo> { return DEMO_INFO; }
  async snapshot(): Promise<Snapshot | null> { return null; }
  async captureFrame(_game: GameId): Promise<CaptureFrame> {
    return { ok: false, state: 'unsupported', error: '浏览器演示模式不捕获真实游戏画面' };
  }
  async summary(): Promise<SummaryModel | null> { return null; }
  summaryError(): string | null { return null; }
  async chainRun(_kind: 'dry'): Promise<ChainStart> { return { ok: false, error: '浏览器演示模式不起进程（桌面壳里才有预演）' }; }
  async chainStop(): Promise<boolean> { return false; }
  onChainLine(_cb: (stream: string, line: string) => void): void { /* 演示无流 */ }
  onChainEnd(_cb: (p: ChainEnd) => void): void { /* 演示无流 */ }
  async dryRun(): Promise<string> {
    return '<div class="sec">ARK · 方案 event</div>活动 SideStory · 全刷 <code>TL-9</code>；队列 <code>StartUp/Recruit/Infrast/Mall/Award</code> + <code>Fight</code>；长草轮追加 <code>farmTargets</code> 材料补刷。<div class="sec">R1999 · 方案 idle</div>实例日常十项：常规作战 / 银行购物 / 智能均衡刷材料 / … / 关闭游戏；末尾活动审计闸。<div class="sec">门</div>活动门自证（ark-event-probe）· 商店标记 · 1999 主线 ack。<br>真实实现：daily-clear.ps1 -DryRun，只预演不点火。';
  }
  async health(): Promise<string> {
    return '<div class="sec">环境</div>三态 ok · 屏保已 unarm · 版本 K2.1 · 内核 live<div class="sec">进程</div>MAA 未跑 · MuMu 未跑 · 监督 pid 4321<div class="sec">今日判定</div>ark ok / r1999 ok（19:30 轮）<div class="sec">模块 / 门 / 历史</div>模块注册表 2 路在位 · 活动门绿 · history.csv 尾 5 行见历史页<br>演示读数，真实实现调 status.ps1。';
  }
  async openLogDir(): Promise<string> {
    return '<code>logs/</code> · 命名 <code>run-YYYYMMDD-HHMMSS-daily-{auto|manual}.log</code><br>真实实现：Process.Start explorer.exe logs（panel 现有按钮同行为）。<br>演示环境不真正打开资源管理器。';
  }
  async visionAsk(): Promise<string> {
    return 'tools/vision-ask.ps1 · 拍临时图问模型，不注入任何点击。<br>临时图 <code>state/rescue/ask-MMdd-HHmmss-&lt;kind&gt;.png</code> 用完即删。';
  }
  async latestShot(): Promise<string> {
    return '取 <code>state/rescue/*-before.png</code> 与 <code>state/vision/ark-launcher-*.png</code> 按 LastWriteTime 最新一枚；<code>calls.jsonl</code> 的 image 字段反查请求。<br>演示占位帧，不真读图。';
  }
  async fullSettings(): Promise<SettingsModel> {
    const item = (key: string, label: string, control: SettingsModel['groups'][number]['items'][number]['control'], value: unknown, choices: SettingsModel['groups'][number]['items'][number]['choices'] = []): SettingsModel['groups'][number]['items'][number] =>
      ({ key, label, control, value, base: value, choices, status: 'known', writable: control !== 'readonly' && control !== 'secret', danger: false, hint: '演示配置；桌面壳读取真实安全投影' });
    return { ok: true, settingsPresent: true, note: '浏览器演示模式不写配置', groups: [
      { id: 'runtime', label: '运行与监督', hint: '演示控件', items: [item('runtime.retryOnce', '失败重试一次', 'toggle', true), item('runtime.supervisor', '启用监督进程', 'toggle', false)] },
      { id: 'ark', label: '明日方舟', hint: '演示控件', items: [item('ark.defaultStage', '默认关卡', 'multi', '1-7', [{ value: '1-7', label: '1-7' }]), { ...item('ark.farmTargets', '补刷材料目标', 'farm', [], [{ value: 'material', label: '示例材料' }]), stageChoices: [{ value: '1-7', label: '1-7' }] }] },
      { id: 'paths', label: '路径与部署', hint: '只报状态', items: [item('paths.maaDir', 'MAA 目录', 'readonly', '已配置'), item('runtime.visionApiKey', '视觉密钥', 'secret', '未配置')] },
    ] };
  }
  async diagnostics(): Promise<string> {
    return '门账（静态 Check 现量）：<code>test-ark 56 · test-r1999 46 · test-modules 90 · test-lib 43</code> · check-ps51 编码/行尾守卫。<br>打包到桌面 / 先打临时目录（panel-cs 诊断页同行为）。演示不真打包。';
  }
  async auditEvidence(): Promise<string> {
    return '<code>state/1999-progress-audit/</code> · ts/eventKey/verdict/acked/png<br><code>ask-*.json</code> 提示词 + <code>calls.jsonl</code> 模型调用账。<br>最近 verdict=yes · png=audit-1109-1815.png（演示）。';
  }
  async setSwitch(_key: string, _on: boolean): Promise<void> { /* 演示：状态翻转与日志在 state 层 */ }
  async ack1999(): Promise<void> { /* 演示 */ }
  async shopMark(_game: GameId, _on: boolean): Promise<void> { /* 演示 */ }
  async visionAskLive(_game: string | null): Promise<ActResult> { return { ok: false, error: '浏览器演示模式不起进程' }; }
  async startRound(_games: string | null): Promise<ActResult> { return { ok: false, error: '浏览器演示模式不起进程（桌面壳里才点火）' }; }
  async stopRound(): Promise<ActResult> { return { ok: false, error: '浏览器演示模式没有可停的轮' }; }
  async markFlag(_flag: string): Promise<ActResult> { return { ok: false, error: '浏览器演示模式不写门状态' }; }
  async rescheduleTimes(_times: string[]): Promise<ActResult> { return { ok: false, error: '浏览器演示模式不重注册定时' }; }
  async assistState(): Promise<AssistState | null> { return null; }
  async assistSavePlan(_edits: SettingsEdit[]): Promise<ActResult> { return { ok: false, error: '浏览器演示模式不改配置' }; }
  async assistM9aSwitch(_id: string, _name: string): Promise<ActResult> { return { ok: false, error: '浏览器演示模式不起进程' }; }
  async assistM9aSaveInstance(_id: string, _name: string, _patch: Record<string, unknown>): Promise<ActResult> { return { ok: false, error: '浏览器演示模式不改配置' }; }
  async assistMaaSetTask(_kind: string, _enable: boolean): Promise<ActResult> { return { ok: false, error: '浏览器演示模式不改配置' }; }
  async assistMaaSetAll(_enable: boolean): Promise<ActResult> { return { ok: false, error: '浏览器演示模式不改配置' }; }
  async assistMaaSaveTask(_idx: number, _taskType: string, _name: string, _patch: Record<string, unknown>, _base: Record<string, unknown>): Promise<ActResult> { return { ok: false, error: '浏览器演示模式不改配置' }; }
  async assistMaaClose(): Promise<ActResult> { return { ok: false, error: '浏览器演示模式不起进程' }; }
  async assistArkStart(): Promise<ActResult> { return { ok: false, error: '浏览器演示模式不起进程' }; }
  async assistM9aStop(): Promise<ActResult> { return { ok: false, error: '浏览器演示模式不起进程' }; }
  async assistMumuStart(): Promise<ActResult> { return { ok: false, error: '浏览器演示模式不起进程' }; }
  async assistMumuStop(): Promise<ActResult> { return { ok: false, error: '浏览器演示模式不起进程' }; }
  async assistM9aUpdate(): Promise<ActResult> { return { ok: false, error: '浏览器演示模式不起进程' }; }
  async agentState(): Promise<AgentState | null> { return null; }
  async agentPlan(_ask: string): Promise<AgentPlanResult> { return { ok: false, error: '浏览器演示模式没有需求管家（tools/gdagent 只在桌面壳里跑）' }; }
  async agentRun(_planId: string): Promise<AgentRunResult> { return { ok: false, error: '浏览器演示模式没有需求管家' }; }
  async agentRollback(_dry: boolean): Promise<AgentRollbackResult> { return { ok: false, error: '浏览器演示模式没有需求管家' }; }
}

interface Invoke { (cmd: string, args?: Record<string, unknown>): Promise<unknown> }
type Listen = (evt: string, cb: (e: { payload: unknown }) => void) => Promise<() => void>;

function todayStr(): string {
  const d = new Date();
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
const mb = (n: number): string => (n / 1048576).toFixed(1) + ' MB';

// Tauri 壳：app_info 走 Rust 现量；其余读数走 live_snapshot（只读，不点火）。
export class TauriBridge extends DemoBridge {
  private invoke: Invoke;
  private listen?: Listen;
  private cache: Snapshot | null = null;
  constructor(invoke: Invoke, listen?: Listen) {
    super();
    this.invoke = invoke;
    this.listen = listen;
    this.shell = 'tauri';
    this.mode = 'live';
  }

  override async appInfo(): Promise<AppInfo> {
    try {
      const raw = await this.invoke('app_info');
      const v = raw as Partial<AppInfo>;
      return {
        app: typeof v.app === 'string' ? v.app : DEMO_INFO.app,
        version: typeof v.version === 'string' ? v.version : DEMO_INFO.version,
        platform: typeof v.platform === 'string' ? v.platform : DEMO_INFO.platform,
        arch: typeof v.arch === 'string' ? v.arch : DEMO_INFO.arch,
        autodry: v.autodry === true,
        autoassist: v.autoassist === true,
        autotab: typeof v.autotab === 'string' ? v.autotab : undefined,
        autosel: typeof v.autosel === 'string' ? v.autosel : undefined,
        autodrawer: typeof v.autodrawer === 'string' ? v.autodrawer : undefined,
      };
    } catch { return DEMO_INFO; }
  }

  override async snapshot(fresh = false): Promise<Snapshot | null> {
    if (!fresh && this.cache) return this.cache;
    try {
      const raw = await this.invoke('live_snapshot');
      const v = raw as Snapshot;
      if (v && typeof v.ok === 'boolean') { this.cache = v; return v; }
      return this.cache;
    } catch { return this.cache; }
  }

  override async captureFrame(game: GameId): Promise<CaptureFrame> {
    try {
      const raw = await this.invoke('live_capture', { game });
      const v = raw as CaptureFrame;
      const states: CaptureFrame['state'][] = ['ready', 'dark', 'connecting', 'paused', 'missing', 'minimized', 'offline', 'failed', 'unsupported'];
      if (!v || typeof v.ok !== 'boolean' || !states.includes(v.state)
        || (v.source !== undefined && v.source !== 'window' && v.source !== 'adb')
        || (v.ok && v.source === undefined)) {
        return { ok: false, state: 'failed', error: '实时画面回执形态异常' };
      }
      if (v.ok) {
        const validStamp = Number.isSafeInteger(v.capturedAt) && (v.capturedAt as number) > 0
          && (v.capturedAt as number) <= Date.now();
        if (typeof v.image !== 'string' || !/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(v.image)
          || v.image.length > 24_000_000 || !validStamp
          || !Number.isInteger(v.width) || !Number.isInteger(v.height)
          || (v.width as number) <= 0 || (v.height as number) <= 0
          || (v.captureMs !== undefined && (!Number.isFinite(v.captureMs) || v.captureMs < 0))
          || (v.encodedBytes !== undefined && (!Number.isInteger(v.encodedBytes) || v.encodedBytes <= 0))) {
          return { ok: false, state: 'failed', error: '实时画面数据校验失败' };
        }
      } else if (v.image !== undefined) {
        return { ok: false, state: 'failed', error: '失败回执不应携带画面' };
      }
      return v;
    } catch (e) {
      return { ok: false, state: 'failed', error: String(e) };
    }
  }

  private summaryErr: string | null = null;

  // 状态真身：核内 emit-panel-summary（协议 v2）。解析失败就回 null，让上层显示"读不出"而不是旧值装新。
  override async summary(): Promise<SummaryModel | null> {
    try {
      const raw = await this.invoke('panel_summary');
      const m = parseSummary(raw);
      this.summaryErr = m ? null : '内核 summary 返回了无法解析的形态';
      return m;
    } catch (e) {
      // 缺 panel-cs.exe / 找不到根 / 内核 verb 失败时把原因留下来，不让上层只显示一句模糊的"读不出"。
      this.summaryErr = String(e);
      return null;
    }
  }

  override summaryError(): string | null { return this.summaryErr; }

  private async act(cmd: string, args?: Record<string, unknown>): Promise<ActResult> {
    try {
      const r = await this.invoke(cmd, args);
      const v = r as ActResult;
      if (v && typeof v.ok === 'boolean') return v;
      return { ok: false, error: cmd + ' 返回形态异常' };
    } catch (e) {
      // Tauri 拒绝时会带 Rust 侧的 Err 字符串（找不到根/缺 CLI/锁占用…），原样透出。
      return { ok: false, error: String(e) };
    }
  }

  override async startRound(games: string | null): Promise<ActResult> {
    return this.act('start_round', { games });
  }

  override async stopRound(): Promise<ActResult> {
    return this.act('stop_round');
  }

  override async markFlag(flag: string): Promise<ActResult> {
    return this.act('mark_flag', { flag });
  }

  override async rescheduleTimes(times: string[]): Promise<ActResult> {
    return this.act('reschedule', { times });
  }

  override async visionAskLive(game: string | null): Promise<ActResult> {
    return this.act('vision_ask_live', { game });
  }

  override async assistState(): Promise<AssistState | null> {
    try {
      const raw = await this.invoke('assist_state');
      const v = raw as AssistState;
      if (v && typeof v.settingsPresent === 'boolean') return v;
      return null;
    } catch { return null; }
  }

  override async fullSettings(): Promise<SettingsModel> {
    const raw = await this.invoke('assist_full_settings');
    const v = raw as Partial<SettingsModel> | null;
    if (!v || v.ok !== true || typeof v.settingsPresent !== 'boolean' || !Array.isArray(v.groups)) {
      throw new Error('完整设置回执形态异常');
    }
    const controls = new Set(['select', 'multi', 'toggle', 'readonly', 'secret', 'secretEdit', 'weekday', 'farm', 'text']);
    for (const group of v.groups) {
      if (!group || typeof group.id !== 'string' || typeof group.label !== 'string' || typeof group.hint !== 'string' || !Array.isArray(group.items)) {
        throw new Error('完整设置分组形态异常');
      }
      for (const item of group.items) {
        if (!item || typeof item.key !== 'string' || typeof item.label !== 'string' || !controls.has(item.control)
          || !Array.isArray(item.choices) || typeof item.writable !== 'boolean' || typeof item.danger !== 'boolean'
          || typeof item.hint !== 'string' || !['known', 'missing', 'wrong_type'].includes(item.status)
          || !Object.prototype.hasOwnProperty.call(item, 'value') || !Object.prototype.hasOwnProperty.call(item, 'base')) {
          throw new Error('完整设置配置项形态异常');
        }
      }
    }
    return v as SettingsModel;
  }

  override async assistSavePlan(edits: SettingsEdit[]): Promise<ActResult> {
    return this.act('assist_save_plan', { edits });
  }

  override async assistM9aSwitch(id: string, name: string): Promise<ActResult> {
    return this.act('assist_m9a_switch', { id, name });
  }

  override async assistM9aSaveInstance(id: string, name: string, patch: Record<string, unknown>): Promise<ActResult> {
    return this.act('assist_m9a_save_instance', { id, name, patch });
  }

  override async assistMaaSetTask(kind: string, enable: boolean): Promise<ActResult> {
    return this.act('assist_maa_set_task', { kind, enable });
  }

  override async assistMaaSetAll(enable: boolean): Promise<ActResult> {
    return this.act('assist_maa_set_all', { enable });
  }

  override async assistMaaSaveTask(idx: number, taskType: string, name: string, patch: Record<string, unknown>, base: Record<string, unknown>): Promise<ActResult> {
    return this.act('assist_maa_save_task', { idx, taskType, name, patch, base });
  }

  override async assistMaaClose(): Promise<ActResult> { return this.act('assist_maa_close'); }
  override async assistArkStart(): Promise<ActResult> { return this.act('assist_ark_start'); }
  override async assistM9aStop(): Promise<ActResult> { return this.act('assist_m9a_stop'); }
  override async assistMumuStart(): Promise<ActResult> { return this.act('assist_mumu_start'); }
  override async assistMumuStop(): Promise<ActResult> { return this.act('assist_mumu_stop'); }
  override async assistM9aUpdate(): Promise<ActResult> { return this.act('assist_m9a_update'); }

  override async agentState(): Promise<AgentState | null> {
    try {
      const raw = await this.invoke('agent_state');
      const v = raw as Partial<AgentState> | null;
      if (!v || v.ok !== true) return null;
      return {
        ok: true,
        python: typeof v.python === 'string' ? v.python : null,
        running: v.running === true,
        busy: v.busy === true,
        journal: Array.isArray(v.journal) ? v.journal : [],
        plans: Array.isArray(v.plans) ? v.plans : [],
        calls: v.calls,
      };
    } catch { return null; }
  }

  override async agentPlan(ask: string): Promise<AgentPlanResult> {
    try {
      const raw = await this.invoke('agent_plan', { ask });
      const v = raw as Partial<AgentPlanResult> | null;
      if (v && typeof v.ok === 'boolean') return v as AgentPlanResult;
      return { ok: false, error: 'agent_plan 返回形态异常' };
    } catch (e) { return { ok: false, error: String(e) }; }
  }

  override async agentRun(planId: string): Promise<AgentRunResult> {
    try {
      const raw = await this.invoke('agent_run', { planId });
      const v = raw as Partial<AgentRunResult> | null;
      if (v && typeof v.ok === 'boolean') return v as AgentRunResult;
      return { ok: false, error: 'agent_run 返回形态异常' };
    } catch (e) { return { ok: false, error: String(e) }; }
  }

  override async agentRollback(dry: boolean): Promise<AgentRollbackResult> {
    try {
      const raw = await this.invoke('agent_rollback', { dry });
      const v = raw as Partial<AgentRollbackResult> | null;
      if (v && typeof v.ok === 'boolean') return v as AgentRollbackResult;
      return { ok: false, error: 'agent_rollback 返回形态异常' };
    } catch (e) { return { ok: false, error: String(e) }; }
  }

  override async chainRun(_kind: 'dry'): Promise<ChainStart> {
    try {
      const raw = await this.invoke('chain_run') as ChainStart;
      if (raw && typeof raw.ok === 'boolean') return raw;
      return { ok: false, error: 'chain_run 返回形态异常' };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  }

  override async chainStop(): Promise<boolean> {
    try { return (await this.invoke('chain_stop')) === true; } catch { return false; }
  }

  override onChainLine(cb: (stream: string, line: string) => void): void {
    if (!this.listen) return;
    void this.listen('chain-line', (e) => {
      const p = (e && e.payload) as { stream?: unknown; line?: unknown } | undefined;
      if (p && typeof p.line === 'string') cb(typeof p.stream === 'string' ? p.stream : 'out', p.line);
    });
  }

  override onChainEnd(cb: (p: ChainEnd) => void): void {
    if (!this.listen) return;
    void this.listen('chain-end', (e) => {
      const p = (e && e.payload) as Partial<ChainEnd> | undefined;
      cb({
        code: p && typeof p.code === 'number' ? p.code : -1,
        secs: p && typeof p.secs === 'number' ? p.secs : 0,
        lines: p && typeof p.lines === 'number' ? p.lines : 0,
      });
    });
  }

  override async health(): Promise<string> {
    const s = await this.snapshot();
    if (!s || !s.ok) {
      return '<div class="sec">只读快照不可用</div>找不到仓库根目录：把 <code>gdops.exe</code> 放在仓库内（认 <code>daily-clear.ps1</code> + <code>lib\\common.ps1</code>），或设环境变量 <code>GDOPS_ROOT</code> 指向仓库根。<div class="sec">平台</div>' + esc((s && s.platform ? s.platform : 'unknown') + '/' + (s && s.arch ? s.arch : '?'));
    }
    const m = await this.summary();
    if (!m) {
      return '<div class="sec">状态真身不可用</div>核内 <code>emit-panel-summary</code> 解析失败或未返回。<div class="sec">环境</div>根目录 <code>' + esc(s.root || '') + '</code> · 版本 <b>v' + esc(s.version || '?') + '</b> · ' + esc(s.platform) + '/' + esc(s.arch);
    }
    const today = todayStr();
    const rows = (s.history || []).filter((r) => r.time.slice(0, 10) === today);
    const todayHtml = rows.length
      ? rows.map((r) => esc(r.time.slice(11)) + ' ' + esc(r.game) + ' ' + (r.status === 'ok' ? '<b class="mok">ok</b>' : '<b class="mcrit">' + esc(r.status) + '</b>')).join(' · ')
      : '<span class="mut">今天还没有记录</span>';
    const gateRow = m.gates.find((g) => m.games.some((x) => x.id === g.game) && (g.kind === 'ok' || g.kind === 'warn'));
    const gate = gateRow
      ? '<b class="' + (gateRow.kind === 'ok' ? 'mok' : 'mwarn') + '">' + esc(gateRow.text) + '</b>'
      : '<span class="mut">无活动门记录</span>';
    const logLine = s.log
      ? '<code>' + esc(s.log.name) + '</code> · ' + humanAge(s.log.ageSecs) + '前 · ' + mb(s.log.size) + ' · 目录共 ' + s.log.files + ' 本'
      : '<span class="mut">无 run 日志</span>';
    let beat: string;
    if (m.sv) {
      beat = '<code>' + esc(m.sv.text) + '</code>';
      if (m.sv.details.length) beat += ' · ' + esc(m.sv.details.join(' · '));
      beat += ' <span class="m' + (m.sv.kind === 'ok' ? 'ok' : m.sv.kind === 'warn' ? 'warn' : 'crit') + '">●</span>';
    } else {
      beat = '<b class="mwarn">无监督心跳文件</b>';
    }
    const alive = s.run?.alive ? '<b class="mok">运行中</b>' : '<span class="mut">未运行</span>';
    const procs = '任务锁 ' + alive + (s.vision ? ' · vision 调用 ' + s.vision.calls + ' 次 · ' + humanAge(s.vision.ageSecs) + '前' : '');
    return '<div class="sec">环境</div>根目录 <code>' + esc(s.root || '') + '</code> · 版本 <b>v' + esc(s.version || '?') + '</b> · ' + esc(s.platform) + '/' + esc(s.arch) +
      '<br>settings.json ' + (s.settingsPresent ? '<b class="mok">在位</b>（只判存在，不读值）' : '<b class="mwarn">缺失</b>（跑 setup.ps1）') +
      '<br>模块注册表：' + ((s.modules && s.modules.length) ? s.modules.map(esc).join(' / ') + '（lib/*-module.ps1）' : '<b class="mwarn">没有模块文件</b>') +
      '<div class="sec">进程 / 模拟器</div>' + procs +
      '<div class="sec">今日判定（' + esc(today) + '）</div>' + todayHtml +
      '<div class="sec">活动门</div>' + gate +
      '<div class="sec">日志 / 心跳</div>' + logLine + '<br>' + beat +
      '<div class="sec">说明</div>只读接入阶段：状态真身来自核内 <code>emit-panel-summary</code>（协议 v2），快照只做环境/历史/日志/锁/视觉辅助；不点火、不写配置。';
  }

  override async dryRun(): Promise<string> {
    const s = await this.snapshot();
    if (!s || !s.ok) return '只读快照不可用：找不到仓库根目录。';
    const head = (s.log ? s.log.head : []).filter((l) => /方案：|环境检查|已加载游戏模块|管理员权限|屏保|临时禁止系统睡眠/.test(l)).slice(0, 10);
    const plan = head.length ? head.map((l) => '<div>' + esc(l) + '</div>').join('') : '<span class="mut">最近日志里没有计划行</span>';
    const notice = s.lastNotice
      ? '<div class="sec">最近一轮结论</div>' + esc(s.lastNotice.title) + ' · ' + esc(s.lastNotice.level) + ' · ' + esc(s.lastNotice.time) + '<br>' + esc(s.lastNotice.text).replace(/\n/g, '<br>')
      : '';
    return '<div class="sec">最近一轮 · 实读日志头（' + esc(s.log ? s.log.name : '—') + '）</div>' + plan + notice +
      '<div class="sec">真跑一次预演</div><button class="btn fire" id="dryGo">真跑 -DryRun（约 6s · 只预演，不点火）</button>' +
      '<div class="sec">说明</div>点上面的按钮会起 <code>pwsh -File daily-clear.ps1 -DryRun -NoElevate</code>，stdout/stderr 逐行回到下方日志面板；退出码 0/1/2 照实显示。不碰任何游戏与模拟器，不写配置、不读 <code>settings.json</code> 的值。';
  }

  override async openLogDir(): Promise<string> {
    try {
      const p = await this.invoke('open_log_dir') as string;
      return '已在文件管理器打开 <code>' + esc(p) + '</code>。';
    } catch (e) {
      return '打开失败：' + esc(String(e));
    }
  }

  override async visionAsk(): Promise<string> {
    return '只读阶段未接 <code>tools/vision-ask.ps1</code>（下一阶段：Rust 起 pwsh 只问不点，临时图用完即删）。当前不会注入任何点击。';
  }

  override async latestShot(): Promise<string> {
    const s = await this.snapshot();
    const shots = (s ? s.shots : null) || [];
    if (!shots.length) return 'state/rescue 与 state/vision 下暂无 png。';
    return shots.slice(0, 6).map((x, i) => (i === 0 ? '<b class="mok">最新 </b>' : '') + '<code>' + esc(x.path) + '</code> · ' + humanAge(x.ageSecs) + '前 · ' + esc(x.kind)).join('<br>') +
      '<div class="sec">说明</div>只读阶段只列路径，不内嵌图片；模型调用账见 <code>state/vision/calls.jsonl</code>。';
  }

  override async diagnostics(): Promise<string> {
    try {
      const raw = await this.invoke('pack_diagnostics');
      const env = raw as { ok?: unknown; data?: Record<string, unknown>; error?: unknown } | null;
      if (!env || env.ok !== true || !env.data) {
        const err = env && env.error != null ? String(env.error) : '';
        return '<div class="sec">诊断打包</div><span class="mcrit">内核 pack-diagnostics 读不出' + (err ? '：' + esc(err) : '') + '</span>';
      }
      const d = env.data;
      if (d.Ok !== true) {
        return '<div class="sec">诊断打包</div><span class="mcrit">打包失败：' + esc(String(d.Error ?? '未知错误')) + '</span>';
      }
      const zip = typeof d.Zip === 'string' ? d.Zip : '';
      return '<div class="sec">诊断打包 · 完成</div>' +
        'zip：<code>' + esc(zip) + '</code><br>' +
        '日志 ' + esc(String(d.Logs ?? 0)) + ' 份 · 监督件 ' + esc(String(d.Supervision ?? 0)) + ' 份<br>' +
        '<div class="sec">包内清单</div>' +
        '读数.txt（emit-panel-summary 原文）· 配置摘要.txt（visionApiKey / webhook 已抹）· 版本.txt · history.csv · logs/run-*.log（最多 5 本）· 监督.txt / 监督流水.txt（最近 200 拍）' +
        '<div class="sec">说明</div>只打临时目录预览，不弹窗体检（要带 status.ps1 -Offline 的桌面版包请用面板-C# 主控台）。';
    } catch (e) {
      return '<div class="sec">诊断打包</div><span class="mcrit">打包失败：' + esc(String(e)) + '</span>';
    }
  }

  override async auditEvidence(): Promise<string> {
    try {
      const raw = await this.invoke('audit_evidence');
      const env = raw as { ok?: unknown; data?: Record<string, unknown>; error?: unknown } | null;
      if (!env || env.ok !== true || !env.data) {
        const err = env && env.error != null ? String(env.error) : '';
        return '<div class="sec">1999 进度审计</div><span class="mcrit">内核 read-1999-audit 读不出' + (err ? '：' + esc(err) : '') + '</span>';
      }
      const d = env.data;
      if (d.Found !== true) {
        return '<div class="sec">1999 进度审计</div><span class="mut">目录 state\\1999-progress-audit 里还没有审计结果</span>' +
          '<div class="sec">说明</div>跑一轮活动审计后（tools\\1999-event-audit.ps1）这里会出现最新结果。';
      }
      const s = (k: string): string => (typeof d[k] === 'string' ? d[k] as string : '');
      const verdict = s('Verdict') || '—';
      const cls = verdict === 'yes' ? 'mok' : verdict === 'no' ? 'mcrit' : 'mwarn';
      let text = s('Text');
      if (text.length > 2000) text = text.slice(0, 2000) + '…';
      return '<div class="sec">1999 进度审计</div>' +
        '文件 <code>' + esc(s('File')) + '</code> · ' + esc(s('Ts')) +
        '<br>活动 <code>' + esc(s('EventKey')) + '</code> ' + esc(s('EventTip')) +
        '<br>判定 <b class="' + cls + '">' + esc(verdict) + '</b> · acked=' + (d.Acked === true ? 'true' : 'false') + ' · apply=' + (d.Apply === true ? 'true' : 'false') +
        ' · 模型 ' + esc(s('Model') || '—') +
        '<div class="sec">模型原话</div>' + esc(text || '（无）') +
        '<div class="sec">证据 / 说明</div>' + (d.HasPng === true ? '截图存在（' + 'state/1999-progress-audit/' + esc(s('File').replace(/\.json$/i, '.png')) + '）' : '没有截图记录') +
        '<br>verdict=unknown/no 且未 ack 时活动保持待确认；只有明确 yes 才会自动 ack。面板只读内核结果，不重算。';
    } catch (e) {
      return '<div class="sec">1999 进度审计</div><span class="mcrit">审计证据读不出：' + esc(String(e)) + '</span>';
    }
  }
}

interface TauriGlobal { core?: { invoke?: Invoke }; event?: { listen?: Listen } }
export function createBridge(): Bridge {
  const t = (window as unknown as { __TAURI__?: TauriGlobal }).__TAURI__;
  if (t && t.core && typeof t.core.invoke === 'function') {
    return new TauriBridge(t.core.invoke.bind(t.core), t.event?.listen?.bind(t.event));
  }
  return new DemoBridge();
}
