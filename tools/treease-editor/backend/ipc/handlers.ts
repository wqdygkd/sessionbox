// treease-editor 的 IPC handler：两个通道都无参数，只转调站点服务。
import { ipcMain } from 'electron'
import { safeHandle } from '../../../../backend/utils/ipc-safety.ts'
import { getTreeaseSiteStatus, startTreeaseSiteService, stopTreeaseSiteService } from '../services/site-service.ts'
import { TREEASE_EDITOR_IPC_CHANNELS } from './channels.ts'

let handlersRegistered = false

export function registerTreeaseEditorHandlers(): void {
  if (handlersRegistered) return
  handlersRegistered = true

  safeHandle(ipcMain, TREEASE_EDITOR_IPC_CHANNELS.SITE_INFO, () => getTreeaseSiteStatus())
  safeHandle(ipcMain, TREEASE_EDITOR_IPC_CHANNELS.SITE_START, () => startTreeaseSiteService())
  safeHandle(ipcMain, TREEASE_EDITOR_IPC_CHANNELS.SITE_STOP, () => stopTreeaseSiteService())
}
