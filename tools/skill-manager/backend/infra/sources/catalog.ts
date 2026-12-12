import type {
  InstalledSkill,
  Inventory,
  RepoCatalog,
  RepoCatalogEntry,
  SourceCatalog,
  SourceCatalogEntry,
} from '../../../shared/skill-manager.ts'
import type { GitAuth } from './git.ts'
import type { ParsedSource } from './parse.ts'
import { rm } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { ensureRepoClone, isRepoCacheEnabled } from '../git-cache.ts'
import { SourceResolutionError } from './errors.ts'
import { resolveGitCatalogAt } from './git.ts'
import { resolveLocalCatalog } from './local.ts'
import { githubGitUrl, parseSourceInput } from './parse.ts'

export interface SourceAuth { token?: string, timeoutMs?: number }

type SourceAuthProvider = (parsed: ReturnType<typeof parseSourceInput>) => Promise<SourceAuth | undefined> | SourceAuth | undefined

let sourceAuthProvider: SourceAuthProvider | undefined

/** 由 Electron 层注入：按 host 读取 secret-box 中的 PAT 与设置里的网络超时。 */
export function configureSourceAuthProvider(provider: SourceAuthProvider | undefined): void {
  sourceAuthProvider = provider
}

/** 安装阶段复用同一个凭据提供方：列目录能看到的私有仓库，下载/克隆也必须带同一份令牌。 */
export async function resolveSourceAuth(parsed: ReturnType<typeof parseSourceInput>): Promise<SourceAuth | undefined> {
  return await sourceAuthProvider?.(parsed)
}

/** 统一来源解析入口：GitHub / 通用 git / 本地目录；不下载、不安装。 */
export async function resolveSource(input: string, ref?: string): Promise<SourceCatalog> {
  const parsed = parseSourceInput(input, ref)
  const auth = await resolveSourceAuth(parsed)
  const catalog = parsed.sourceType === 'github'
    ? await resolveGithubCatalogViaClone(parsed, auth)
    : parsed.sourceType === 'git'
      ? await resolveGitCatalogViaCache(parsed, auth)
      : await resolveLocalCatalog(parsed)
  if (parsed.sourceType !== 'local' && parsed.subpath) filterSubpath(catalog, parsed.subpath)
  dedupeBySkillPath(catalog)
  warnDuplicateNames(catalog)
  return catalog
}

/**
 * 按 `skillPath` 去重：**一个目录只能是一个技能**。
 *
 * 现场见过同一个 `skills/taste-skill/SKILL.md` 出现两个条目（目录名一个、frontmatter 名一个），
 * 结果 UI 里同一目录显示两行、组头计数变成 2/2，安装还会生成两个目标目录与两条锁记录。
 * 名字派生已经统一到目录名（见 local.ts / github.ts），这里再兜一道：
 * 任何来源只要给出同一路径两次，只保留第一条并记一条 warning。
 */
export function dedupeBySkillPath(catalog: SourceCatalog): void {
  const seen = new Map<string, string>()
  const kept: typeof catalog.entries = []
  const dropped: string[] = []
  for (const entry of catalog.entries) {
    const key = entry.skillPath.replace(/\\/g, '/')
    const existing = seen.get(key)
    if (existing === undefined) {
      seen.set(key, entry.name)
      kept.push(entry)
      continue
    }
    dropped.push(entry.name)
  }
  if (dropped.length > 0) {
    catalog.entries = kept
    catalog.total = kept.length
    catalog.warnings.push(`已合并 ${dropped.length} 个指向同一目录的重复条目：${dropped.join('、')}`)
  }
}

/**
 * GitHub 来源：克隆到仓库缓存，再扫本地工作树。
 *
 * 不走 GitHub API 文件树，因为 API 只给路径、安装还得再下一趟 tarball，
 * 「检查更新 → 安装」就是两趟网络；克隆一次之后解析与安装读的是同一份工作树，
 * 而且 `repos/<key>/commit-<sha>/` 里留着快照，远端没变时连 `ls-remote` 之外没有任何网络。
 */
