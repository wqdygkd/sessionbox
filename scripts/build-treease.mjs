#!/usr/bin/env node
// treease 站点构建：把 vendor/treease 的官方 web 端构建成可内置的静态 SPA。
//
// 两个必须绕开的坑：
// 1) 上游 `pnpm build` 会先跑 wasm:bindgen:check + wasm:sync（cargo / wasm-pack / zig），
//    而站点产物只需要仓库里已有的 pkg/core.wasm + 一次 vite build；
// 2) vendor/treease/apps/web/.node-version(22.16.0) 会让 nvm/fnm 的启动器弹「未安装，是否安装」
//    把构建挂死 —— 所以自己找一个真实 node.exe 绝对路径来跑。
//
// 用法：node scripts/build-treease.mjs [--check]
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const webDir = path.join(rootDir, 'vendor', 'treease', 'apps', 'web')
const buildDir = path.join(webDir, 'build')
const wasmPkg = path.join(rootDir, 'vendor', 'treease', 'packages', 'core', 'wasm', 'pkg', 'core.wasm')
const checkOnly = process.argv.includes('--check')

function log(message) {
  console.log(`[treease] ${message}`)
}

function fail(message) {
  console.error(`[treease] ✗ ${message}`)
  process.exit(1)
}

function parseVersion(raw) {
  // 只关心主版本号（>=22 即可）；`v26.13.0` / `v24.15.0` 两种写法都要认
  const match = /^v(\d+)/.exec(raw.trim())
  return match ? Number(match[1]) : null
}

/** 版本管理器的 node 是启动器：带 .node-version 的目录里会要目标版本。这里直接找装好的 node.exe */
function findRealNode() {
  const candidates = []
  const push = (home) => {
    const node = path.join(home, process.platform === 'win32' ? 'node.exe' : 'bin/node')
    if (!existsSync(node)) return
    const major = parseVersion(spawnSync(node, ['-v'], { encoding: 'utf8' }).stdout ?? '')
    if (major && major >= 22) candidates.push({ node, major })
  }

  push(process.env.EDT_TREEASE_NODE_HOME ?? '')
  const roots = process.platform === 'win32'
    ? [
        process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Author Software', 'nvm', 'installs'),
        process.env.APPDATA && path.join(process.env.APPDATA, 'fnm', 'node-versions'),
        process.env.NVM_HOME,
        'C:\\Program Files\\nodejs',
      ]
    : [process.env.HOME && path.join(process.env.HOME, '.nvm', 'versions', 'node')]

  for (const root of roots.filter(Boolean)) {
    if (!existsSync(root)) continue
    push(root)
    for (const entry of readdirSync(root)) {
      // 两种布局都要认：`<root>/v26.13.0/` 与 `<root>/v24.15.0/installation/`
      push(path.join(root, entry))
      push(path.join(root, entry, 'installation'))
    }
  }
  return candidates.sort((left, right) => right.major - left.major)[0] ?? null
}

function dirSizeMb(dir) {
  let total = 0
  const visit = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name)
      if (entry.isDirectory()) visit(fullPath)
      else if (entry.isFile()) total += statSync(fullPath).size
    }
  }
  visit(dir)
  return (total / 1024 / 1024).toFixed(1)
}

if (!existsSync(path.join(webDir, 'package.json'))) {
  fail('找不到 vendor/treease：先按 vendor/README.md 克隆上游')
}
if (!process.argv.includes('--check') && !existsSync(path.join(webDir, 'node_modules'))) {
  fail('vendor/treease 未安装依赖：cd vendor/treease && pnpm install --frozen-lockfile --filter treease-web...')
}
if (!existsSync(wasmPkg)) {
  fail('缺少 packages/core/wasm/pkg/core.wasm：先 cd vendor/treease && pnpm --dir apps/web wasm:sync')
}

const built = existsSync(path.join(buildDir, 'index.html'))
log(`产物：${built ? `${dirSizeMb(buildDir)} MB（build/）` : '缺失'}`)
if (checkOnly) process.exit(0)

const runtime = findRealNode()
if (!runtime) fail('找不到可用的 node.exe（>=22）。可用 EDT_TREEASE_NODE_HOME 指定')

// 直接跑 vite：上游 `pnpm build` 的额外步骤对只读 vendored 副本没有意义。
// 静态化只取决于 TREEASE_E2E —— 上游 svelte.config.js 据此切 adapter-static，surface 仍是 web。
log(`构建使用 Node ${runtime.major}（${runtime.node}）`)
const result = spawnSync(runtime.node, [path.join('node_modules', 'vite', 'bin', 'vite.js'), 'build'], {
  cwd: webDir,
  stdio: 'inherit',
  env: { ...process.env, TREEASE_E2E: 'true' },
})
if (result.status !== 0) fail(`vite build 失败（退出码 ${result.status ?? result.error?.message ?? 'unknown'}）`)
if (!existsSync(path.join(buildDir, 'index.html'))) fail('构建结束但没有 build/index.html：编辑器将无法打开')

log(`构建完成：build/ ${dirSizeMb(buildDir)} MB`)
