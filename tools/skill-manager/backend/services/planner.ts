import type {
  ApplyPlanRequest,
  ApplyPlanResult,
  CheckUpdatesRequest,
  ProgressHooks,
  Scope,
  SelectionPlanRequest,
  UndoPlanRequest,
  UndoPlanResult,
  UninstallSkillRequest,
  UpdatePlan,
} from '../../shared/skill-manager.ts'
import type { PlanPaths } from './planner-core.ts'
import { resolveLayerPath } from '../../../../backend/utils/data-layers.ts'
import { resolveUninstallSelection } from '../core/plan/uninstall.ts'
import { scanInventory } from '../core/scan/scanner.ts'
import { catalogCacheKey, recallCatalog } from '../infra/sources/catalog.ts'
import { getDefaultInstallPaths, getDefaultProjectInstallPaths, getDefaultSkillManagerSettingsPath } from './installer.ts'
import { applyUpdatePlanCore, createUpdatePlanCore, undoPlanCore } from './planner-core.ts'
import { readSkillManagerSettings } from './settings.ts'

function removePolicy(): 'trash' | 'keep' {
  return readSkillManagerSettings(getDefaultSkillManagerSettingsPath()).removePolicy
}

function globalPaths(): PlanPaths {
  return {
    ...getDefaultInstallPaths(),
    backupRoot: resolveLayerPath('config', 'skill-manager', 'lock-backups'),
    removePolicy: removePolicy(),
  }
}

function projectPaths(projectPath: string): PlanPaths {
  return { ...getDefaultProjectInstallPaths(projectPath), removePolicy: removePolicy() }
}

async function findScope(scopeId: string): Promise<Scope> {
  const inventory = await scanInventory()
  const scope = inventory.scopes.find(item => item.scope.id === scopeId)?.scope
  if (!scope) throw new Error(`找不到作用域：${scopeId}`)
  return scope
}

function pathsFor(scope: Scope): PlanPaths {
  if (scope.kind === 'project') {
    if (!scope.projectPath) throw new Error('项目路径缺失')
    return projectPaths(scope.projectPath)
  }
  return globalPaths()
}

export async function checkUpdates(request: CheckUpdatesRequest, hooks: ProgressHooks = {}): Promise<UpdatePlan> {
  const scope = await findScope(request.scopeId)
  return createUpdatePlanCore(request, pathsFor(scope), hooks)
}

/**
 * 改选预览：勾选集合 = 期望成员关系。
 * 与 checkUpdates 共用同一个计划器，只是把 selection 传进去（kind 会变成 'selection'）。
 * 不落盘，不写锁——真正的执行走 applySelection。
 *
 * catalog 复用「打开面板时」解析出来的那一份（`getRepoCatalog` 存进 catalogCache）：
 * 勾选是高频动作，每次重新解析来源等于每次都打一趟远端，而远端在面板开着的这段时间里
 * 拿到的还是同一份数据。缓存缺失（例如直接调预览、没开过面板）时退回正常解析。
 */
export async function previewSelection(request: SelectionPlanRequest, hooks: ProgressHooks = {}): Promise<UpdatePlan> {
  const scope = await findScope(request.scopeId)
  const catalog = recallCatalog(catalogCacheKey(request.scopeId, request.groupKey))
  return createUpdatePlanCore(request, pathsFor(scope), hooks, { selection: request.selectedNames, catalog })
}

export function applyUpdatePlan(request: ApplyPlanRequest, hooks: ProgressHooks = {}): Promise<ApplyPlanResult> {
  return applyUpdatePlanCore(request, undefined, hooks)
}

export async function undoLastPlan(request: UndoPlanRequest): Promise<UndoPlanResult> {
  const scope = await findScope(request.scopeId)
  return undoPlanCore(request, pathsFor(scope))
}

/**
 * 卸载一个已托管技能。
 *
 * 刻意**不新写删除逻辑**：改成「选择集里去掉它」再跑同一套计划器 + 事务内核，
 * 于是自动获得回收站、锁条目删除、墓碑、history 与「撤销本次」——
 * 这些行为已经被 selection-plan 的测试覆盖，另行实现一套只会多一条要维护的删除路径。
 */
export async function uninstallSkill(request: UninstallSkillRequest, hooks: ProgressHooks = {}): Promise<ApplyPlanResult> {
  const inventory = await scanInventory()
  const { scope, groupKey, selection } = resolveUninstallSelection(inventory, request.scopeId, request.name)
  const paths = pathsFor(scope)

  const plan = await createUpdatePlanCore(
    { scopeId: request.scopeId, groupKey },
    paths,
    hooks,
    // 纯本地：删除不需要远端信息，别为它解析来源（那要一次 ls-remote，变了还要 fetch）
    { selection, offline: true },
  )
  const item = plan.items.find(entry => entry.name === request.name)
  if (!item || item.action !== 'remove') {
    throw new Error(`无法删除「${request.name}」：计划给出的动作是 ${item?.action ?? '未找到'}`)
  }
  return applyUpdatePlanCore({ planId: plan.id, names: [request.name] }, paths, hooks)
}
