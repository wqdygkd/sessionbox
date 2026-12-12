// 技能底座（library）：**数据目录里保存的那一份技能本体**。
//
// 安装到全局（`~/.agents/skills`）还是安装到某个项目（`<项目>/.agents/skills`），
// 内容都来自这里 —— 目标目录是「部署出来的副本」，底座才是唯一的内容来源。
//
// 布局：
//
//   <assets>/skill-manager/library/<技能名>/
//     SKILL.md …
//     .skill-manager-meta.json     { name, source?, ref?, contentHash?, publishedAt }
//
// 为什么放 assets：它是用户可恢复的底稿（换机、迁移、上游删库后还能重装），
// 清缓存不能带走（见 data-layers 的判定链）。
//
// 为什么按名字而不是按「来源 + sha」建目录：底座是「这个技能现在应该是什么样」，
// 不是历史归档（历史在 trash / 仓库缓存里）。同名技能以最后一次发布为准。
import type { Inventory } from '../../shared/skill-manager.ts'
import { lstat, mkdir, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { hashSkillDirectory } from '../core/hash.ts'
import { copyTreeSafe } from '../infra/executor.ts'

export const LIBRARY_META_FILE = '.skill-manager-meta.json'

export interface LibraryMeta {
  name: string
  source?: string
  ref?: string
  contentHash?: string
  publishedAt: string
}

export interface SeedResult {
  seeded: number
  skipped: number
  warnings: string[]
}

export function libraryEntryPath(libraryRoot: string, name: string): string {
  return join(libraryRoot, name)
}

/** 底座里是否已经有这个技能。 */
export async function hasLibraryEntry(libraryRoot: string, name: string): Promise<boolean> {
  return await lstat(libraryEntryPath(libraryRoot, name)).then(info => info.isDirectory(), () => false)
}

/**
 * 把一份技能内容发布进底座，返回底座目录。
 *
 * 先复制到同层临时目录再 `rename` 覆盖，所以底座里**不会出现半个技能**：
 * 中途失败只留下 `tmp-*`，原底座不动。目标已存在时先删再 rename（Windows 不能 rename 覆盖非空目录）。
 */
export async function publishToLibrary(
  libraryRoot: string,
  name: string,
  sourceDir: string,
  meta: Omit<LibraryMeta, 'name' | 'publishedAt'> & { publishedAt?: string } = {},
): Promise<string> {
  await mkdir(libraryRoot, { recursive: true })
  const target = libraryEntryPath(libraryRoot, name)
  const temp = join(libraryRoot, `tmp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`)

  // 符号链接安装：底座要存真实内容（copyTreeSafe 拒绝直接复制链接）
  const info = await lstat(sourceDir).catch(() => undefined)
  if (!info) throw new Error(`技能目录不存在：${name}`)
  const from = info.isSymbolicLink() ? await realpath(sourceDir) : sourceDir

  try {
    await copyTreeSafe(from, temp)
    const payload: LibraryMeta = {
      name,
      source: meta.source,
      ref: meta.ref,
      contentHash: meta.contentHash,
      publishedAt: meta.publishedAt ?? new Date().toISOString(),
    }
    await writeFile(join(temp, LIBRARY_META_FILE), `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
    await rm(target, { recursive: true, force: true })
    await rename(temp, target)
    return target
  }
  catch (error) {
    await rm(temp, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}

/**
 * 用当前库存给底座补种：技能根里有目录、底座里还没有的，复制进去。
 *
 * 用途是「历史安装」与「外部工具装的技能」：底座机制上线前装的技能只有部署副本，
 * 没有底座；启动时补一次，之后更新/重装就有内容来源了。
 * 底座已有的**不覆盖**——底座才是来源，不能被部署副本反向覆盖。
 */
export async function seedLibraryFromInventory(inventory: Inventory, libraryRoot: string): Promise<SeedResult> {
  const result: SeedResult = { seeded: 0, skipped: 0, warnings: [] }

  for (const scopeInventory of inventory.scopes) {
    const scope = scopeInventory.scope
    for (const skill of scopeInventory.skills) {
      if (skill.disabled) {
        // 禁用技能的本体在禁用区，由启用流程自己发布；这里不重复处理
        result.skipped++
        continue
      }
      const sourceDir = join(scope.skillsDir, skill.dirName)
      if (!await lstat(sourceDir).then(info => info.isDirectory() || info.isSymbolicLink(), () => false)) {
        result.skipped++
        continue
      }
      if (await hasLibraryEntry(libraryRoot, skill.name)) {
        result.skipped++
        continue
      }
      try {
        const contentHash = await hashSkillDirectory(sourceDir).catch(() => undefined)
        await publishToLibrary(libraryRoot, skill.name, sourceDir, {
          source: skill.origin?.source,
          ref: skill.origin?.ref ?? undefined,
          contentHash,
        })
        result.seeded++
      }
      catch (error) {
        result.warnings.push(`底座补种失败（${skill.name}）：${(error as Error).message}`)
      }
    }
  }

  return result
}

/** 底座里现有的技能名（设置页 / 排查用）。 */
export async function listLibraryEntries(libraryRoot: string): Promise<string[]> {
  const entries = await readdir(libraryRoot, { withFileTypes: true }).catch(() => [])
  return entries
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('tmp-'))
    .map(entry => entry.name)
    .sort((a, b) => a.localeCompare(b))
}
