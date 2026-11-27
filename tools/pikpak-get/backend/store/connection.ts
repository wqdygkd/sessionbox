import type {
  PikpakGetConnectionInput,
  PikpakGetConnectionView,
  PikpakGetEngineMode,
} from '../../shared/pikpak-get.ts'
import { resolveLayerPath } from '../../../../backend/utils/data-layers.ts'
import { readJsonDocument, writeJsonDocument } from '../../../../backend/utils/json-store.ts'
import { sealSecret } from '../../../../backend/utils/secret-box.ts'

export interface StoredConnection {
  mode: PikpakGetEngineMode
  name: string
  url: string
  tokenSealed: string
}

function connectionPath(): string {
  return resolveLayerPath('config', 'pikpak-get', 'connection.json')
}

export function readConnection(): StoredConnection {
  const raw = readJsonDocument<Partial<StoredConnection>>(connectionPath(), () => ({ mode: 'nas' }))
  return {
    mode: raw.mode === 'local' ? 'local' : 'nas',
    name: raw.name ?? '',
    url: raw.url ?? '',
    tokenSealed: raw.tokenSealed ?? '',
  }
}

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim()
  if (!/^https?:\/\//i.test(trimmed)) return `http://${trimmed}`
  return trimmed.replace(/\/+$/, '')
}

const FALLBACK_NAMES = new Set(['本机引擎', 'NAS 引擎'])

/** 去掉自动生成的兜底名：兜底名按 mode 现算，不该落盘；只有用户自定义名才保留 */
function storedName(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim()
  return FALLBACK_NAMES.has(trimmed) ? '' : trimmed
}

export function getConnectionView(): PikpakGetConnectionView | null {
  const stored = readConnection()
  const fallback = stored.mode === 'local' ? '本机引擎' : 'NAS 引擎'
  const name = storedName(stored.name) || fallback
  if (stored.mode === 'local') {
    return { mode: 'local', name, url: '本机（内嵌）', hasToken: true }
  }
  if (!stored.url) return null
  return { mode: 'nas', name, url: stored.url, hasToken: Boolean(stored.tokenSealed) }
}

export function setConnection(input: PikpakGetConnectionInput): PikpakGetConnectionView {
  if (!input) throw new Error('连接参数非法')
  const existing = readConnection()
  const mode: PikpakGetEngineMode = input.mode === 'local' ? 'local' : 'nas'
  const fallbackName = mode === 'local' ? '本机引擎' : 'NAS 引擎'
  // 显式给的自定义名才落盘；空名 / 兜底名都不落盘，显示时按 mode 现算兜底
  const name = storedName(input.name) || storedName(existing.name)

  let url = ''
  let tokenSealed = ''
  if (mode === 'nas') {
    if (typeof input.url !== 'string' || !input.url.trim()) throw new Error('引擎地址不能为空')
    url = normalizeUrl(input.url)
    tokenSealed = input.token
      ? sealSecret(input.token.trim(), 'pikpak-get-engine-token')
      : existing.tokenSealed || ''
  }

  writeJsonDocument(connectionPath(), { mode, name, url, tokenSealed })

  const displayName = name || fallbackName
  if (mode === 'local') return { mode, name: displayName, url: '本机（内嵌）', hasToken: true }
  return { mode, name: displayName, url, hasToken: Boolean(tokenSealed) }
}
