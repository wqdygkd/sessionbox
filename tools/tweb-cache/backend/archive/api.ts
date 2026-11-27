// 归档 API（v4）：页面通过同源 /api/archive/* 驱动消息级缓存。
//
// 边界：
// - 只接受 peer/mid/index/offset/字节；路径由 message-store 解析；
// - body 上限由 site-server 统一限制；这里只做参数校验与错误映射；
// - 不因远端错误删除本地内容（R5 的约束在 message-store 内同样适用）。
import type {
  ArchiveCommitRequest,
  ArchiveLibraryEvent,
  ArchiveMessageStatusEntry,
  ArchivePrepareRequest,
} from '../../shared/media-archive.ts'
import type { SiteApiContext } from './site-server.ts'
import { existsSync } from 'node:fs'
import { shell } from 'electron'
import { broadcastToWindows } from '../../../../backend/utils/broadcast.ts'
import { TWEB_ARCHIVE_LIBRARY_EVENT_CHANNEL } from '../../shared/tweb-cache.ts'
import {
  appendArchiveAttachment,
  archiveMessageDir,
  commitArchiveMessage,
  getArchiveMessageStatuses,
  listArchiveEquivalents,
  prepareArchiveMessage,
  readArchiveMessageManifest,
  saveArchiveThumbnail,
} from './message-store.ts'
import {
  readMessageIdValue,
  readOptionalDays,
  readPeerIdValue,
  readStatusHints,
  readTrashId,
} from './params.ts'
import {
  emptyArchiveTrash,
  listArchiveTrash,
  moveArchiveMessageToTrash,
  restoreArchiveTrash,
} from './trash-service.ts'

const MAX_STATUS_IDS = 500

function readIntParam(url: URL, name: string, min: number, max: number): number {
  const raw = url.searchParams.get(name)
  const value = raw === null ? Number.NaN : Number(raw)
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`参数 ${name} 非法`)
  return value
}

function readPeerId(url: URL): string {
  const peer = url.searchParams.get('peer') ?? ''
  if (!/^-?\d{1,20}$/.test(peer)) throw new Error('peer 非法')
  return peer
}

function headerValue(context: SiteApiContext, name: string): string | undefined {
  const raw = context.req.headers[name]
  return typeof raw === 'string' && raw ? raw : undefined
}

/**
 * 一条消息的归档状态同时推给两处：
 * - 内嵌页面（SSE `msg-status`）→ 消息角标与右键菜单；
 * - 工具渲染层（IPC `EVENT_LIBRARY`）→ 影库面板实时刷新状态与进度。
 */
function publishStatus(context: SiteApiContext, payload: ArchiveLibraryEvent): void {
  context.broadcast('msg-status', payload)
  broadcastToWindows(TWEB_ARCHIVE_LIBRARY_EVENT_CHANNEL, payload)
}

/** 提交 / 恢复后把等价副本也推成 complete；删除后只在对方没有自己的缓存时撤回 */
async function publishEquivalents(
  context: SiteApiContext,
  equivalents: Awaited<ReturnType<typeof listArchiveEquivalents>>,
  origin: { peerId: string, messageId: number },
  removed: boolean,
): Promise<void> {
  for (const counterpart of equivalents) {
    if (!removed) {
      publishStatus(context, {
        peerId: counterpart.peerId,
        messageId: counterpart.messageId,
        state: 'complete',
        via: counterpart.via,
        resolved: origin,
      })
      continue
    }
    const manifest = await readArchiveMessageManifest(counterpart.peerId, counterpart.messageId)
    if (manifest?.status === 'complete') continue
    publishStatus(context, {
      peerId: counterpart.peerId,
      messageId: counterpart.messageId,
      state: 'missing',
    })
  }
}

