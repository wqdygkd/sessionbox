// 主进程工具后端注册表。
// 具体清单由 `pnpm tools:sync` 按 packaging.config.json 生成到 ./tool-registry.generated.ts，
// 本文件只保留对外契约（类型 + 稳定导出名），业务侧不要在这里手写 import。
import { toolBackends as generatedToolBackends } from './tool-registry.generated.ts'

export interface ToolBackend {
  initialize: () => void
  dispose?: () => Promise<void> | void
}

export const toolBackends: ToolBackend[] = [...generatedToolBackends]
