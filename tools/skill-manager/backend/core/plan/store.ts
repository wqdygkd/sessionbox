// 更新计划的持久化。
//
// 为什么需要：计划原本只存在内存 Map（15 分钟 TTL）。检查更新 → 关窗 / 重启 → 点「应用」
// 会得到 `plan-not-found`，而用户看到的是「我刚检查过，怎么说没有计划」。
// 计划本身是可再生的（重新检查即可重算），所以落在 cache 层、允许被清缓存带走。
//
// 分层约束：本模块不认识 Electron，也不解析数据目录——计划根由 handlers 通过
// `configurePlanStore()` 注入（与 `configureProjectRegistryProvider` 同一套做法）。
import type { GlobalLockEntry, GlobalLockFile, ProjectLockEntry, ProjectLockFile, Scope, SkillManagerRecord, SourceCatalog, UpdatePlan } from '../../../shared/skill-manager.ts'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** 计划有效期：与内存缓存一致 */
export const PLAN_TTL_MS = 15 * 60 * 1000

/**
 * 计划执行所需的最小路径集。
 * `backupRoot` 是必填——项目锁写回要留快照，两种 scope 都会给出（global 也有 lock-backups）。
 * 这里刻意不 import services 里的 `PlanPaths`，避免 core 反向依赖 services。
 */
export interface PlanPathsLite {
  projectPath?: string
  skillsDir: string
  lockPath: string
  trashRoot: string
  registryPath: string
  historyPath: string
  stagingRoot: string
  backupRoot: string
  removePolicy?: 'trash' | 'keep'
  /** 技能底座（数据目录）：应用计划时目标目录从这里复制 */
  libraryRoot?: string
}

export interface PlanContext {
  plan: UpdatePlan
  scope: Scope
  paths: PlanPathsLite
  catalog: SourceCatalog
  lockRaw: string
  lockSkills: Record<string, GlobalLockEntry | ProjectLockEntry>
  lockData: GlobalLockFile | ProjectLockFile
  records: Record<string, SkillManagerRecord>
  origins: Map<string, SkillManagerRecord['origin']>
  createdAtMs: number
}

/** 磁盘上的形状：Map 不能直接 JSON 化，改成数组 */
interface StoredContext extends Omit<PlanContext, 'origins' | 'paths'> {
  origins: Array<[string, SkillManagerRecord['origin']]>
  paths: PlanPathsLite
}

let plansRoot: string | undefined

/**
 * 注入计划根目录。未注入时退化为「只存内存」——
 * 单测默认走这条路径，因此不需要为它们准备数据目录。
 */
export function configurePlanStore(root: string | undefined): void {
  plansRoot = root
}

export function isPlanStorePersistent(): boolean {
  return plansRoot !== undefined
}

function planFile(root: string, planId: string): string {
  // planId 由我们自己生成（plan_<ts>_<hex>），仍然只允许安全字符，避免路径穿越
  const safe = planId.replace(/[^\w.-]+/g, '_')
  return join(root, `${safe}.json`)
}

export async function savePlanToDisk(context: PlanContext): Promise<void> {
  if (!plansRoot) return
  const root = plansRoot
  await mkdir(root, { recursive: true })
  const stored: StoredContext = {
    ...context,
    origins: [...context.origins.entries()],
  }
  await writeFile(planFile(root, context.plan.id), JSON.stringify(stored, null, 2), 'utf8')
}

export async function loadPlanFromDisk(planId: string): Promise<PlanContext | null> {
  if (!plansRoot) return null
  try {
    const raw = await readFile(planFile(plansRoot, planId), 'utf8')
    const stored = JSON.parse(raw) as StoredContext
    return { ...stored, origins: new Map(stored.origins) }
  }
  catch {
    return null
  }
}

export async function dropPlanFromDisk(planId: string): Promise<void> {
  if (!plansRoot) return
  await rm(planFile(plansRoot, planId), { force: true }).catch(() => {})
}

/** 清掉过期计划；启动/创建计划时顺手调用，避免 cache 目录无限增长 */
export async function pruneExpiredPlans(now = Date.now()): Promise<number> {
  if (!plansRoot) return 0
  const root = plansRoot
  let removed = 0
  let names: string[]
  try {
    names = await readdir(root)
  }
  catch {
    return 0
  }
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const file = join(root, name)
    try {
      const stored = JSON.parse(await readFile(file, 'utf8')) as StoredContext
      if (now - stored.createdAtMs > PLAN_TTL_MS) {
        await rm(file, { force: true })
        removed++
      }
    }
    catch {
      // 坏文件直接删，别让它一直占着（也算清理掉一项）
      await rm(file, { force: true }).catch(() => {})
      removed++
    }
  }
  return removed
}
