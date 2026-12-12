// 精选清单：本地维护的推荐清单（独立于收藏）。config 层 JSON，与 favorites 同套读写。
import type { CuratedAddRequest, CuratedEntry, CuratedFile } from '../../shared/skill-manager.ts'
import { resolveLayerPath } from '../../../../backend/utils/data-layers.ts'
import { readJsonDocument, writeJsonDocument } from '../../../../backend/utils/json-store.ts'
import { skillOriginKey } from '../../shared/skill-manager.ts'

export function getDefaultCuratedPath(): string {
  return resolveLayerPath('config', 'skill-manager', 'curated.json')
}

export function emptyCurated(): CuratedFile {
  return { version: 1, entries: {} }
}

function validEntry(value: unknown): value is CuratedEntry {
  if (typeof value !== 'object' || value === null) return false
  const entry = value as Record<string, unknown>
  return typeof entry.key === 'string'
    && typeof entry.name === 'string'
    && typeof entry.addedAt === 'string'
    && typeof entry.origin === 'object'
    && entry.origin !== null
}

export function readCurated(path: string = getDefaultCuratedPath()): CuratedFile {
  const value = readJsonDocument<CuratedFile>(path, emptyCurated)
  if (!value || value.version !== 1 || typeof value.entries !== 'object' || value.entries === null) {
    return emptyCurated()
  }
  return {
    version: 1,
    entries: Object.fromEntries(Object.entries(value.entries).filter(([, entry]) => validEntry(entry))),
  }
}

export function writeCurated(file: CuratedFile, path: string = getDefaultCuratedPath()): CuratedFile {
  writeJsonDocument(path, file)
  return file
}

export function listCurated(): CuratedFile {
  return readCurated()
}

export function addCurated(request: CuratedAddRequest): CuratedFile {
  const name = request.name.trim()
  if (!name) throw new Error('技能名称不能为空')
  const path = getDefaultCuratedPath()
  const file = readCurated(path)
  const key = skillOriginKey(request.origin)
  const existing = file.entries[key]
  file.entries[key] = {
    key,
    name,
    note: request.note?.trim() || existing?.note,
    origin: request.origin,
    addedAt: existing?.addedAt ?? new Date().toISOString(),
  }
  return writeCurated(file, path)
}

export function removeCurated(key: string): CuratedFile {
  const path = getDefaultCuratedPath()
  const file = readCurated(path)
  if (!file.entries[key]) throw new Error('精选项不存在')
  delete file.entries[key]
  return writeCurated(file, path)
}
