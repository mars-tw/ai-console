import { fileURLToPath } from "node:url"
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { Plugin } from 'vite'
import react from "@vitejs/plugin-react"
// 從 vitest/config 取 defineConfig，不是 vite —— 這樣 test 區塊才有型別，
// tsc -b 也不會抱怨「UserConfig 上沒有 test 這個屬性」
import { defineConfig } from "vitest/config"
import { inspectAttr } from 'kimi-plugin-inspect-react'

// Never let a developer's public/data conversation tree enter a build.
function copyStatic(): Plugin {
  return {
    name: 'ai-console-public-inventory',
    apply: 'build',
    writeBundle(options) {
      if (!options.dir) throw new Error('Build output directory required')
      const output = resolve(options.dir)
      const src = resolve('public')
      const files: Record<string, string> = {}
      const copy = (relative: string) => {
        const input = join(src, relative)
        const info = lstatSync(input)
        if (info.isSymbolicLink()) throw new Error('Linked public asset refused')
        if (info.isDirectory()) {
          for (const item of readdirSync(input).sort()) copy(relative + '/' + item)
          return
        }
        if (!info.isFile() || !/^(?:office\/[\w/-]+(?:\.png|\/manifest\.json)|office\/illustrated\/[a-z0-9-]+\.webp|m\/(?:icon\.svg|manifest\.webmanifest|sw\.js)|(?:logo|favicon)\.png)$/.test(relative)) {
          throw new Error('Unrecognized public asset: ' + relative)
        }
        const bytes = readFileSync(input)
        files[relative] = createHash('sha256').update(bytes).digest('hex')
        mkdirSync(dirname(join(output, relative)), { recursive: true })
        writeFileSync(join(output, relative), bytes)
      }
      for (const item of ['m', 'office', 'logo.png', 'favicon.png']) copy(item)
      writeFileSync(join(output, 'static-files.json'), JSON.stringify({ version: 1, files }) + '\n')
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  base: './',
  plugins: [inspectAttr(), react(), copyStatic()],
  // Release auditing and the phone server share Vite's concrete dependency graph.
  build: { manifest: 'asset-manifest.json', copyPublicDir: false },
  server: {
    port: 3000,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:5177',
        changeOrigin: false,
      },
    },
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  // 目前的測試都是純函式與戰鬥流程，不碰 DOM，用 node 環境最省啟動時間。
  // 之後要測元件再另外加 jsdom 的 environmentMatchGlobs，不用改這裡的預設。
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
