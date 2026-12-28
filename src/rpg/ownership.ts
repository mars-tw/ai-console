// A single browser origin can have several console windows. Hold one Web Lock
// while the adventure is mounted or its background timer is actually running.
// A waiting window mounts the game only after acquiring the lock, so its first
// render reads the save written by the previous owner. No polling is needed.
type State = 'waiting' | 'ready' | 'blocked'
type Claim = { controller: AbortController; release?: () => void }
let state: State = 'waiting'
let claim: Claim | undefined
let background = false
const listeners = new Set<() => void>()

export const ownership = () => state

function update(next: State) {
  if (state === next) return
  state = next
  for (const fn of listeners) fn()
}

function acquire() {
  if (claim) return
  if (typeof navigator === 'undefined' || !navigator.locks) {
    // Some offline WebViews lack the API. Keep single-window play available.
    update('ready')
    return
  }
  const current: Claim = { controller: new AbortController() }
  claim = current
  update('waiting')
  void navigator.locks.request('ai-console:adventure', { signal: current.controller.signal }, () => {
    if (claim !== current) return
    return new Promise<void>(resolve => {
      current.release = resolve
      update('ready')
    })
  }).catch(() => {
    if (claim === current) {
      claim = undefined
      update('blocked')
    }
  })
}

function releaseWhenIdle() {
  // React can detach the owner before the child hands off its running battle.
  queueMicrotask(() => {
    if (background || listeners.size || !claim) return
    const previous = claim
    claim = undefined
    if (previous.release) previous.release()
    else previous.controller.abort()
    update('waiting')
  })
}

export function keepWhilePlaying(on: boolean) {
  background = on
  if (!on) releaseWhenIdle()
}

export function subscribeOwner(listener: () => void) {
  listeners.add(listener)
  acquire()
  return () => {
    listeners.delete(listener)
    releaseWhenIdle()
  }
}

export function retryOwnership() {
  if (!claim && listeners.size) acquire()
}
