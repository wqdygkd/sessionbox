// 安装事务内核：**一份**实现，服务两种 scope。
//
// 合并前：installer-core.ts(552 行) 与 project-installer.ts(402 行) 的事务体逐行对应
// （staging → 校验 → 锁复检 → 回收站 → 原子替换 → 再复检 → 写锁 → registry → history → 回滚），
// 只在「锁格式、锁条目字段、相对来源路径、文案」上不同。任何一处回滚修好了另一处忘改，
// 就是「项目里删了一半」这种最难查的缺陷。
//
// 合并后的分工：
// - 内核（本文件）持有唯一的顺序与回滚规则；
// - 适配器只做声明式的事：怎么读锁 / 怎么写锁 / 锁条目长什么样 / 提交后记什么账。
//
// 内核不做的事（保持可测）：不碰 Electron、不解析数据目录、不读设置。
import type {
  InstallConflict,
  InstallResult,
  InstallSkillsRequest,
  ProgressHooks,
  SourceCatalog,
  SourceCatalogEntry,
} from '../../../shared/skill-manager.ts'
import type { TrashEntry } from '../../infra/executor.ts'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { InstallTransactionError } from '../../infra/errors.ts'
import {
  commitStagedDirectory,
  createTrashSession,
  exists,
  moveToTrash,
  restoreTrashEntry,
} from '../../infra/executor.ts'
import { fingerprint } from '../../infra/fs-primitives.ts'
import { safeHashOf } from '../../infra/skill-hash.ts'
import { resolveSource } from '../../infra/sources/catalog.ts'
import { publishToLibrary } from '../../services/skill-library.ts'
import { stageCatalog, validateStagedSkill } from './staging.ts'

export interface PreparedSkill {
  name: string
  entry: SourceCatalogEntry
  stagingDir: string
  contentHash: string
  action: 'install' | 'update'
}

export interface KernelPaths {
  skillsDir: string
  lockPath: string
  registryPath: string
  historyPath: string
  stagingRoot: string
  trashRoot: string
  /**
   * 技能底座（数据目录）。给了就先发布进底座、再从底座复制到目标；
   * 未给（测试里的纯本地路径）则直接拿 staging 提交，行为与旧版一致。
   */
  libraryRoot?: string
}

export interface InstallKernelAdapter {
  scopeId: string
  /** 锁的展示名，仅用于错误文案（`全局锁` / `skills-lock.json`） */
  lockLabel: string
  paths: KernelPaths
  /** 读锁；不可用时由适配器抛带 reasons 的错误 */
  readLock: () => Promise<{ raw: string, data: unknown }>
  /** 来源解析后的作用域修正（项目 scope 需要把本地来源转成 realpath） */
  prepareCatalog: (catalog: SourceCatalog) => Promise<SourceCatalog>
  preflight: (names: string[], catalog: SourceCatalog, lockData: unknown) => Promise<InstallConflict[]>
  buildLock: (lockData: unknown, prepared: PreparedSkill[], catalog: SourceCatalog, now: string) => unknown
  writeLock: (next: unknown, guard: { expectedRaw: string, operationId: string }) => Promise<{ raw: string, fingerprint: string }>
  /** 提交后记账：registry + history。适配器自行把失败降级为 warnings。 */
  afterCommit: (input: {
    prepared: PreparedSkill[]
    catalog: SourceCatalog
    lock: { raw: string, fingerprint: string }
    now: string
    operationId: string
    warnings: string[]
  }) => void
}

export interface RunInstallInput {
  request: InstallSkillsRequest
  adapter: InstallKernelAdapter
  /** 由调用方生成，便于日志/历史对齐 */
  operationId: string
  hooks?: ProgressHooks
}

/**
 * 安装 / 更新一组技能。
 * 不变量（改这个函数前先读）：
 * 1. 任何失败都不删旧目录；已提交的项按逆序回滚（先 rm 新目录，再从回收站搬回旧目录）。
 * 2. 动目标目录之前、写锁之前各复检一次锁字节，发现外部改动立即中止。
 * 3. 旧目录先进回收站再替换，绝不原地覆盖。
 */
