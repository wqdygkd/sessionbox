#!/usr/bin/env node
// 按 packaging.config.json 生成三份注册表（渲染层 / 主进程后端 / preload 命名空间）：
//
//   pnpm tools:sync                  # 用配置里的 include（默认全部）
//   pnpm tools:sync --profile lite   # 用配置里的命名预设
//   pnpm tools:sync --check          # 只校验是否与配置一致（CI 用，由 tools:check 调用）
//
// 生成文件**入库**：这样删/加工具时 diff 里能看见注册表的增删，构建过程也不藏隐式步骤。
// 忘了重新生成不会静默生效——`pnpm tools:check` 会拦。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { renderRegistries, resolveConfig } from './lib/packaging.mjs'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const checkOnly = args.includes('--check')
const profileIndex = args.indexOf('--profile')
const profile = profileIndex >= 0 ? args[profileIndex + 1] : undefined

const selection = resolveConfig(rootDir, profile)
const { tools, withBackend, files } = renderRegistries(rootDir, selection)

const stale = []
for (const [relative, content] of Object.entries(files)) {
  const absolute = path.join(rootDir, relative)
  const current = (() => {
    try {
      return readFileSync(absolute, 'utf8')
    } catch {
      return null
    }
  })()
  if (current === content) continue
  if (checkOnly) {
    stale.push(relative)
    continue
  }
  mkdirSync(path.dirname(absolute), { recursive: true })
  writeFileSync(absolute, content, 'utf8')
  console.log(`✓ 写入 ${relative}`)
}

if (checkOnly) {
  if (stale.length > 0) {
    console.error(`✗ 注册表与 ${'packaging.config.json'} 不一致（先跑 pnpm tools:sync）：`)
    for (const relative of stale) console.error(`  - ${relative}`)
    process.exit(1)
  }
  console.log(`✓ 注册表已与配置一致（${tools.length} 个工具 / ${withBackend.length} 个后端）`)
  process.exit(0)
}

console.log(`✓ 注册表已生成：${tools.length} 个工具（含后端 ${withBackend.length} 个）${profile ? `｜profile=${profile}` : ''}`)
console.log(`  ${tools.join(', ')}`)
