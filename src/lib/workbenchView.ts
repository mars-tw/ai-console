export type WorkbenchView = 'list' | 'ask' | 'console' | 'devspace' | 'opencode' | 'office' | 'mindmap' | 'rpg' | 'skills' | 'setup' | 'connections'

export function isConversationWorkbench(view: unknown): view is 'devspace' | 'opencode' {
  return view === 'devspace' || view === 'opencode'
}

export function initialWorkbenchView(search: string): WorkbenchView {
  const view = new URLSearchParams(search).get('view')
  // Old execution links pointed at `console`; opening them now lands on the unified
  // ChatGPT Conversation + DevSpace preparation page instead of a CLI job screen.
  if (view === 'console') return 'devspace'
  if (view === 'history') return 'console'
  if (view === 'office' || view === 'workbench') return 'office'
  if (view === 'mindmap' || view === 'rpg' || view === 'connections' || view === 'setup' || view === 'ask' || view === 'skills') return view
  return isConversationWorkbench(view) ? view : 'list'
}
