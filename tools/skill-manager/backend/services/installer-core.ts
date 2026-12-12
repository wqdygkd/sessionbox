// 全局 scope 的安装适配器。
//
// 事务本体已合并进 core/install/kernel.ts；这里只留「全局 scope 怎么读锁、怎么写锁、
// 锁条目长什么样、提交后记什么账」，以及仍被其它模块复用的工具函数（对外导出名保持不变）。
import type {
  GlobalLockEntry,
  GlobalLockFile,
  InstallConflict,
  InstallResult,
  InstallSkillsRequest,
  ProgressHooks,
  SourceCatalog,
  SourceCatalogEntry,
} from '../../shared/skill-manager.ts'
import type { InstallKernelAdapter, PreparedSkill } from '../core/install/kernel.ts'
import { randomBytes } from 'node:crypto'
import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { groupOriginKey, sameSource } from '../core/concepts/origin.ts'
import { isSafeSkillName, normalizeSkillNames } from '../core/concepts/skill-name.ts'
import { writeInstallAccounting } from '../core/install/accounting.ts'
import { lockUnavailable, runInstallTransaction } from '../core/install/kernel.ts'
import { readGlobalLock, writeGlobalLock } from '../core/locks/global-lock.ts'
import { InstallTransactionError } from '../infra/errors.ts'
import { fingerprint, lstatOrNull } from '../infra/fs-primitives.ts'
import { safeHashOf } from '../infra/skill-hash.ts'

/** 24 小时前的 staging / 临时目录视为可清理 */
const STALE_AFTER_MS = 24 * 60 * 60 * 1000

export interface InstallPaths {
  skillsDir: string
  lockPath: string
  trashRoot: string
  registryPath: string
  historyPath: string
  stagingRoot: string
  /** 技能底座（数据目录）：全局安装也从这里复制；未给则退回 staging 直提交 */
  libraryRoot?: string
}

// ── 兼容再导出：这些名字原先都定义在本文件，被 project-installer / planner-core / adopt-core
//    等模块直接 import。实现已搬到 concepts / infra / core，这里只转发，避免一次性改 8 个调用方。
export { InstallTransactionError }
export { originOf, sameSource } from '../core/concepts/origin.ts'
export { stageCatalog, validateStagedSkill } from '../core/install/staging.ts'
export { lstatOrNull } from '../infra/fs-primitives.ts'

/** 仓库级来源键（`sourceType:source@ref`），历史名字保留 */
export function originKeyOf(catalog: SourceCatalog): string {
  return groupOriginKey(catalog)
}

/** 内容哈希的安全包装（失败返回 undefined），历史名字保留 */
export async function safeHash(path: string): Promise<string | undefined> {
  return safeHashOf(path)
}

/** 规整技能名列表，历史名字保留 */
export function normalizeNames(names: string[]): string[] {
  return normalizeSkillNames(names)
}

/** 技能名是否安全，历史名字保留 */
export function isSafeName(name: string): boolean {
  return isSafeSkillName(name)
}

/**
 * 安装/更新一组技能到全局目录。
 * `scopeId` 只接受 `global`：项目 scope 走 project-installer 的适配器。
 */
export async function installSkillsCore(
  request: InstallSkillsRequest,
  paths: InstallPaths,
  hooks: ProgressHooks = {},
): Promise<InstallResult> {
  const scopeId = request.scopeId ?? 'global'
  if (scopeId !== 'global') {
    throw new InstallTransactionError('scope-unsupported', '本步骤只支持安装到全局技能目录')
  }
  const names = normalizeSkillNames(request.names)
  const operationId = `sminstall_${Date.now()}_${randomBytes(4).toString('hex')}`
  return runInstallTransaction({
    request: { ...request, names, scopeId },
    adapter: createGlobalAdapter(paths),
    operationId,
    hooks,
  })
}

function createGlobalAdapter(paths: InstallPaths): InstallKernelAdapter {
  return {
    scopeId: 'global',
    lockLabel: '全局锁',
    paths: {
      skillsDir: paths.skillsDir,
      lockPath: paths.lockPath,
      registryPath: paths.registryPath,
      historyPath: paths.historyPath,
      stagingRoot: paths.stagingRoot,
      trashRoot: paths.trashRoot,
      libraryRoot: paths.libraryRoot,
    },
    async readLock() {
      const lock = await readGlobalLock(paths.lockPath)
      if (!lock.ok) throw lockUnavailable('全局锁', lock.message)
      return { raw: lock.raw, data: lock.data }
    },
    // 全局锁不需要改写来源：本地来源按原样记录
    prepareCatalog: async catalog => catalog,
    preflight: (names, catalog, lockData) => preflightGlobal(names, catalog, lockData as GlobalLockFile, paths),
    buildLock: (lockData, prepared, catalog, now) => buildNextGlobalLock(lockData as GlobalLockFile, prepared, catalog, now),
    async writeLock(next) {
      const raw = await writeGlobalLock(next as GlobalLockFile, paths.lockPath)
      return { raw, fingerprint: fingerprint(raw) }
    },
    afterCommit({ prepared, catalog, lock, now, operationId, warnings }) {
      writeInstallAccounting({
        prepared,
        catalog,
        scopeId: 'global',
        operationId,
        now,
        lockFingerprint: lock.fingerprint,
        paths,
        warnings,
      })
    },
  }
}

