import type { WorkbenchView } from './workbenchView'
import type { Lang } from '@/i18n'

type Pair = readonly [string, string]
export type Destination = Exclude<WorkbenchView, 'connections'> | 'sync' | 'remote' | 'tools' | 'cloud'
type Feature = { target: Destination; title: Pair; detail: Pair; keywords: string }
type Group = { title: Pair; items: Feature[] }

// Navigation only. A destination never grants access, starts a job or sends a prompt.
export const directory: Group[] = [
  { title: ['對話與問答', 'Conversations'], items: [
    { target: 'list', title: ['搜尋對話', 'Find a conversation'], detail: ['找標題、訊息與專案，接續舊對話。', 'Search titles, messages and projects.'], keywords: '全文 找回 歷史 history search resume' },
    { target: 'sync', title: ['同步與匯入', 'Sync and import'], detail: ['檢查對話來源，選擇要掃描的資料夾。', 'Check sources and choose folders to scan.'], keywords: '匯入 重試 失敗 同步 JSON JSONL SQLite NDJSON Codex Claude Qwen Kimi retry sync' },
    { target: 'ask', title: ['問 AI', 'Ask AI'], detail: ['用選定的模型問答，不授予檔案權限。', 'Ask questions without granting file access.'], keywords: '純文字 聊天 chat' },
  ] },
  { title: ['專案工作', 'Project work'], items: [
    { target: 'devspace', title: ['ChatGPT 與 DevSpace', 'ChatGPT and DevSpace'], detail: ['選專案、檢查 MCP、複製指示後手動送出。', 'Select a project, check MCP and copy instructions to send yourself.'], keywords: '草稿 寫程式 執行 開發 診斷 允許目錄 workspace doctor coding' },
    { target: 'opencode', title: ['OpenCode 工作臺', 'OpenCode workspace'], detail: ['在桌面版選擇專案，檢視授權與重連。', 'Check permissions or reconnect in the desktop app.'], keywords: 'MCP OAuth owner bridge' },
    { target: 'skills', title: ['AI 技能', 'AI skills'], detail: ['預覽、檢查與安裝技能。', 'Preview, check and install skills.'], keywords: 'SKILL.md ZIP 匯入' },
  ] },
  { title: ['連線與裝置', 'Connections and devices'], items: [
    { target: 'cloud', title: ['問答服務設定', 'Chat services'], detail: ['新增相容 API、更新金鑰或測試回覆。', 'Add a compatible API, update a key or test a reply.'], keywords: '雲端 模型 金鑰 OpenAI API key token provider 匯出 匯入 設定檔 移轉 轉移 export import profile JSON' },
    { target: 'tools', title: ['工具安裝檢查', 'Installed tools'], detail: ['檢查常用工具與執行環境。', 'Check tools and runtime requirements.'], keywords: 'Codex Claude Cursor Grok Qwen Kimi Antigravity Gemini Node Git' },
    { target: 'remote', title: ['手機配對', 'Pair a phone'], detail: ['開啟遙控面板，管理 QR 碼與配對權杖。', 'Manage pairing, QR codes and remote access.'], keywords: '遙控 Tailscale QR token mobile' },
  ] },
  { title: ['工作記錄', 'Activity'], items: [
    { target: 'mindmap', title: ['工作心智圖', 'Work mind map'], detail: ['查看專案、工作階段與任務狀態。', 'Inspect projects, sessions and task status.'], keywords: 'map 監看 活動 證據' },
    { target: 'console', title: ['舊派工紀錄', 'Legacy jobs'], detail: ['查日誌、程式差異與既有工作紀錄。', 'Inspect logs, changes and previous jobs.'], keywords: 'history log git diff console 排程 歷史' },
    { target: 'office', title: ['辦公室工作臺', 'Office workspace'], detail: ['查看工具、釘選專案、整理交接草稿。', 'Inspect desks, pin projects and prepare briefs.'], keywords: '像素辦公室 工作台 交接 pixel dragon studio 龍' },
    { target: 'rpg', title: ['冒險', 'Adventure'], detail: ['選擇職業與戰術，探索星火遠征。', 'Explore Ember Trails with your party.'], keywords: '星火遠征 rpg 遊戲 game MMORPG Ember Trails' },
  ] },
]

export function searchDirectory(input: string) {
  const words = input.normalize('NFKC').toLowerCase().trim().split(/\s+/)
  return directory.map(group => ({ ...group, items: group.items.filter(item => {
    const index = [...group.title, ...item.title, ...item.detail, item.keywords, item.target].join(' ').toLowerCase()
    return words.every(word => index.includes(word))
  }) })).filter(group => group.items.length)
}

