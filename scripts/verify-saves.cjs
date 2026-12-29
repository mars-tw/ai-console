'use strict'
// Historical save readers run against a throwaway in-memory Storage, never the
// user's actual profile. Nothing is written to the source or installed copies.
const assert = require('node:assert/strict')
const path = require('node:path')
const vm = require('node:vm')
const { buildSync } = require('esbuild')
const storage = new Map()
const localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key),
}
function reader(dir, moduleName = 'save') {
  const result = buildSync({
    entryPoints: [path.join(dir, 'src/rpg', moduleName + '.ts')], bundle: true, platform: 'node', format: 'cjs',
    write: false, alias: { '@': path.join(dir, 'src') }, nodePaths: [path.join(__dirname, '../node_modules')],
    define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent',
  })
  const mod = { exports: {} }
  vm.runInNewContext(result.outputFiles[0].text, {
    module: mod, exports: mod.exports, localStorage, console: { log() {}, warn() {}, error() {} },
    crypto: require('node:crypto').webcrypto, TextEncoder, TextDecoder,
  }, { timeout: 5000 })
  return mod.exports
}
const prior = reader(process.argv[2])
const current = reader(path.join(__dirname, '..'))
const hero = prior.loadHero()
hero.name = 'Upgrade fixture'
hero.gold = 739
hero.kills = 23
hero.potions = { hp: 3, mp: 7 }
prior.saveHero(hero)
// Generate a real turn from each historical engine, including the combatant
// stats and IDs that an incomplete object literal cannot represent.
const oldEngine = reader(process.argv[2], 'engine')
const battle = oldEngine.startBattle(hero, 'field', 'meadow', [])
battle.hero.hp = 50
battle.tick = 3
prior.saveBattle(battle)
prior.saveArena({ kind: 'field', placeId: 'meadow' })
prior.saveRestartIntent({ dueAt: 1900000000000 })
const before = JSON.stringify([...storage.entries()])
function check(api) {
  const h = api.loadHero()
  assert.equal(h.name, 'Upgrade fixture')
  assert.equal(h.gold, 739)
  assert.equal(h.kills, 23)
  assert.equal(h.potions.mp, 7)
  const active = api.loadBattle()
  assert.ok(active, 'Could not load the historical battle')
  assert.equal(active.tick, 3)
  assert.equal(active.hero.hp, 50)
  assert.equal(active.foes[0].art, battle.foes[0].art)
  assert.equal(active.placeId, 'meadow')
  assert.equal(api.loadArena().placeId, 'meadow')
  assert.equal(api.loadRestartIntent().dueAt, 1900000000000)
}
check(current)
check(prior)
assert.equal(JSON.stringify([...storage.entries()]), before)
// Exercise a forward write and read it back from both versions as well.
const nextHero = current.loadHero()
const nextBattle = current.loadBattle()
assert.equal(current.saveTurn(nextHero, nextBattle), true)
check(prior)
check(current)
assert.equal(storage.has('ac_rpg_pending_v2'), false)
console.log(JSON.stringify({ keys: storage.size, forward: true, rollback: true, roundTrip: true }))