async function preflightGlobal(
  names: string[],
  catalog: SourceCatalog,
  lock: GlobalLockFile,
  paths: InstallPaths,
): Promise<InstallConflict[]> {
  const conflicts: InstallConflict[] = []
  const seen = new Set<string>()
  for (const name of names) {
    if (seen.has(name)) {
      conflicts.push({ name, reason: 'duplicate-name', message: `选择中重复出现：${name}` })
      continue
    }
    seen.add(name)
    if (!isSafeSkillName(name)) {
      conflicts.push({ name, reason: 'invalid-name', message: `技能名不合法：${name}` })
      continue
    }
    const candidates = catalog.entries.filter(entry => entry.name === name)
    if (candidates.length === 0) {
      throw new InstallTransactionError('skill-not-found', `来源中找不到技能：${name}`)
    }
    if (candidates.length > 1) {
      conflicts.push({ name, reason: 'ambiguous-name', message: `来源中有多个同名技能：${name}` })
      continue
    }
    const entry = candidates[0]
    const existingLock = lock.skills[name]
    const target = join(paths.skillsDir, name)
    const info = await lstatOrNull(target)

    if (info?.isSymbolicLink()) {
      conflicts.push({ name, reason: 'symlink-target', message: `目标是符号链接，拒绝覆盖：${name}` })
      continue
    }
    if (info && !existingLock) {
      conflicts.push({ name, reason: 'untracked-target', message: `目标目录已存在但不在锁中：${name}` })
      continue
    }
    if (existingLock && !sameSource(existingLock, catalog, entry)) {
      conflicts.push({
        name,
        reason: 'different-source',
        message: `同名技能来自不同来源：${name}`,
        existingSource: `${existingLock.sourceType}:${existingLock.source}`,
        incomingSource: `${catalog.sourceType}:${catalog.source}`,
      })
    }
  }
  return conflicts
}

function buildNextGlobalLock(
  lock: GlobalLockFile,
  prepared: PreparedSkill[],
  catalog: SourceCatalog,
  now: string,
): GlobalLockFile {
  const nextSkills: Record<string, GlobalLockEntry> = { ...lock.skills }
  for (const item of prepared) {
    const previous = nextSkills[item.name]
    const entry: GlobalLockEntry = {
      ...previous,
      source: catalog.source,
      sourceType: catalog.sourceType,
      skillPath: item.entry.skillPath,
      skillFolderHash: item.entry.folderSha ?? item.contentHash,
      installedAt: previous?.installedAt ?? now,
      updatedAt: now,
      installMode: 'copy',
    }
    if (catalog.sourceUrl) entry.sourceUrl = catalog.sourceUrl
    else delete entry.sourceUrl
    if (catalog.ref) entry.ref = catalog.ref
    else delete entry.ref
    nextSkills[item.name] = entry
  }
  return { ...lock, version: 3, skills: nextSkills }
}

/** 清理 24 小时前遗留的 staging 与目标目录临时文件夹；启动时调用。 */
export async function cleanupStaleInstallArtifacts(paths: InstallPaths): Promise<void> {
  const now = Date.now()
  await cleanupDirectory(paths.stagingRoot, now, () => true)
  await cleanupDirectory(paths.skillsDir, now, name => name.startsWith('.skill-manager-tmp-'))
}

async function cleanupDirectory(root: string, now: number, predicate: (name: string) => boolean): Promise<void> {
  let entries: string[]
  try {
    entries = await readdir(root)
  }
  catch {
    return
  }
  for (const name of entries) {
    if (!predicate(name)) continue
    const path = join(root, name)
    try {
      const info = await stat(path)
      if (now - info.mtimeMs > STALE_AFTER_MS) await rm(path, { recursive: true, force: true })
    }
    catch {
      // 已被其它清理动作删掉 / 无权限：跳过
    }
  }
}

/** 供 project-installer 复用的条目构造（保持两 scope 的来源字段口径一致） */
export type { SourceCatalogEntry }
