import type { SkillManagerHistoryEntry, SkillManagerRecord, SourceCatalog } from '../../../shared/skill-manager.ts'
// 安装后的「记账」：registry 记录 + 仓库组集合 + 操作历史。
//
// 合并前这套逻辑在 installer-core 与 project-installer 各有一份，只有两处不同：
//   - 组键：全局写 `global|…`、项目写 `project:xxx|…`（**我的适配器重写时漏了全局前缀**，
//     这里统一改成 concepts/origin.ts 的 groupKey(scopeId, origin)——它是唯一实现）；
//   - 锁指纹来源：全局用锁原文指纹、项目用写锁时算出的指纹（两者都是 `sha256:<hex>`）。
// 其余（record 字段、三个集合、时间戳、失败降级为 warnings）完全相同。
//
// 记账失败**不应让安装失败**：内容与锁已经落盘，registry 只是索引，
// 下次扫描会按锁重建。所以这里逐段 try/catch，把错误塞进 warnings。
import type { PreparedSkill } from './kernel.ts'
import { logger } from '../../../../../backend/utils/logger.ts'
import { appendSkillManagerHistory } from '../../infra/history.ts'
import { readSkillManagerRegistry, upsertGroup, upsertRecord, writeSkillManagerRegistry } from '../../infra/registry.ts'
import { groupKey, originOf } from '../concepts/origin.ts'

export interface AccountingPaths {
  registryPath: string
  historyPath: string
}

export interface InstallAccountingInput {
  prepared: PreparedSkill[]
  catalog: SourceCatalog
  scopeId: string
  operationId: string
  now: string
  /** `sha256:<hex>`，写进 scope.lockFingerprint */
  lockFingerprint: string
  paths: AccountingPaths
  warnings: string[]
}

/** 安装 / 更新成功后的唯一记账入口（global 与 project 共用） */
export function writeInstallAccounting(input: InstallAccountingInput): void {
  const { prepared, catalog, scopeId, operationId, now, lockFingerprint, paths, warnings } = input

  try {
    const registry = readSkillManagerRegistry(paths.registryPath)
    const scope = registry.scopes[scopeId] ?? { records: {} }
    registry.scopes[scopeId] = scope

    for (const item of prepared) {
      const previous = scope.records[item.name]
      const record: SkillManagerRecord = {
        name: item.name,
        dirName: item.name,
        origin: originOf(catalog, item.entry),
        installMode: 'copy',
        baseline: { contentHash: item.contentHash, capturedAt: now, source: 'install' },
        remote: {
          folderSha: item.entry.folderSha,
          resolvedRef: catalog.resolvedRef,
          commitSha: catalog.commitSha,
          fetchedAt: now,
        },
        tracked: true,
        forked: false,
        state: 'installed',
        installedAt: previous?.installedAt ?? now,
        updatedAt: now,
        removedAt: null,
        removedReason: null,
        trashRef: null,
      }
      upsertRecord(registry, scopeId, item.name, record)
    }

    scope.lastScanAt = now
    scope.lockFingerprint = lockFingerprint

    const key = groupKey(scopeId, catalog)
    const previousGroup = registry.groups[key]
    const names = prepared.map(item => item.name)
    upsertGroup(registry, key, {
      selectedNames: dedupe([...(previousGroup?.selectedNames ?? []), ...names]),
      installedNames: dedupe([...(previousGroup?.installedNames ?? []), ...names]),
      lastFetchedNames: catalog.entries.map(entry => entry.name),
      lastFetchedAt: now,
      resolvedRef: catalog.resolvedRef,
      commitSha: catalog.commitSha,
      lastPlanId: operationId,
    })
    writeSkillManagerRegistry(registry, paths.registryPath)
  }
  catch (error) {
    warnings.push(`registry 写入失败：${(error as Error).message}`)
    logger.warn('Failed to write skill-manager registry', { scopeId, error: (error as Error).message })
  }

  try {
    const entry: SkillManagerHistoryEntry = {
      id: `hist_${operationId}`,
      at: now,
      action: prepared.some(item => item.action === 'update') ? 'update' : 'install',
      scopeId,
      operationId,
      names: prepared.map(item => item.name),
      status: 'ok',
    }
    appendSkillManagerHistory(entry, paths.historyPath)
  }
  catch (error) {
    warnings.push(`history 写入失败：${(error as Error).message}`)
    logger.warn('Failed to write skill-manager history', { scopeId, error: (error as Error).message })
  }
}

function dedupe(values: string[]): string[] {
  return [...new Set(values)]
}
