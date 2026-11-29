// treease-editor 后端入口：托管官方 web 构建产物（固定回环端口）+ 自己的 IPC 命名空间。
// 站点懒启动（首次打开工具页才起），关闭工具页即停。
import { registerTreeaseEditorHandlers } from './ipc/handlers.ts'
import { registerTreeaseDownloadBridge } from './services/download-bridge.ts'
import { stopTreeaseSiteService } from './services/site-service.ts'

export const treeaseEditorBackend = {
  initialize(): void {
    registerTreeaseEditorHandlers()
    // 导出落点：编辑器里的「导出」是页面侧下载，必须由主进程接住才能弹保存框
    registerTreeaseDownloadBridge()
  },

  async dispose(): Promise<void> {
    await stopTreeaseSiteService()
  },
}
