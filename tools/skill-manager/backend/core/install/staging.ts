// 暂存（staging）：把一个来源里选中的技能落到磁盘、校验、算内容哈希。
//
// 全局安装与项目安装只在「锁怎么写、registry 怎么写」上不同，暂存与校验完全一致，
// 所以这一段从 installer-core 抽出来，两边共用。
import type { SourceCatalog, SourceCatalogEntry } from '../../../shared/skill-manager.ts'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { hashSkillDirectory } from '../../core/hash.ts'
import { parseSkillFrontmatter } from '../../core/scan/scanner.ts'
import { InstallTransactionError } from '../../infra/errors.ts'
import { copyTreeSafe } from '../../infra/executor.ts'
import { ensureRepoClone, isRepoCacheEnabled } from '../../infra/git-cache.ts'
import { resolveSourceAuth } from '../../infra/sources/catalog.ts'
import { githubGitUrl, parseSourceInput } from '../../infra/sources/parse.ts'

export const SKILL_FILE = 'SKILL.md'
/** 单个技能允许的上限（防止选中一个把整仓拷进来的目录） */
export const MAX_SKILLS_PER_OPERATION = 200

/**
 * 把 catalog 里选中的技能复制/解包到 `stagingRoot/skills/<name>`。
 * 未选中的技能不落盘——「只装一个就只下载一个」在这里兑现。
 */
export async function stageCatalog(
  catalog: SourceCatalog,
  names: string[],
  stagingRoot: string,
  staged: Map<string, string>,
  /**
   * 调用方已经解析好的条目（按路径匹配过）。
   * 传了就**只装这些**，不再按名字回筛——否则「计划里用 toPath 匹配」与
   * 「暂存按 name 匹配」会给出两个不同的集合，表现为莫名其妙的 staging-missing。
   */
  explicitEntries?: SourceCatalogEntry[],
): Promise<void> {
  const selected = explicitEntries ?? catalog.entries.filter(entry => names.includes(entry.name))

  if (catalog.sourceType === 'github' || catalog.sourceType === 'git') {
    const parsed = parseSourceInput(catalog.source, catalog.ref ?? undefined)
    const auth = await resolveSourceAuth(parsed)
    // 复用仓库缓存：解析阶段已经克隆过同一 (source, ref)，这里直接拷贝，不再克隆第二次。
    // GitHub 与 git 共用同一个缓存键（`githubGitUrl`），所以两阶段命中同一份工作树。
    const repo = catalog.sourceType === 'github' ? githubGitUrl(parsed.source) : parsed.source
    const hit = await ensureRepoClone(repo, parsed.ref, auth ?? {})
    try {
      for (const entry of selected) await stageEntry(hit.dir, entry, stagingRoot, staged)
    }
    finally {
      // 只有「没有缓存根」的退化模式才有临时目录需要清
      if (!hit.fromCache && !isRepoCacheEnabled()) {
        await rm(hit.dir, { recursive: true, force: true }).catch(() => {})
      }
    }
    return
  }

  if (catalog.sourceType === 'local') {
    const parsed = parseSourceInput(catalog.source)
    if (!parsed.localPath) throw new InstallTransactionError('source-invalid', '本地来源缺少路径')
    for (const entry of selected) await stageEntry(parsed.localPath, entry, stagingRoot, staged)
    return
  }

  throw new InstallTransactionError('source-unsupported', `暂不支持安装来源：${catalog.sourceType}`)
}

async function stageEntry(
  sourceRoot: string,
  entry: SourceCatalogEntry,
  stagingRoot: string,
  staged: Map<string, string>,
): Promise<void> {
  const sourceDir = entry.skillPath === SKILL_FILE
    ? sourceRoot
    : join(sourceRoot, ...dirname(entry.skillPath).split('/'))
  const destination = join(stagingRoot, 'skills', entry.name)
  await mkdir(join(stagingRoot, 'skills'), { recursive: true })
  await copyTreeSafe(sourceDir, destination)
  staged.set(entry.name, destination)
}

/** 校验暂存目录里确实是一个技能，并返回 CLI 口径的内容哈希 */
export async function validateStagedSkill(
  stagingDir: string,
  name: string,
  entry: SourceCatalogEntry,
  warnings: string[],
): Promise<string> {
  let markdown: string
  try {
    markdown = await readFile(join(stagingDir, SKILL_FILE), 'utf8')
  }
  catch {
    throw new InstallTransactionError('invalid-skill', `技能缺少 SKILL.md：${name}`)
  }
  const frontmatter = parseSkillFrontmatter(markdown)
  if (!frontmatter) {
    throw new InstallTransactionError('invalid-skill', `SKILL.md 缺少合法 frontmatter：${name}`)
  }
  if (frontmatter.name && frontmatter.name !== name) {
    warnings.push(`技能「${name}」的 frontmatter name 为「${frontmatter.name}」，以目录名为准`)
  }
  if (!entry.skillPath.endsWith(SKILL_FILE)) {
    throw new InstallTransactionError('invalid-skill', `来源路径不是 SKILL.md：${name}`)
  }
  return hashSkillDirectory(stagingDir)
}