export async function handleArchiveApi(context: SiteApiContext): Promise<boolean> {
  const { req, url, sendJson, readJson, readBuffer } = context
  const method = req.method ?? 'GET'

  try {
    if (method === 'POST' && url.pathname === '/api/archive/prepare') {
      const body = await readJson<ArchivePrepareRequest>()
      if (!body || typeof body !== 'object' || !Array.isArray(body.attachments)) {
        throw new Error('prepare 参数非法')
      }
      readPeerIdValue(body.peer?.id)
      readMessageIdValue(body.messageId)
      const result = await prepareArchiveMessage(body)
      publishStatus(context, {
        peerId: body.peer.id,
        messageId: body.messageId,
        // prepare 一定跟着真实下载：先把状态推成「缓存中」，否则 blob 阶段（首片 append 之前）
        // 页面与影库会一直停在「部分缓存」。
        state: result.state === 'complete' ? 'complete' : 'downloading',
      })
      sendJson(200, result)
      return true
    }

    if (method === 'POST' && url.pathname === '/api/archive/append') {
      const peerId = readPeerId(url)
      const messageId = readIntParam(url, 'mid', 1, Number.MAX_SAFE_INTEGER)
      const index = readIntParam(url, 'index', 1, 999)
      const offset = readIntParam(url, 'offset', 0, Number.MAX_SAFE_INTEGER)
      const data = await readBuffer()
      const result = await appendArchiveAttachment({
        peerId,
        messageId,
        index,
        offset,
        data,
        complete: headerValue(context, 'x-edt-complete') === '1',
      })
      publishStatus(context, {
        peerId,
        messageId,
        state: result.complete ? 'partial' : 'downloading',
        received: result.received,
        expected: result.expected,
        progress: result.expected > 0 ? Math.min(1, result.received / result.expected) : 0,
      })
      sendJson(200, result)
      return true
    }

    if (method === 'POST' && url.pathname === '/api/archive/commit') {
      const body = await readJson<ArchiveCommitRequest>()
      if (!body || typeof body !== 'object' || !body.peer || typeof body.messageId !== 'number') {
        throw new Error('commit 参数非法')
      }
      readPeerIdValue(body.peer.id)
      readMessageIdValue(body.messageId)
      const result = await commitArchiveMessage({
        peerId: body.peer.id,
        messageId: body.messageId,
        text: body.text,
        textTruncated: body.textTruncated,
      })
      const equivalents = result.state === 'complete'
        ? await listArchiveEquivalents(body.peer.id, body.messageId)
        : []
      publishStatus(context, {
        peerId: body.peer.id,
        messageId: body.messageId,
        state: result.state,
      })
      if (equivalents.length) {
        await publishEquivalents(context, equivalents, { peerId: body.peer.id, messageId: body.messageId }, false)
      }
      sendJson(200, result)
      return true
    }

    if (method === 'POST' && url.pathname === '/api/archive/thumbnail') {
      const peerId = readPeerId(url)
      const messageId = readIntParam(url, 'mid', 1, Number.MAX_SAFE_INTEGER)
      const mediaKey = url.searchParams.get('mediaKey') ?? ''
      const mimeType = headerValue(context, 'content-type') ?? 'image/jpeg'
      const data = await readBuffer()
      const thumbnail = await saveArchiveThumbnail({ peerId, messageId, mediaKey, mimeType, data })
      sendJson(200, { saved: true, thumbnail })
      return true
    }

    if (method === 'GET' && url.pathname === '/api/archive/status') {
      const peerId = readPeerId(url)
      const ids = (url.searchParams.get('mids') ?? '')
        .split(',')
        .map(value => Number(value.trim()))
        .filter(value => Number.isSafeInteger(value) && value > 0)
        .slice(0, MAX_STATUS_IDS)
      const statuses: Record<string, ArchiveMessageStatusEntry> = await getArchiveMessageStatuses(peerId, ids)
      sendJson(200, { statuses })
      return true
    }

    if (method === 'POST' && url.pathname === '/api/archive/status') {
      const body = await readJson<{ peer?: { id?: string }, messages?: unknown }>()
      const peerId = readPeerIdValue(body?.peer?.id)
      const hints = readStatusHints(body?.messages)
      const statuses: Record<string, ArchiveMessageStatusEntry> = await getArchiveMessageStatuses(
        peerId,
        hints.map(hint => hint.messageId),
        hints,
      )
      sendJson(200, { statuses })
      return true
    }

    if (method === 'POST' && url.pathname === '/api/archive/delete') {
      const body = await readJson<{ peer?: { id?: string }, messageId?: number, retentionDays?: number }>()
      if (!body || typeof body !== 'object') throw new Error('delete 参数非法')
      const peerId = readPeerIdValue(body.peer?.id)
      const messageId = readMessageIdValue(body.messageId)
      const retentionDays = readOptionalDays(body.retentionDays, 'retentionDays')
      const equivalents = await listArchiveEquivalents(peerId, messageId)
      const entry = await moveArchiveMessageToTrash(peerId, messageId, retentionDays)
      publishStatus(context, {
        peerId,
        messageId,
        state: 'missing',
      })
      if (equivalents.length) {
        await publishEquivalents(context, equivalents, { peerId, messageId }, true)
      }
      sendJson(200, { state: 'missing', entry })
      return true
    }

    if (method === 'POST' && url.pathname === '/api/archive/reveal') {
      const body = await readJson<{ peer?: { id?: string }, messageId?: number }>()
      if (!body || typeof body !== 'object') throw new Error('reveal 参数非法')
      const peerId = readPeerIdValue(body.peer?.id)
      const messageId = readMessageIdValue(body.messageId)
      const dir = archiveMessageDir(peerId, messageId)
      if (!existsSync(dir)) throw new Error('本地没有该消息缓存')
      shell.showItemInFolder(dir)
      sendJson(200, { ok: true })
      return true
    }

    if (method === 'GET' && url.pathname === '/api/trash/list') {
      sendJson(200, { entries: await listArchiveTrash() })
      return true
    }

    if (method === 'POST' && url.pathname === '/api/trash/restore') {
      const body = await readJson<{ trashId?: string }>()
      const trashId = readTrashId(body?.trashId)
      const restored = await restoreArchiveTrash(trashId)
      const equivalents = restored.state === 'complete'
        ? await listArchiveEquivalents(restored.peerId, restored.messageId)
        : []
      publishStatus(context, {
        peerId: restored.peerId,
        messageId: restored.messageId,
        state: restored.state,
      })
      if (equivalents.length) {
        await publishEquivalents(context, equivalents, {
          peerId: restored.peerId,
          messageId: restored.messageId,
        }, false)
      }
      sendJson(200, { state: restored.state })
      return true
    }

    if (method === 'POST' && url.pathname === '/api/trash/empty') {
      const body = await readJson<{ olderThanDays?: number }>()
      const removed = await emptyArchiveTrash(readOptionalDays(body?.olderThanDays, 'olderThanDays'))
      sendJson(200, { removed })
      return true
    }

    // 归档已存在媒体的来源绑定（播放命中后补 peer/mid，不重新下载）；阶段 3 接入
    if (method === 'POST' && url.pathname === '/api/archive/bind') {
      sendJson(501, { error: 'bind is not wired yet' })
      return true
    }
  } catch (error) {
    sendJson(400, { error: (error as Error).message })
    return true
  }

  return false
}
