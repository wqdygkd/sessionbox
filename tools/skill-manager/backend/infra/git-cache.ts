// 远端仓库缓存：把克隆落在数据目录的 cache 层，让「解析来源 → 检查更新 → 安装」只克隆一次。
//
// 布局（照正常克隆的目录形状，一眼能看出是哪个仓库）：
//
//   <root>/<host>/<owner>/<repo>/              ← 工作树（git clone 的结果，原地更新）
//   <root>/<host>/<owner>/.tmp-<repo>/         ← 首次克隆的临时目录，完成后 rename 成 <repo>
//
// 例：`repos/github.com/mattpocock/skills/`、`repos/gitlab.example.com/team/tools/`。
//
// 临时目录用固定名 `.tmp-<repo>`：不掺时间戳与随机串，一眼看得出是哪个仓库；
// 它只可能在「克隆被中断」时残留，所以每次克隆前直接删掉同名临时目录即可，不需要按年龄清理。
//
// 一个仓库一个目录、**不再按 commit sha 分层**：远端变了就 `git fetch` + `reset --hard`
// 原地更新，所以缓存不会随提交数无限增长；旧内容由 git 自己管理。
//
// 分层：本模块不解析数据目录。root 由 handlers 通过 `configureRepoCache()` 注入；
// 未注入时退化为「不缓存」（每次临时克隆后删掉），测试因此无需数据目录。
import { mkdir, readdir, rename, rm, stat, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { cloneGitSource, fetchAndReset, getHeadCommit, resolveRemoteCommit } from './sources/git.ts'

export interface RepoCacheHit {
  dir: string
  commitSha?: string
  /** true = 复用已有工作树（没有发生克隆） */
  fromCache: boolean
}

export interface RepoCacheOptions {
  /** 未访问超过 N 天视为可修剪 */
  maxAgeDays?: number
  /** 总体积上限（字节） */
  maxBytes?: number
}

const DEFAULT_MAX_AGE_DAYS = 30
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024 * 1024
/** 首次克隆的临时目录前缀：`.tmp-<repo>` */
const TMP_PREFIX = '.tmp-'

let cacheRoot: string | undefined

/** 注入缓存根目录（handlers 在注册时调用）。传 undefined 关闭缓存。 */
export function configureRepoCache(root: string | undefined): void {
  cacheRoot = root
}

export function isRepoCacheEnabled(): boolean {
  return cacheRoot !== undefined
}

export interface RepoLocation {
  host: string
  /** 路径段（owner / repo），已做文件名安全化 */
  segments: string[]
}

/** 目录名安全化：保留字母数字与 `. _ -`，其余换成 `_`，并挡掉 `.` / `..` / 空段。 */
function safeSegment(value: string): string {
  const cleaned = value.replace(/[^\w.-]+/g, '_').replace(/^\.+$/, '_')
  return cleaned || '_'
}

/**
 * 把来源地址拆成「主机 + 路径段」，用于拼缓存目录。
 *
 * 支持：`https://host/a/b.git`、`ssh://git@host/a/b.git`、`git@host:a/b.git`、
 * `git://host/a/b.git`、`file:///...` 与本地路径（主机记为 `local`）。
 */
export function repoCacheLocation(source: string): RepoLocation {
  const scp = /^git@([^:/\s]+):(.+)$/.exec(source)
  if (scp) {
    return { host: safeSegment(scp[1]!.toLowerCase()), segments: pathSegments(scp[2]!) }
  }

  try {
    const url = new URL(source)
    if (url.protocol === 'file:') {
      return { host: 'local', segments: pathSegments(decodeURIComponent(url.pathname)) }
    }
    return { host: safeSegment(url.hostname.toLowerCase()), segments: pathSegments(url.pathname) }
  }
  catch {
    // 本地路径 / 裸路径：用 local 兜底，最后一段当仓库名
    return { host: 'local', segments: pathSegments(source) }
  }
}

function pathSegments(rawPath: string): string[] {
  const parts = rawPath
    .split(/[/\\]+/)
    .map(part => part.trim())
    .filter(Boolean)
    .filter(part => part !== '.' && part !== '..')
    .map(part => part.replace(/\.git$/i, ''))
    .filter(Boolean)
    .map(safeSegment)
  // 至少要有仓库名，否则退回一个稳定占位，避免把文件直接写到 root 下
  return parts.length > 0 ? parts : ['_']
}

/** 某来源在缓存里的绝对目录：`<root>/<host>/<segments...>`。 */
export function repoCacheDir(root: string, source: string): string {
  const { host, segments } = repoCacheLocation(source)
  return join(root, host, ...segments)
}

/** 目录里是否已经是一个 git 工作树。 */
async function isGitWorktree(dir: string): Promise<boolean> {
  return await stat(join(dir, '.git')).then(() => true, () => false)
}

/**
 * 清掉目录下残留的 `.tmp-*`（克隆被中断留下的半成品）。
 *
 * 固定名意味着「存在即残留」——没有正在进行的克隆会留着它（克隆成功后立刻 rename）。
 * 启动时整树清一遍，克隆前再针对性删同名目录。
 */
export async function cleanupTempDirs(parentDir: string): Promise<number> {
  const entries = await readdir(parentDir, { withFileTypes: true }).catch(() => [])
  let removed = 0
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(TMP_PREFIX)) continue
    await rm(join(parentDir, entry.name), { recursive: true, force: true }).catch(() => {})
    removed++
  }
  return removed
}

