// 承接 webview 里的下载（编辑器「导出」走的就是 `<a download>` / blob URL）：交保存对话框，
// 而不是 Chromium 默认的「静默写进系统下载目录」——用户在工具里看不到落点，也没法改名。
//
// 只在 treease 自己的分区上生效；其它工具的分区完全不受影响。
import { existsSync } from 'node:fs'
import path from 'node:path'
import { app, dialog, session } from 'electron'
import { logger } from '../../../../backend/utils/logger.ts'
import { TREEASE_WEBVIEW_PARTITION } from '../../../../shared/webview.ts'

let registeredPartitions = new Set<string>()

/** 幂等：分区上只挂一次 will-download（重复挂会让同一份文件弹两次对话框） */
export function registerTreeaseDownloadBridge(): void {
  const partition = TREEASE_WEBVIEW_PARTITION
  if (registeredPartitions.has(partition)) return
  registeredPartitions.add(partition)

  const target = session.fromPartition(partition)
  target.on('will-download', (_event, item) => {
    const suggested = item.getFilename() || 'treease-export'
    const defaultDir = app.getPath('downloads')
    const result = dialog.showSaveDialogSync({
      title: '导出 Treease 文档',
      defaultPath: path.join(defaultDir, suggested),
      // 目录不存在时（无 downloads 目录的精简系统）退回 appData，仍然给一个可写落点
      ...(existsSync(defaultDir) ? {} : { defaultPath: suggested }),
    })
    if (!result) {
      item.cancel()
      logger.info('treease export cancelled', { filename: suggested })
      return
    }
    item.setSavePath(result)
  })
}

/** 仅供测试重置：生产路径不会重复注册，也不需要注销分区的监听 */
export function resetTreeaseDownloadBridgeForTests(): void {
  registeredPartitions = new Set<string>()
}
