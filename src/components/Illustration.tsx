import type { CSSProperties } from 'react'
import { assetUrl, frameOf, iconArt, type IconName, type Sprite } from '@/rpg/artwork'

/** Display one illustration without creating copies of the decoded sheet. */
export function Illustration({ sprite, className = '', style }: {
  sprite?: Sprite; className?: string; style?: CSSProperties
}) {
  if (!sprite) return null
  const { sheet } = sprite
  const { sx, sy, sw, sh } = frameOf(sprite, 1, 1)
  const offset = (start: number, size: number) => size >= 1 ? '50%' : (100 * start / (1 - size)) + '%'
  return <span className={'rpg-art ' + className} data-sheet={sheet} aria-hidden="true" style={{
    backgroundImage: 'url(' + assetUrl(sheet) + ')',
    backgroundSize: (100 / sw) + '% ' + (100 / sh) + '%',
    backgroundPosition: offset(sx, sw) + ' ' + offset(sy, sh),
    ...style,
  }} />
}

export function Emblem({ name, size = 23 }: { name: IconName; size?: number }) {
  return <Illustration className="rpg-icon" sprite={iconArt(name)} style={{ height: size, width: size }} />
}