/**
 * 确保某来源的工作树在缓存里，返回可扫描的目录。
 *
 * 顺序：先 `ls-remote` 拿远端口 sha（轻请求）→
 * - 缓存目录已是该 sha → 直接返回（0 次克隆、0 次抓取）；
 * - 缓存目录存在但 sha 不同 → `fetch --depth 1` + `reset --hard` 原地更新；
 * - 缓存目录不存在 → 清掉过期 tmp，克隆到同层 tmp，完成后 rename 成正式目录。
 */
export async function ensureRepoClone(
  source: string,
  ref: string | undefined,
  auth: { token?: string, timeoutMs?: number } = {},
): Promise<RepoCacheHit> {
  const parsed = { source, ref } as Parameters<typeof cloneGitSource>[0]

  // 未注入缓存根：临时克隆，调用方负责在 finally 里清理
  if (!cacheRoot) {
    const { tmpdir } = await import('node:os')
    const dir = join(tmpdir(), `edt-skill-repo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
    await mkdir(dir, { recursive: true })
    await cloneGitSource(parsed, dir, auth)
    return { dir, fromCache: false }
  }

  const dir = repoCacheDir(cacheRoot, source)
  const parent = join(dir, '..')
  const exists = await isGitWorktree(dir)
  const remoteSha = await resolveRemoteCommit(source, ref, auth).catch(() => undefined)

  if (exists) {
    const localSha = await getHeadCommit(dir)
    if (remoteSha && localSha && remoteSha.toLowerCase() === localSha.toLowerCase()) {
      const now = new Date()
      await utimes(dir, now, now).catch(() => {})
      return { dir, commitSha: localSha, fromCache: true }
    }
    // 远端变了（或探不到远端 sha）：原地抓取 + 重置，目录名不变
    await fetchAndReset(dir, ref, auth)
    const headSha = await getHeadCommit(dir)
    return { dir, commitSha: headSha, fromCache: false }
  }

  // 首次克隆：先删掉上次被杀留下的同名临时目录，克隆到 `.tmp-<repo>` 后 rename 成正式目录
  await mkdir(parent, { recursive: true })
  const repoName = repoCacheLocation(source).segments.at(-1) ?? '_'
  const tempDir = join(parent, `${TMP_PREFIX}${repoName}`)
  await rm(tempDir, { recursive: true, force: true }).catch(() => {})
  await mkdir(tempDir, { recursive: true })
  try {
    await cloneGitSource(parsed, tempDir, auth)
    const headSha = await getHeadCommit(tempDir) ?? remoteSha
    // 并发下另一个调用可能已经先落地：直接用它，丢掉自己的
    if (await isGitWorktree(dir)) {
      await rm(tempDir, { recursive: true, force: true }).catch(() => {})
      return { dir, commitSha: headSha, fromCache: true }
    }
    await rename(tempDir, dir)
    return { dir, commitSha: headSha, fromCache: false }
  }
  catch (error) {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}

export interface PruneResult {
  removed: number
  freedBytes: number
  kept: number
}

/**
 * 修剪缓存：删掉「超过 maxAgeDays 未访问」的仓库与超额的最旧仓库，直到总量 ≤ maxBytes。
 * 只动 cache 层里的 `skill-manager/repos`，不碰其它目录；顺带清掉超期的 tmp 残留。
 */
export async function pruneRepoCache(options: RepoCacheOptions = {}): Promise<PruneResult> {
  if (!cacheRoot) return { removed: 0, freedBytes: 0, kept: 0 }
  const maxAgeMs = (options.maxAgeDays ?? DEFAULT_MAX_AGE_DAYS) * 24 * 60 * 60 * 1000
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  const now = Date.now()

  const repos = await collectRepoDirs(cacheRoot)
  // 顺带清掉被杀掉的克隆留下的 tmp-*（启动时调用，所以超期阈值放宽到 24h）
  await cleanupAllTempDirs(cacheRoot)
  // 旧布局残留：`repos/<16位hex>/commit-<sha>/`。新布局第一层是 host（带点），
  // 纯 16 位小写 hex 只可能是旧 key，直接当垃圾删掉，省得用户自己找。
  await cleanupLegacyLayout(cacheRoot)
  const result: PruneResult = { removed: 0, freedBytes: 0, kept: repos.length }

  const survivors: Array<{ path: string, bytes: number, lastAccess: number }> = []
  for (const repo of repos) {
    const info = await stat(repo).catch(() => undefined)
    if (!info) continue
    if (now - info.mtimeMs > maxAgeMs) {
      const bytes = await measureTree(repo)
      await rm(repo, { recursive: true, force: true }).catch(() => {})
      result.removed++
      result.freedBytes += bytes
      result.kept--
      continue
    }
    survivors.push({ path: repo, bytes: await measureTree(repo), lastAccess: info.mtimeMs })
  }

  let total = survivors.reduce((sum, repo) => sum + repo.bytes, 0)
  for (const repo of survivors.sort((a, b) => a.lastAccess - b.lastAccess)) {
    if (total <= maxBytes) break
    await rm(repo.path, { recursive: true, force: true }).catch(() => {})
    total -= repo.bytes
    result.removed++
    result.freedBytes += repo.bytes
    result.kept--
  }

  return result
}

/** 旧布局（`<sha256(source@ref)>[0:16]` 当目录名）的残留，见 pruneRepoCache 里的说明。 */
const LEGACY_KEY_DIR = /^[\da-f]{16}$/

async function cleanupLegacyLayout(root: string): Promise<number> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  let removed = 0
  for (const entry of entries) {
    if (!entry.isDirectory() || !LEGACY_KEY_DIR.test(entry.name)) continue
    await rm(join(root, entry.name), { recursive: true, force: true }).catch(() => {})
    removed++
  }
  return removed
}

/**
 * 递归扫描的上限层数。
 *
 * 远端来源是 `<host>/<owner>/<repo>`（3 层），但本机路径来源会展开成
 * `<host=local>/<盘符或路径段…>/<repo>`，深度由用户路径决定，所以不能按远端形状卡 4 层。
 * 目录内的 `.git` 不会被下钻（工作树整棵跳过），符号链接也不跟随，16 层足够覆盖真实路径。
 */
const MAX_SCAN_DEPTH = 16

/** 整棵缓存树里的 tmp-* 残留。 */
async function cleanupAllTempDirs(root: string, depth = 0): Promise<number> {
  if (depth > MAX_SCAN_DEPTH) return 0
  let removed = await cleanupTempDirs(root)
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(TMP_PREFIX)) continue
    const full = join(root, entry.name)
    if (await isGitWorktree(full)) continue
    removed += await cleanupAllTempDirs(full, depth + 1)
  }
  return removed
}

/** 找到所有 git 工作树（层数上限见 MAX_SCAN_DEPTH）。 */
async function collectRepoDirs(root: string, depth = 0): Promise<string[]> {
  if (depth > MAX_SCAN_DEPTH) return []
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  const found: string[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const full = join(root, entry.name)
    if (await isGitWorktree(full)) {
      found.push(full)
      continue
    }
    found.push(...await collectRepoDirs(full, depth + 1))
  }
  return found
}

async function measureTree(root: string): Promise<number> {
  let total = 0
  const stack = [root]
  while (stack.length > 0) {
    const dir = stack.pop()!
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.isFile()) total += await stat(full).then(info => info.size).catch(() => 0)
    }
  }
  return total
}
