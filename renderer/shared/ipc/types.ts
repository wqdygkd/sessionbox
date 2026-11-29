import type { ToolClientTarget } from '../types/tool'

// IPC 边界类型：window.interceptor / window.wxpEnhancer 等全局声明。
// preload 仅桌面端注入，纯浏览器预览（pnpm web）下这些命名空间与 edtRuntime 都不存在，
// 因此全部声明为可选；渲染层统一经 createIpcHelpers 取用（缺失时给出可读错误）。

export interface EdtRuntimeApi {
  target: ToolClientTarget
  platform: string
  isPackaged: boolean
  /**
   * 安装包内置了哪些本地站点（打包时由 afterPack 决定，如 `tweb` / `treease`）。
   * 工具以 `bundledSite` 声明自己依赖哪个站点，缺标识即视为「本安装包不可用」。
   */
  bundledSites: readonly string[]
  openExternal?: (url: string) => void
}

export interface IpcInvokeApi {
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>
  on: (channel: string, callback: (payload: unknown) => void) => () => void
  channels: Record<string, string>
}

declare global {
  interface Window {
    edtRuntime?: EdtRuntimeApi
    edtApp?: IpcInvokeApi
    interceptor?: IpcInvokeApi
    wxpEnhancer?: IpcInvokeApi
    offlinePack?: IpcInvokeApi
    outlookRegister?: IpcInvokeApi
    pikpakGet?: IpcInvokeApi
    skillManager?: IpcInvokeApi
    treeaseEditor?: IpcInvokeApi
    workbuddy2apiPanel?: IpcInvokeApi
  }
}

export {}