export async function runInstallTransaction(input: RunInstallInput): Promise<InstallResult> {
  const { request, adapter, operationId } = input
  const progress = input.hooks?.progress
  const { paths } = adapter
  const names = request.names

  const lock = await adapter.readLock()

  progress?.({ phase: 'resolve', label: request.input })
  const catalog = await adapter.prepareCatalog(await resolveSource(request.input, request.ref))

  const conflicts = await adapter.preflight(names, catalog, lock.data)
  if (conflicts.length > 0) {
    return {
      operationId,
      scopeId: adapter.scopeId,
      status: 'conflict',
      installed: [],
      updated: [],
      conflicts,
      warnings: catalog.warnings,
      lockPath: paths.lockPath,
      registryPath: paths.registryPath,
    }
  }

  const stagingRoot = join(paths.stagingRoot, operationId)
  const staged = new Map<string, string>()
  const session = createTrashSession(paths.trashRoot, operationId, adapter.scopeId, 'install')
  const committed: Array<{ target: string, trashed?: TrashEntry }> = []
  const warnings = [...catalog.warnings]

  try {
    await mkdir(stagingRoot, { recursive: true })
    progress?.({ phase: 'download', label: catalog.displayName, current: 0, total: names.length })
    await stageCatalog(catalog, names, stagingRoot, staged)

    const prepared: PreparedSkill[] = []
    for (const name of names) {
      progress?.({ phase: 'validate', label: name, current: prepared.length + 1, total: names.length })
      const entry = catalog.entries.find(item => item.name === name)!
      const stagingDir = staged.get(name)
      if (!stagingDir) throw new InstallTransactionError('staging-missing', `未生成暂存目录：${name}`)
      const contentHash = await validateStagedSkill(stagingDir, name, entry, warnings)
      prepared.push({
        name,
        entry,
        stagingDir,
        contentHash,
        action: await exists(join(paths.skillsDir, name)) ? 'update' : 'install',
      })
    }

    // 在改动任何目标目录前确认锁没有被另一个进程改写。
    const beforeCommit = await adapter.readLock()
    if (beforeCommit.raw !== lock.raw) {
      throw new InstallTransactionError('lock-changed', `${adapter.lockLabel}在安装过程中被其他进程修改，已取消安装`)
    }

    for (const item of prepared) {
      progress?.({ phase: 'commit', label: item.name, current: committed.length + 1, total: prepared.length })
      const target = join(paths.skillsDir, item.name)
      // 先落底座：数据目录里的这一份才是内容来源，目标目录从它复制
      const sourceDir = paths.libraryRoot
        ? await publishToLibrary(paths.libraryRoot, item.name, item.stagingDir, {
            source: catalog.source,
            ref: catalog.ref ?? undefined,
            contentHash: item.contentHash,
          })
        : item.stagingDir
      let trashed: TrashEntry | undefined
      if (await exists(target)) {
        trashed = await moveToTrash(session, target, item.name, undefined, await safeHashOf(target))
      }
      try {
        await commitStagedDirectory(sourceDir, paths.skillsDir, item.name, operationId)
      }
      catch (error) {
        if (trashed) await restoreTrashEntry(trashed).catch(() => {})
        throw error
      }
      committed.push({ target, trashed })
    }

    // 提交后再读一次，覆盖 staging 期间的外部写入窗口。
    const beforeWrite = await adapter.readLock()
    if (beforeWrite.raw !== lock.raw) {
      throw new InstallTransactionError('lock-changed', `${adapter.lockLabel}在安装过程中被其他进程修改，已回滚`)
    }

    const now = new Date().toISOString()
    progress?.({ phase: 'lock' })
    const nextLock = adapter.buildLock(lock.data, prepared, catalog, now)
    const written = await adapter.writeLock(nextLock, { expectedRaw: lock.raw, operationId })

    const installed = prepared.filter(item => item.action === 'install').map(item => item.name)
    const updated = prepared.filter(item => item.action === 'update').map(item => item.name)
    const trashRef = session.entries.length > 0 ? session.id : undefined

    progress?.({ phase: 'registry' })
    adapter.afterCommit({ prepared, catalog, lock: written, now, operationId, warnings })

    progress?.({ phase: 'done', label: `${installed.length + updated.length} 个技能`, current: prepared.length, total: prepared.length })
    return {
      operationId,
      scopeId: adapter.scopeId,
      status: 'ok',
      installed,
      updated,
      conflicts: [],
      warnings,
      lockPath: paths.lockPath,
      registryPath: paths.registryPath,
      trashRef,
    }
  }
  catch (error) {
    for (const item of [...committed].reverse()) {
      await rm(item.target, { recursive: true, force: true }).catch(() => {})
      if (item.trashed) await restoreTrashEntry(item.trashed).catch(() => {})
    }
    throw error
  }
  finally {
    await rm(stagingRoot, { recursive: true, force: true }).catch(() => {})
  }
}

/** 锁文件不可用时的统一错误（适配器共享，避免两处文案漂移） */
export function lockUnavailable(label: string, message: string): InstallTransactionError {
  return new InstallTransactionError('lock-invalid', `${label}不可用：${message}`)
}

/** 供适配器复用的指纹（避免各写一份） */
export { fingerprint }
