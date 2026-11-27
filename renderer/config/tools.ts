import type { ToolClientTarget, ToolDefinition } from '../shared/types/tool'
import { allToolRegistry } from './tools.generated'

// 工具清单不在这里手写：`renderer/config/tools.generated.ts` 由 packaging.config.json 生成
// （`pnpm tools:sync`）。这里只负责「这台机器上哪些可用」的运行时过滤——
// 构建期决定「包里有哪些工具」，运行期决定「当前形态能用哪些」。
export { allToolRegistry }

function getCurrentToolClientTarget(): ToolClientTarget {
  // 兼容预加载时序：优先读 window.edtRuntime，兜底 UA 判断
  const w = window as unknown as { edtRuntime?: { target?: ToolClientTarget } }
  if (w.edtRuntime?.target) return w.edtRuntime.target
  if (navigator.userAgent.includes('Electron')) {
    // Electron 环境但 edtRuntime 尚未注入时，按平台推断
    if (navigator.userAgent.includes('Mac')) return 'mac'
    if (/Linux/i.test(navigator.userAgent) && !/Android/i.test(navigator.userAgent)) return 'linux'
    return 'win'
  }
  return 'web'
}

function filterToolsForCurrentTarget(tools: ToolDefinition[]): ToolDefinition[] {
  const target = getCurrentToolClientTarget()
  const isPackaged = window.edtRuntime?.isPackaged === true
  const bundledSiteMissing = isPackaged && window.edtRuntime?.hasTwebSite !== true
  return tools.filter(tool => !tool.disabled
    && !(tool.devOnly && isPackaged)
    && !(tool.requiresBundledSite && bundledSiteMissing)
    && tool.supportedTargets.includes(target))
}

// 动态 getter：避免在模块加载时固化 target，导致 Electron 中误判为 web
export function getToolRegistry(): ToolDefinition[] {
  return filterToolsForCurrentTarget(allToolRegistry)
}

export function getToolById(id: string): ToolDefinition | undefined {
  return getToolRegistry().find(tool => tool.id === id)
}
