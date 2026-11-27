#!/usr/bin/env node
// 工具注册表的**静态断言**（CI 门禁，不需要 Electron）：
//
//   node scripts/tools-check.mjs
//
// 断言内容：
// 1. `tools/<id>/` 必须有 `index.ts`——只剩空目录 = 残留（历史上出现过 tools/pikpak-transfer）；
// 2. 三处注册表与目录**双向**一致：`renderer/config/tools.ts`、
//    `electron/tool-registry.ts`、`electron/ipc-namespaces.ts`；
// 3. 有没有 `backend/index.ts` 决定该不该出现在后两处：有后端必须登记，无后端不许登记；
// 4. `shared/data-layers.ts` 的条目必须指向仍存在的工具（`app` 平台条目除外），
//    且 `relativePath` 以 `<toolId>/` 开头；
// 5. 平台代码里不得出现 `tools/<工具 id>` 字面引用（三处注册表除外）——
//    这是「删掉工具目录即可清理干净」的前提；`@tools/<id>` 别名同样被拦。
//
// 为什么需要它：注册全靠手写，删除工具时漏改任一处都不会在构建期报错，
// 只会表现为「界面里没有、但代码还在」或「主进程静默少注册一个后端」。
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { DATA_LAYER_ENTRIES } from '../shared/data-layers.ts'
import { renderRegistries, resolveConfig } from './lib/packaging.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const problems = []
const warnings = []

function fail(message) {
  problems.push(message)
}

function read(relative) {
  return readFileSync(path.join(rootDir, relative), 'utf8')
}

function matchAll(relative, pattern) {
  return [...read(relative).matchAll(pattern)].map(match => match[1])
}

// ── 1. 目录 ──
const toolsDir = path.join(rootDir, 'tools')
const toolDirs = readdirSync(toolsDir, { withFileTypes: true })
  .filter(dirent => dirent.isDirectory())
  .map(dirent => dirent.name)
  .sort()

const tools = new Set()
const toolsWithBackend = new Set()
for (const id of toolDirs) {
  if (!existsSync(path.join(toolsDir, id, 'index.ts'))) {
    fail(`tools/${id}/ 没有 index.ts（只剩空目录 = 残留）：删除该目录，或用 pnpm create:tool 重建`)
    continue
  }
  tools.add(id)
  if (existsSync(path.join(toolsDir, id, 'backend', 'index.ts'))) toolsWithBackend.add(id)
}

// ── 2. 三处注册表实际登记了什么（现在都由 pnpm tools:sync 生成） ──
const RENDERER_REGISTRY = 'renderer/config/tools.generated.ts'
const BACKEND_REGISTRY = 'electron/tool-registry.generated.ts'
const NAMESPACE_REGISTRY = 'electron/ipc-namespaces.generated.ts'

// 生成文件必须与 packaging.config.json 一致：改了配置忘了 sync 的话，
// 产物会按旧清单打包——这是最容易悄悄发生的错配。
{
  const selection = resolveConfig(rootDir)
  const expected = renderRegistries(rootDir, selection)
  for (const [relative, content] of Object.entries(expected.files)) {
    let current = null
    try {
      current = readFileSync(path.join(rootDir, relative), 'utf8')
    } catch { /* 缺文件下面会报 */ }
    if (current === null) fail(`${relative} 不存在（先跑 pnpm tools:sync）`)
    else if (current !== content) fail(`${relative} 与 packaging.config.json 不一致（先跑 pnpm tools:sync）`)
  }
}

const rendererRegistered = new Set(matchAll(RENDERER_REGISTRY, /from\s+'@tools\/([\w-]+)\/index'/g))
const backendRegistered = new Set(matchAll(BACKEND_REGISTRY, /tools\/([\w-]+)\/backend\/index\.ts/g))
const namespaceRegistered = new Set(matchAll(NAMESPACE_REGISTRY, /tools\/([\w-]+)\/backend\/ipc\/channels\.ts/g))

// 目录 ↔ 注册表双向比对。`hint` 说明漏改造成的后果，帮助判断该补哪一侧。
function reportBothWays(actual, declared, registryFile, hint) {
  for (const id of actual) {
    if (!declared.has(id)) fail(`tools/${id} 未出现在 ${registryFile}${hint}`)
  }
  for (const id of declared) {
    if (!actual.has(id)) fail(`${registryFile} 登记了 ${id}，但 tools/${id} 并不满足登记条件`)
  }
}

reportBothWays(tools, rendererRegistered, RENDERER_REGISTRY, '（首页与左轨都看不到它）')
reportBothWays(toolsWithBackend, backendRegistered, BACKEND_REGISTRY, '（主进程不会 initialize 它）')
reportBothWays(toolsWithBackend, namespaceRegistered, NAMESPACE_REGISTRY, '（preload 不暴露它的通道）')

