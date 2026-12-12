// 已添加的任意技能根目录（folder 作用域）：直接扫描该目录（不是 <dir>/.agents/skills），无锁，
// 目录里的每个含 SKILL.md 的子目录都按「未托管」处理。config 层 JSON。
import type { FolderRecord, FolderRegistry } from '../../shared/skill-manager.ts'
import { createHash } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, parse, resolve } from 'node:path'
import process from 'node:process'
import { readJsonDocument, writeJsonDocument } from '../../../../backend/utils/json-store.ts'

export const FOLDER_REGISTRY_VERSION = 1 as const

export function emptyFolderRegistry(): FolderRegistry {
  return { version: FOLDER_REGISTRY_VERSION, folders: [] }
}

export function readFolderRegistry(path: string): FolderRegistry {
  const value = readJsonDocument<FolderRegistry>(path, emptyFolderRegistry)
  if (!value || value.version !== FOLDER_REGISTRY_VERSION || !Array.isArray(value.folders)) {
    return emptyFolderRegistry()
  }
  return value
}

export function writeFolderRegistry(registry: FolderRegistry, path: string): void {
  writeJsonDocument(path, registry)
}

export function folderScopeId(folderPath: string): string {
  const digest = createHash('sha256').update(folderPath).digest('hex').slice(0, 12)
  return `folder:${digest}`
}

function samePath(a: string, b: string): boolean {
  const normalize = (value: string) => {
    const resolved = resolve(value)
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  }
  return normalize(a) === normalize(b)
}

function assertNotSystemPath(path: string): void {
  if (samePath(path, parse(path).root)) throw new Error('不能把文件系统根目录登记为技能根目录')
  if (samePath(path, homedir())) throw new Error('不能把用户主目录登记为技能根目录')
}

export async function normalizeFolderPath(input: string): Promise<string> {
  if (!input.trim()) throw new Error('目录路径不能为空')
  const absolute = resolve(input)
  assertNotSystemPath(absolute)

  let normalized: string
  try {
    normalized = await realpath(absolute)
  } catch {
    throw new Error(`目录不存在或无法访问：${absolute}`)
  }
  assertNotSystemPath(normalized)

  let info
  try {
    info = await stat(normalized)
  } catch {
    throw new Error(`目录不存在或无法访问：${normalized}`)
  }
  if (!info.isDirectory()) throw new Error('所选路径不是目录')
  return normalized
}

export async function addFolder(input: string, registryPath: string): Promise<FolderRecord> {
  const path = await normalizeFolderPath(input)
  const registry = readFolderRegistry(registryPath)
  const existing = registry.folders.find(folder => folder.path === path)
  if (existing) return existing

  const record: FolderRecord = {
    id: folderScopeId(path),
    name: basename(path) || path,
    path,
    addedAt: new Date().toISOString(),
  }
  writeFolderRegistry({ version: FOLDER_REGISTRY_VERSION, folders: [...registry.folders, record] }, registryPath)
  return record
}

export async function removeFolder(id: string, registryPath: string): Promise<void> {
  const registry = readFolderRegistry(registryPath)
  const next = registry.folders.filter(folder => folder.id !== id)
  if (next.length !== registry.folders.length) {
    writeFolderRegistry({ ...registry, folders: next }, registryPath)
  }
}

export async function renameFolder(id: string, name: string, registryPath: string): Promise<FolderRecord> {
  const registry = readFolderRegistry(registryPath)
  const index = registry.folders.findIndex(folder => folder.id === id)
  if (index < 0) throw new Error('文件夹不存在')
  const current = registry.folders[index]!
  const next: FolderRecord = { ...current, name: name.trim() || current.name }
  const folders = [...registry.folders]
  folders[index] = next
  writeFolderRegistry({ ...registry, folders }, registryPath)
  return next
}