type ChatCounts = { saved: number; verified: number; needsKey: number }
export type Inventory = {
  tools: { installed: number; total: number } | null
  chat: ChatCounts | null
  runtime: { node: boolean; git: boolean; opencode: boolean; tailscale: boolean } | null
  remote: { enabled: boolean } | null
}
export type Bridge = { installed: boolean; configured: boolean; running: boolean; roots: number }
export type NativeStatus = {
  installation: { installed: boolean; bridgeReady: boolean } | null
  mcp: 'stopped' | 'connected' | 'connecting' | 'failed' | 'unconfirmed'
}
export type Snapshot = { inventory: Inventory | null; bridge: Bridge | null; native?: NativeStatus | null }

export async function readNative(api: Pick<NonNullable<Window['acOpenCode']>, 'discover' | 'heartbeat'> | undefined, signal: AbortSignal): Promise<NativeStatus | null> {
  if (!api || signal.aborted) return null
  const cancelled = new Promise<null>(resolve => signal.addEventListener('abort', () => resolve(null), { once: true }))
  const result = await Promise.race([cancelled, Promise.allSettled([
    Promise.resolve().then(() => api.discover()), Promise.resolve().then(() => api.heartbeat()),
  ])])
  if (!result || signal.aborted) return null
  const [a, b] = result
  const raw = a.status === 'fulfilled' ? a.value : null
  const state = b.status === 'fulfilled' ? b.value?.mcp : null
  const installation = raw && typeof raw.installed === 'boolean' && typeof raw.bridgeReady === 'boolean'
    ? { installed: raw.installed, bridgeReady: raw.bridgeReady } : null
  const mcp = state === 'connected' || state === 'connecting' || state === 'failed' || state === 'stopped'
    ? state : 'unconfirmed'
  return { installation, mcp }
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0

// Project incoming data onto a small allowlist. No URLs, labels, paths or exception text in reports.
export function parseInventory(value: unknown): Inventory | null {
  if (!object(value) || value.ok !== true || value.schema !== 1) return null
  const { tools, chat, runtime, remote } = value
  const valid = Array.isArray(tools) && tools.length > 0 && tools.every(tool => object(tool)
    && typeof tool.id === 'string' && !!tool.id.trim() && typeof tool.installed === 'boolean')
    && new Set(tools.map(tool => tool.id)).size === tools.length
  return {
    tools: valid ? { installed: tools.filter(tool => tool.installed).length, total: tools.length } : null,
    chat: object(chat) && count(chat.saved) && count(chat.verified) && count(chat.needsKey)
      && chat.verified + chat.needsKey <= chat.saved
      ? { saved: chat.saved, verified: chat.verified, needsKey: chat.needsKey } : null,
    runtime: object(runtime) && typeof runtime.node === 'boolean' && typeof runtime.git === 'boolean'
      && typeof runtime.opencode === 'boolean' && typeof runtime.tailscale === 'boolean'
      ? { node: runtime.node, git: runtime.git, opencode: runtime.opencode, tailscale: runtime.tailscale } : null,
    remote: object(remote) && typeof remote.enabled === 'boolean' ? { enabled: remote.enabled } : null,
  }
}

export function parseBridge(value: unknown): Bridge | null {
  if (!object(value) || value.ok !== true) return null
  const { installed, configured, running, roots } = value
  return typeof installed === 'boolean' && typeof configured === 'boolean' && typeof running === 'boolean' && count(roots)
    ? { installed, configured, running, roots } : null
}

export async function readSummary(source: 'inventory' | 'bridge', signal: AbortSignal): Promise<unknown> {
  const url = source === 'inventory' ? '/api/connectivity' : '/api/devspace/summary'
  const response = await fetch(url, { signal, cache: 'no-store', redirect: 'error', mode: 'same-origin' })
  if (!response.ok) throw new Error('Summary unavailable')
  return response.json()
}

export type Tone = 'ok' | 'attention' | 'neutral' | 'unknown'
export type Check = { id: string; title: string; status: string; help: string; action: string; target: Destination; tone: Tone }
export function connectionChecks({ inventory, bridge, native }: Snapshot, desktop: boolean, lang: Lang): Check[] {
  const l = (zh: string, en: string) => lang === 'en' ? en : zh
  const unknown = l('尚無法確認', 'Unknown')
  const chat = inventory?.chat
  const runtime = inventory?.runtime
  const remote = inventory?.remote
  const tools = inventory?.tools
  const installation = native?.installation
  const heartbeat = native?.mcp
  const mcpLabel = heartbeat === 'connected' ? l('心跳正常', 'Heartbeat received')
    : heartbeat === 'connecting' ? l('連線中', 'Connecting')
    : heartbeat === 'failed' ? l('已中斷', 'Disconnected')
    : heartbeat === 'stopped' ? l('未啟動', 'Stopped') : unknown
  const needsSetup = !bridge?.installed || !bridge.configured || !bridge.roots
  const found = (v: boolean) => v ? l('已找到', 'found') : l('未找到', 'not found')
  return [
    { id: 'chat', title: l('問答服務', 'Chat services'), target: 'cloud', action: l('管理連線', 'Manage'),
      tone: !chat ? 'unknown' : chat.needsKey ? 'attention' : chat.verified ? 'ok' : 'neutral',
      status: !chat ? unknown : !chat.saved ? l('尚未加入', 'Not configured')
        : l(`${chat.verified} / ${chat.saved} 已回覆`, `${chat.verified} / ${chat.saved} replied`),
      help: !chat ? l('重新檢查或查看連線設定。', 'Recheck or inspect settings.')
        : chat.needsKey ? l(`${chat.needsKey} 個連線缺少金鑰，更新後再測試。`, `Update the missing key for ${chat.needsKey} connection(s), then test again.`)
        : !chat.saved ? l('加入相容的 API，再選模型測試回覆。', 'Add a compatible API and test a model.')
        : l('僅計入本次服務啟動後，所選模型的成功回覆。', 'Counts replies from the selected model since the service started.') },
    { id: 'devspace', title: 'DevSpace MCP', target: 'devspace', action: l('專案設定', 'Projects'),
      tone: !bridge ? 'unknown' : needsSetup || !bridge.running ? 'attention' : 'ok',
      status: !bridge ? unknown : !bridge.installed ? l('未找到工具', 'Tool not found')
        : !bridge.configured ? l('待設定', 'Setup needed') : !bridge.roots ? l('未設目錄', 'No folders')
        : bridge.running ? l('服務可連線', 'Reachable') : l('服務未連通', 'Unreachable'),
      help: !bridge ? l('可到專案頁檢查設定或執行診斷。', 'Check configuration or run diagnostics on the project page.')
        : needsSetup ? l('確認工具已安裝，並設定允許存取的專案目錄。', 'Check installation and allow a project folder.')
        : !bridge.running ? l('請檢查服務。離線時仍可準備工作草稿。', 'Check the service. You can draft instructions offline.')
        : l(`已設定 ${bridge.roots} 個允許目錄。請在 ChatGPT 確認授權。`, `${bridge.roots} allowed folder(s). Confirm access in ChatGPT.`) },
    { id: 'opencode', title: 'OpenCode', target: 'opencode', action: l('開啟工作臺', 'Workspace'),
      tone: !desktop ? 'neutral' : !installation ? 'unknown' : heartbeat === 'failed' ? 'attention'
        : heartbeat === 'connected' && installation.installed && installation.bridgeReady && bridge?.running ? 'ok' : 'neutral',
      status: !desktop ? l('桌面版限定', 'Desktop only') : !installation ? unknown
        : installation.installed ? l('已找到執行檔', 'Executable found') : l('未找到執行檔', 'Executable not found'),
      help: !desktop ? l('請在桌面版檢查授權與 MCP 連線。', 'Check permissions and MCP in the desktop app.')
        : `PATH ${runtime ? found(runtime.opencode) : unknown} · ${l('橋接', 'Bridge')} ${installation ? found(installation.bridgeReady) : unknown} · MCP ${mcpLabel}` },
    { id: 'tools', title: l('工具與環境', 'Tools and runtime'), target: 'tools', action: l('查看工具', 'Inspect'),
      tone: tools && runtime ? 'neutral' : 'unknown',
      status: tools ? l(`${tools.installed} / ${tools.total} 已安裝`, `${tools.installed} / ${tools.total} installed`) : unknown,
      help: runtime ? `Node.js ${found(runtime.node)} · Git ${found(runtime.git)} · ${l('未檢查登入', 'Login unchecked')}`
        : l('可在工具頁查看安裝指引。', 'See installation instructions in Tools.') },
    { id: 'mobile', title: l('手機遙控', 'Phone remote'), target: 'remote', action: l('配對設定', 'Pairing'),
      tone: remote ? 'neutral' : 'unknown', status: !remote ? unknown : remote.enabled ? l('已開啟', 'Enabled') : l('未開啟', 'Off'),
      help: (runtime ? `Tailscale ${found(runtime.tailscale)} · ` : '') + (remote?.enabled
        ? l('請用自己的手機確認配對。', 'Verify pairing on your phone.')
        : l('只用電腦可略過。', 'Optional for desktop users.')) },
  ]
}