// ── 3. 数据分层条目必须还能找到主人 ──
// 平台条目（toolId: 'app'）的 relativePath 形态不统一（有的是 `app/x.json`，有的是裸目录名
// 如 `quarantine`），只要求「有个路径」；工具条目则必须落在自己的目录下——
// 资产层允许整目录一条（relativePath === toolId，如本机下载库）。
let toolLayerEntries = 0
for (const entry of DATA_LAYER_ENTRIES) {
  if (entry.relativePath === '.') continue
  if (entry.toolId === 'app') continue
  toolLayerEntries += 1
  if (!tools.has(entry.toolId)) {
    fail(`数据分层条目 ${entry.id} 指向不存在的工具 '${entry.toolId}'（删工具时忘了删条目？）`)
  }
  if (entry.relativePath !== entry.toolId && !entry.relativePath.startsWith(`${entry.toolId}/`)) {
    fail(`条目 ${entry.id} 的 relativePath '${entry.relativePath}' 不在 '${entry.toolId}/' 之下`)
  }
}

// ── 4. shared/ 里不得再出现「工具专属」的模块 ──
// 工具专属的类型/纯函数应放 tools/<id>/shared/，否则删掉工具目录会留下孤儿文件
// （历史上 shared/env.ts、shared/sandbox.ts、shared/treease.ts 就是这么来的）。
for (const name of readdirSync(path.join(rootDir, 'shared')).filter(file => file.endsWith('.ts'))) {
  const base = name.slice(0, -3)
  const owner = toolDirs.find(id => id === base)
  if (!owner) continue
  fail(`shared/${name} 与工具 ${owner} 同名：工具专属模块应放在 tools/${owner}/shared/ 下`)
}

// ── 5. 平台代码不得按工具 id 写死路径 ──
// 这三处就是「注册表」本身，出现工具 id 是本职；其余任何地方出现都意味着删工具时会漏改。
// 工具专属的构建脚本（只为某一个工具产出产物）性质等同注册表，单独放行、逐条登记，
// 新增时必须显式加到这里，避免"顺手写死一个 id"。
const REGISTRY_FILES = new Set([RENDERER_REGISTRY, BACKEND_REGISTRY, NAMESPACE_REGISTRY])
const TOOL_SPECIFIC_SCRIPTS = new Set([
  // 只把 pikpak-get 的 NAS 入口打成 service.mjs，入口路径必然含该工具 id
  'scripts/build-pikpak-engine.mjs',
])
const SCAN_ROOTS = ['renderer', 'electron', 'backend', 'shared', 'scripts', 'browser-extension/lib']
const SCAN_EXTENSIONS = new Set(['.ts', '.vue', '.mjs', '.cjs', '.js'])
const SKIP_DIRS = new Set(['node_modules', 'dist', 'dist-electron', 'release', '.output', '.wxt', '__pycache__'])
const TOOL_REF = /@?tools\/([a-z0-9][\w-]*)/g

/** 注释里提到工具路径属于说明文字，不构成构建期耦合；只扫真实代码 */
function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function walk(relativeDir, visit) {
  const absoluteDir = path.join(rootDir, relativeDir)
  if (!existsSync(absoluteDir)) return
  for (const dirent of readdirSync(absoluteDir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(dirent.name)) continue
    const childRelative = path.posix.join(relativeDir, dirent.name)
    if (dirent.isDirectory()) {
      walk(childRelative, visit)
    } else if (SCAN_EXTENSIONS.has(path.extname(dirent.name))) {
      visit(childRelative)
    }
  }
}

const scanned = []
for (const root of SCAN_ROOTS) {
  walk(root, (relativeFile) => {
    scanned.push(relativeFile)
    if (REGISTRY_FILES.has(relativeFile) || TOOL_SPECIFIC_SCRIPTS.has(relativeFile)) return
    const code = stripComments(readFileSync(path.join(rootDir, relativeFile), 'utf8'))
    for (const match of code.matchAll(TOOL_REF)) {
      const id = match[1]
      // `tools/*`、`tools/<id>` 这类占位与 glob 不算（匹配要求首字符是字母数字）
      if (id === '<id>' || id === '*') continue
      // 插件 workspace 里 features/<id>/ 是该工具的插件侧代码，引用自己那个工具属正当
      const featureOwned = relativeFile.match(/^browser-extension\/lib\/features\/([^/]+)\//)
      if (featureOwned && featureOwned[1] === id) continue
      if (tools.has(id)) {
        fail(`${relativeFile} 里写死了 tools/${id}——平台代码不该按工具 id 拼路径（删除该工具时会漏改）`)
      } else {
        fail(`${relativeFile} 里引用了 tools/${id}，但该工具目录不存在（残留引用）`)
      }
    }
  })
}

// ── 6. 既有隐患提醒（不阻断） ──
if (read('renderer/router/routes.ts').includes('allToolRegistry')) {
  warnings.push('renderer/router/routes.ts 用的是未过滤的 allToolRegistry：被 devOnly / 平台过滤隐藏的工具仍可通过深链访问')
}

// ── 结果 ──
if (problems.length > 0) {
  console.error(`✗ 工具注册断言未通过（${problems.length} 项）：`)
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}

for (const warning of warnings) console.log(`⚠ ${warning}`)
console.log(
  `✓ 工具注册断言通过：${tools.size} 个工具 / ${toolsWithBackend.size} 个后端 / `
  + `${toolLayerEntries} 条工具数据分层 / 扫描 ${scanned.length} 个平台文件，无越界工具引用`,
)
