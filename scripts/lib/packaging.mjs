// 打包清单的**唯一读取入口**：工具注册生成器、Electron 构建、注册断言三处共用，
// 避免各写一份解析逻辑（清单一旦分叉，产物就会与断言不一致）。
//
// 清单格式（packaging.config.json）：
//   include : "*" 或工具 id 数组；缺省 = 全部
//   order   : 顺序表（首页在 createdAt 相同时按注册表顺序稳定排序，所以顺序必须固定）
//   profiles: 命名预设，用 `--profile <名字>` 选择
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

export const CONFIG_FILE = 'packaging.config.json'

export function loadConfig(rootDir) {
  const file = path.join(rootDir, CONFIG_FILE)
  if (!existsSync(file)) return { include: '*', order: [], profiles: {} }
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`${CONFIG_FILE} 不是合法 JSON：${error.message}`)
  }
}

/** 合并 profile（若给了名字）后得到生效的 include / order */
export function resolveConfig(rootDir, profileName) {
  const config = loadConfig(rootDir)
  const profile = profileName ? config.profiles?.[profileName] : undefined
  if (profileName && !profile) {
    const names = Object.keys(config.profiles ?? {})
    throw new Error(`packaging.config.json 里没有 profile「${profileName}」（可用：${names.join(', ') || '无'}）`)
  }
  const include = profile?.include ?? config.include ?? '*'
  const order = profile?.order ?? config.order ?? []
  return { include, order, profiles: config.profiles ?? {} }
}

/** 目录里的全部工具 id（有 index.ts 才算工具；只有空目录的是残留，由 tools:check 报） */
export function discoverToolIds(rootDir) {
  const toolsDir = path.join(rootDir, 'tools')
  if (!existsSync(toolsDir)) return []
  return readdirSync(toolsDir, { withFileTypes: true })
    .filter(dirent => dirent.isDirectory())
    .map(dirent => dirent.name)
    .filter(id => existsSync(path.join(toolsDir, id, 'index.ts')))
    .sort()
}

/** 按 include 过滤，再按 order 排序（order 里没提到的按 id 排在后面） */
export function selectTools(rootDir, { include, order }) {
  const all = discoverToolIds(rootDir)
  const included = include === '*' || include === undefined ? all : all.filter(id => include.includes(id))
  const rank = (id) => {
    const index = order.indexOf(id)
    return index === -1 ? Number.MAX_SAFE_INTEGER : index
  }
  return [...included].sort((a, b) => {
    const delta = rank(a) - rank(b)
    return delta !== 0 ? delta : a.localeCompare(b)
  })
}

/** 工具 id → preload 命名空间名（offline-pack → offlinePack） */
export function namespaceOf(toolId) {
  return toolId.replace(/-([a-z0-9])/g, (_, char) => char.toUpperCase())
}

/** 从 channels.ts 里读出真实的通道常量导出名（workbuddy2api-panel 是 WB2API_PANEL_IPC_CHANNELS，不规则） */
export function channelsExportOf(rootDir, toolId) {
  const file = path.join(rootDir, 'tools', toolId, 'backend', 'ipc', 'channels.ts')
  if (!existsSync(file)) return null
  const match = readFileSync(file, 'utf8').match(/export\s+const\s+([A-Z0-9_]*_IPC_CHANNELS)\b/)
  return match ? match[1] : null
}

/** 工具是否有后端（决定它是否进主进程注册表与 preload 命名空间） */
export function hasBackend(rootDir, toolId) {
  return existsSync(path.join(rootDir, 'tools', toolId, 'backend', 'index.ts'))
}

/**
 * 生成三份注册表的内容。返回值形如 { files: { 'renderer/config/tools.generated.ts': '...' } }。
 * 顺序完全由 order 决定，保证重新生成不会改变首页/左轨的次序。
 */
export function renderRegistries(rootDir, selection) {
  const tools = selectTools(rootDir, selection)
  const withBackend = tools.filter(id => hasBackend(rootDir, id))

  const header = what => `// 本文件由 \`pnpm tools:sync\` 生成，请勿手改。
// 内容取自 ${CONFIG_FILE}（include / order）；要改工具清单就改那份配置再重新生成。
// ${what}
`

  // ── 渲染层注册表 ──
  // import 行按路径排序（lint 要求），数组顺序仍由 order 决定（首页排序依赖它）
  const rendererImports = tools
    .map(id => `import ${namespaceOf(id)} from '@tools/${id}/index'`)
    .sort((a, b) => a.localeCompare(b))
    .join('\n')
  const rendererList = tools.map(id => namespaceOf(id)).join(', ')
  const rendererFile = `${header('渲染层注册表：首页 / 左轨 / 路由共用。')}
import type { ToolDefinition } from '../shared/types/tool'
${rendererImports}

export const allToolRegistry: ToolDefinition[] = [${rendererList}]
`

  // ── 主进程后端注册表 ──
  const backendImports = withBackend
    .map(id => `import { ${namespaceOf(id)}Backend } from '../tools/${id}/backend/index.ts'`)
    .sort((a, b) => a.localeCompare(b))
    .join('\n')
  const backendList = withBackend.map(id => `${namespaceOf(id)}Backend`).join(', ')
  const backendFile = `${header('主进程后端注册表：每个工具后端的 initialize / dispose。')}
${backendImports}

export const toolBackends = [${backendList}] as const
`

  // ── preload 命名空间表 ──
  const ipcLines = withBackend.map((id) => {
    const channels = channelsExportOf(rootDir, id)
    if (!channels) throw new Error(`tools/${id}/backend/ipc/channels.ts 里找不到 *_IPC_CHANNELS 导出`)
    return { id, channels }
  })
  const ipcImports = ipcLines
    .map(({ id, channels }) => `import { ${channels} } from '../tools/${id}/backend/ipc/channels.ts'`)
    .sort((a, b) => a.localeCompare(b))
    .join('\n')
  const ipcEntries = ipcLines
    .map(({ id, channels }) => `  { preloadNamespace: '${namespaceOf(id)}', channels: ${channels} },`)
    .join('\n')
  const ipcFile = `${header('preload 命名空间表：决定 window 上暴露哪些 API 与通道白名单。')}
import type { IpcChannels } from '../shared/ipc-validation.ts'
${ipcImports}

export interface GeneratedIpcNamespace {
  /** 渲染层 window 上暴露的对象名（preload contextBridge） */
  preloadNamespace: string
  /** 该命名空间允许 invoke / on 的通道白名单 */
  channels: IpcChannels
}

export const toolIpcNamespaces: GeneratedIpcNamespace[] = [
${ipcEntries}
]
`

  return {
    tools,
    withBackend,
    files: {
      'renderer/config/tools.generated.ts': rendererFile,
      'electron/tool-registry.generated.ts': backendFile,
      'electron/ipc-namespaces.generated.ts': ipcFile,
    },
  }
}