async function resolveGithubCatalogViaClone(
  parsed: ParsedSource,
  auth: GitAuth | null | undefined,
): Promise<SourceCatalog> {
  // 根目录技能用仓库名当技能名（`owner/repo` 带斜杠不能当目录名）
  const repoName = parsed.source.split('/')[1] ?? parsed.displayName
  const hit = await ensureRepoClone(githubGitUrl(parsed.source), parsed.ref, auth ?? {})
  try {
    const catalog = await resolveGitCatalogAt(
      hit.dir,
      { ...parsed, displayName: repoName },
      { headSha: hit.commitSha },
    )
    return {
      ...catalog,
      sourceType: 'github',
      source: parsed.source,
      sourceUrl: parsed.sourceUrl,
      displayName: parsed.displayName,
      host: parsed.host,
    }
  }
  finally {
    // 只在「没有缓存根」的退化模式下才有临时目录需要清
    if (!hit.fromCache && !isRepoCacheEnabled()) {
      await rm(hit.dir, { recursive: true, force: true }).catch(() => {})
    }
  }
}

/**
 * git 来源走仓库缓存：远端 sha 未变就完全跳过克隆，变了才浅克隆一次并留档。
 * 安装阶段（core/install/staging.ts）复用同一个 `ensureRepoClone`，
 * 所以「解析 → 安装」整条流程最多克隆一次。
 */
async function resolveGitCatalogViaCache(parsed: ParsedSource, auth: GitAuth | null | undefined): Promise<SourceCatalog> {
  const hit = await ensureRepoClone(parsed.source, parsed.ref, auth ?? {})
  try {
    return await resolveGitCatalogAt(hit.dir, parsed, { headSha: hit.commitSha })
  }
  finally {
    // 只在「没有缓存根」的退化模式下才有临时目录需要清；缓存命中/落地都由修剪逻辑管理
    if (!hit.fromCache && !isRepoCacheEnabled()) {
      await rm(hit.dir, { recursive: true, force: true }).catch(() => {})
    }
  }
}

/**
 * 库存来源注入。
 *
 * 仓库面板必须与主表看到**同一份**库存——主表用 `scanInventoryWithDisabled`
 * （合并了禁用区与 registry），面板此前却直接 `scanInventory`，结果面板里
 * 「已禁用」的技能显示成「未安装」。这里用注入而不是直接 import：`disabled-service`
 * 反过来依赖 `installer-core` → `sources/catalog`，直接 import 会形成环。
 */
let inventoryProvider: (() => Promise<Inventory>) | null = null

export function configureInventoryProvider(provider: () => Promise<Inventory>): void {
  inventoryProvider = provider
}

async function currentInventory(): Promise<Inventory> {
  // 没有兜底的直接 import：infra 不允许反向依赖 services（`disabled-service` → `installer-core`
  // → `catalog` 会成环）。生产路径由 handlers 注入，未注入属于装配错误，明确报出来。
  if (!inventoryProvider) {
    throw new SourceResolutionError('inventory-unavailable', '仓库目录需要先注入库存提供者')
  }
  return inventoryProvider()
}

/**
 * 最近一次「仓库技能面板」解析出来的 catalog，按 `scopeId|groupKey` 存。
 *
 * 用途：面板打开时解析一次来源（要远端技能列表 + 路径 + folder sha），
 * 之后每次勾选变化都重算计划——那一步只需要同一份 catalog，
 * 再解析一次等于每次勾选都打一趟远端，纯浪费。
 *
 * 生命周期：`getRepoCatalog()` 写入；任何写操作后清空（`clearCatalogCache()`）；
 * 面板关掉再打开会重新解析，所以陈旧窗口只有「面板开着的那段时间」。
 */
const catalogCache = new Map<string, SourceCatalog>()

