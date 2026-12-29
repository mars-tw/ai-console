import { verifyDistFreshness } from './package-build.mjs'
import { resolve } from 'node:path'
const { initialJsBytes, reachable, mobile } = verifyDistFreshness(resolve(process.argv[2] || 'dist'))
console.log(JSON.stringify({ ok: true, initialJsBytes, modules: reachable.length, mobile }, null, 2))
