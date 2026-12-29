import type { WorkbenchView } from '@/lib/workbenchView'
import type { Destination } from '@/lib/connectivity'
import './station-icons.css'

const icons = {
  list: 0, sync: 1, ask: 2, devspace: 3, opencode: 4, skills: 5, cloud: 6, tools: 7, remote: 8,
  mindmap: 9, console: 10, office: 11, rpg: 12, home: 13, setup: 14, connections: 14, coffee: 15,
} satisfies Record<Destination | WorkbenchView | 'home' | 'coffee', number>

export default function StationIcon({ name, size = 20 }: { name: keyof typeof icons; size?: number }) {
  const slot = icons[name]
  return <i aria-hidden="true" className="station-icon" style={{
    width: size, height: size, backgroundPosition: ((slot % 4) * 100 / 3) + '% ' + (Math.floor(slot / 4) * 100 / 3) + '%',
  }} />
}