export function catalogCacheKey(scopeId: string, groupKey: string): string {
  return `${scopeId}|${groupKey}`
}

export function rememberCatalog(key: string, catalog: SourceCatalog): void {
  catalogCache.set(key, catalog)
}

export function recallCatalog(key: string): SourceCatalog | undefined {
  return catalogCache.get(key)
}

export function clearCatalogCache(): void {
  catalogCache.clear()
}

/** 已安装仓库组的目录视图；只返回目录与本地状态，不触发安装。 */
export async function getRepoCatalog(scopeId: string, groupKey: string): Promise<RepoCatalog> {
  const inventory = await currentInventory()
  const scope = inventory.scopes.find(item => item.scope.id === scopeId)
  if (!scope) throw new SourceResolutionError('scope-not-found', '找不到对应的技能作用域')
  const group = scope.groups.find(item => item.key === groupKey)
  if (!group) throw new SourceResolutionError('group-not-found', '找不到对应的仓库组')
  if (group.orphan) throw new SourceResolutionError('orphan-group', '未托管技能没有远端来源，不能刷新目录')

  const input = sourceInputForGroup(group.origin.sourceType, group.origin.source, group.origin.sourceUrl, scope.scope.projectPath)
  const catalog = await resolveSource(input, group.origin.ref ?? undefined)
  // 面板后续的勾选预览复用这一份，不再重新解析来源
  rememberCatalog(catalogCacheKey(scopeId, groupKey), catalog)
  const used = new Set<string>()
  const entries: RepoCatalogEntry[] = catalog.entries.map((entry) => {
    const local = matchLocalSkill(group.skills, entry, used)
    if (local) used.add(local.key)
    return {
      ...entry,
      localState: local?.state,
      selected: Boolean(local),
      updateAvailable: false,
    }
  })

  return {
    ...catalog,
    groupKey,
    entries,
  }
}

function filterSubpath(catalog: SourceCatalog, subpath: string): void {
  const prefix = subpath.replace(/^\/+|\/+$/g, '')
  if (!prefix) return
  const entries = catalog.entries.filter(entry => entry.skillPath === `${prefix}/SKILL.md` || entry.skillPath.startsWith(`${prefix}/`))
  if (entries.length === 0) throw new SourceResolutionError('no-skills', `来源子路径下没有找到 SKILL.md：${prefix}`)
  catalog.entries = entries
  catalog.total = entries.length
  catalog.rootSkill = false
}

function warnDuplicateNames(catalog: SourceCatalog): void {
  const seen = new Map<string, number>()
  for (const entry of catalog.entries) seen.set(entry.name, (seen.get(entry.name) ?? 0) + 1)
  const duplicates = [...seen.entries()].filter(([, count]) => count > 1).map(([name]) => name)
  if (duplicates.length > 0 && !catalog.warnings.some(item => item.includes('同名技能'))) {
    catalog.warnings.push(`存在同名技能：${duplicates.join('、')}；安装时需按路径确认`)
  }
}

function sourceInputForGroup(
  sourceType: string,
  source: string,
  sourceUrl: string | undefined,
  projectPath: string | undefined,
): string {
  if (sourceType === 'github') return source
  if (sourceType === 'git') return sourceUrl ?? source
  if (sourceType === 'local') {
    if (isAbsolute(source)) return source
    return projectPath ? join(projectPath, source) : source
  }
  throw new SourceResolutionError('unsupported-source-type', `暂不支持 ${sourceType} 来源`)
}

function matchLocalSkill(
  skills: InstalledSkill[],
  entry: SourceCatalogEntry,
  used: Set<string>,
): InstalledSkill | undefined {
  const exact = skills.find(skill => !used.has(skill.key) && skill.skillPath === entry.skillPath)
  if (exact) return exact
  const byName = skills.filter(skill => !used.has(skill.key) && (skill.name === entry.name || skill.dirName === entry.name))
  return byName.length === 1 ? byName[0] : undefined
}
