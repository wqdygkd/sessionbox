// 项目 scope 的安装适配器。
//
// 与全局适配器的差别只有四处：锁格式（v1/v2、排序、尾换行、备份）、
// 锁条目字段（computedHash 而非 skillFolderHash）、来源写法（本地来源转成项目相对路径）、
// 以及本地来源需要 realpath。事务顺序与回滚规则统一在 core/install/kernel.ts。
import type {
  InstallConflict,
  InstallResult,
  InstallSkillsRequest,
  ProgressHooks,
  ProjectLockEntry,
  ProjectLockFile,
  SourceCatalog,
  SourceCatalogEntry,
} from '../../shared/skill-manager.ts'
import type { InstallKernelAdapter, PreparedSkill } from '../core/install/kernel.ts'
import { randomBytes } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { isSafeSkillName, normalizeSkillNames } from '../core/concepts/skill-name.ts'
import { writeInstallAccounting } from '../core/install/accounting.ts'
import { lockUnavailable, runInstallTransaction } from '../core/install/kernel.ts'
import { readProjectLock, writeProjectLock } from '../core/locks/project-lock.ts'
import { InstallTransactionError } from '../infra/errors.ts'
import { lstatOrNull } from '../infra/fs-primitives.ts'
import { projectSourceOf } from './project-source.ts'
import { projectScopeId } from './projects.ts'

export interface ProjectInstallPaths {
  projectPath: string
  skillsDir: string
  lockPath: string
  trashRoot: string
  registryPath: string
  historyPath: string
  stagingRoot: string
  backupRoot: string
  /** 技能底座（数据目录）：项目安装也从这里复制；未给则退回 staging 直提交 */
  libraryRoot?: string
}

/**
 * 安装/更新一组技能到项目目录，只写项目锁；失败不删除旧目录。
 * 锁写入带 `expectedRaw` 守卫（项目锁是团队资产，绝不能覆盖别人的写入）。
 */
export async function installSkillsToProject(
  request: InstallSkillsRequest,
  paths: ProjectInstallPaths,
  hooks: ProgressHooks = {},
): Promise<InstallResult> {
  const requestedProject = request.projectPath ? resolve(request.projectPath) : paths.projectPath
  if (requestedProject !== paths.projectPath) {
    throw new InstallTransactionError('project-mismatch', '项目路径与安装目标不一致')
  }
  const projectPath = await realpath(requestedProject)
  const scopeId = request.scopeId?.startsWith('project:') ? request.scopeId : projectScopeId(projectPath)
  const names = normalizeSkillNames(request.names)
  const operationId = `smproj_${Date.now()}_${randomBytes(4).toString('hex')}`

  return runInstallTransaction({
    request: { ...request, names, scopeId },
    adapter: createProjectAdapter(paths, projectPath, scopeId),
    operationId,
    hooks,
  })
}

function createProjectAdapter(
  paths: ProjectInstallPaths,
  projectPath: string,
  scopeId: string,
): InstallKernelAdapter {
  return {
    scopeId,
    lockLabel: 'skills-lock.json',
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
      const lock = await readProjectLock(projectPath)
      if (!lock.ok) throw lockUnavailable('项目锁', lock.message)
      return { raw: lock.raw, data: lock.data }
    },
    async prepareCatalog(catalog) {
      // 本地来源统一成 realpath：锁里写的是相对路径，前缀必须稳定
      if (catalog.sourceType === 'local') catalog.source = await realpath(catalog.source)
      return catalog
    },
    preflight: (names, catalog, lockData) => preflightProject(names, catalog, lockData as ProjectLockFile, projectPath, paths),
    buildLock: (lockData, prepared, catalog) => buildNextProjectLock(lockData as ProjectLockFile, prepared, catalog, projectPath),
    async writeLock(next, guard) {
      const written = await writeProjectLock(next as ProjectLockFile, projectPath, {
        operationId: guard.operationId,
        backupRoot: paths.backupRoot,
        expectedRaw: guard.expectedRaw,
      })
      return { raw: written.raw, fingerprint: written.fingerprint }
    },
    afterCommit({ prepared, catalog, lock, now, operationId, warnings }) {
      writeInstallAccounting({
        prepared,
        catalog,
        scopeId,
        operationId,
        now,
        lockFingerprint: lock.fingerprint,
        paths,
        warnings,
      })
    },
  }
}

async function preflightProject(
  names: string[],
  catalog: SourceCatalog,
  lock: ProjectLockFile,
  projectPath: string,
  paths: ProjectInstallPaths,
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
      conflicts.push({ name, reason: 'untracked-target', message: `目标目录已存在但不在项目锁中：${name}` })
      continue
    }
    if (existingLock && !sameProjectSource(existingLock, catalog, entry, projectPath)) {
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

function buildNextProjectLock(
  lock: ProjectLockFile,
  prepared: PreparedSkill[],
  catalog: SourceCatalog,
  projectPath: string,
): ProjectLockFile {
  const skills: Record<string, ProjectLockEntry> = { ...lock.skills }
  for (const item of prepared) {
    const previous = skills[item.name]
    const source = projectSourceOf(catalog, projectPath)
    const entry: ProjectLockEntry = {
      ...previous,
      source,
      sourceType: catalog.sourceType,
      skillPath: item.entry.skillPath,
      computedHash: item.contentHash,
    }
    if (catalog.sourceType === 'git') entry.sourceUrl = catalog.sourceUrl ?? source
    else if (previous?.sourceUrl) entry.sourceUrl = previous.sourceUrl
    else delete entry.sourceUrl
    if (catalog.ref) entry.ref = catalog.ref
    else delete entry.ref
    skills[item.name] = entry
  }
  // 按读入版本写回：v1/v2 都不降级
  return { ...lock, version: lock.version, skills }
}

function sameProjectSource(
  lock: ProjectLockEntry,
  catalog: SourceCatalog,
  entry: SourceCatalogEntry,
  projectPath: string,
): boolean {
  if (lock.sourceType !== catalog.sourceType) return false
  if ((lock.skillPath ?? entry.skillPath) !== entry.skillPath) return false
  if (lock.sourceType === 'local') {
    return resolve(projectPath, lock.source) === resolve(catalog.source)
  }
  return stripTrailingSlash(lock.source) === stripTrailingSlash(catalog.source)
}

function stripTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '')
}
