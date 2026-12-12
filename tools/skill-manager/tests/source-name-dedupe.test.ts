/* eslint-disable test/no-import-node-test -- 使用 Node 内置 test runner，避免新增 Vitest 依赖 */
// A + C 的回归：
// A) 技能名一律取**目录名**（frontmatter.name 只作展示），让「同一条路径」在任何解析路径下同名；
// C) 目录级去重：同一 skillPath 只保留一个条目，并给出可读 warning。
//
// 现场起因：`skills/taste-skill/SKILL.md` 同时以 taste-skill（目录名）与
// design-taste-frontend（frontmatter 名）出现，导致 UI 双行、计数错、更新时报 staging-missing。
import type { SourceCatalog } from '../shared/skill-manager.ts'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { dedupeBySkillPath } from '../backend/infra/sources/catalog.ts'
import { resolveLocalCatalog } from '../backend/infra/sources/local.ts'

test('A：本地目录名与 frontmatter.name 不一致时，name 取目录名', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sm-name-dir-'))
  try {
    const dir = join(root, 'skills', 'taste-skill')
    await mkdir(dir, { recursive: true })
    await writeFile(
      join(dir, 'SKILL.md'),
      '---\nname: design-taste-frontend\ndescription: x\n---\n\n# body\n',
      'utf8',
    )

    const catalog = await resolveLocalCatalog({
      sourceType: 'local',
      source: root,
      localPath: root,
      displayName: 'repo',
    } as never)
    assert.equal(catalog.entries.length, 1)
    assert.equal(catalog.entries[0].name, 'taste-skill', 'name 必须是目录名')
    assert.equal(catalog.entries[0].frontmatterName, 'design-taste-frontend', 'frontmatter 名只作展示')
    assert.equal(catalog.entries[0].skillPath, 'skills/taste-skill/SKILL.md')
  }
  finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('C：同一 skillPath 的重复条目被合并，并留下 warning', () => {
  const catalog: SourceCatalog = {
    sourceType: 'github',
    source: 'Leonxlnx/taste-skill',
    ref: null,
    resolvedRef: 'main',
    displayName: 'Leonxlnx/taste-skill',
    host: 'github.com',
    rootSkill: false,
    total: 2,
    entries: [
      { name: 'taste-skill', skillPath: 'skills/taste-skill/SKILL.md', folderSha: 'a' },
      { name: 'design-taste-frontend', skillPath: 'skills/taste-skill/SKILL.md', folderSha: 'a' },
      { name: 'other', skillPath: 'skills/other/SKILL.md', folderSha: 'b' },
    ],
    fetchedAt: new Date().toISOString(),
    warnings: [],
  }

  dedupeBySkillPath(catalog)

  assert.equal(catalog.entries.length, 2, '重复路径只保留一条')
  assert.equal(catalog.total, 2, 'total 必须跟着修正')
  assert.deepEqual(catalog.entries.map(entry => entry.name), ['taste-skill', 'other'], '保留先出现的那条')
  assert.equal(catalog.warnings.length, 1)
  assert.match(catalog.warnings[0], /已合并 1 个指向同一目录的重复条目/)
  assert.match(catalog.warnings[0], /design-taste-frontend/)
})

test('C：没有重复时不动 entries、不加 warning', () => {
  const catalog: SourceCatalog = {
    sourceType: 'github',
    source: 'o/r',
    ref: null,
    resolvedRef: 'main',
    displayName: 'o/r',
    host: 'github.com',
    rootSkill: false,
    total: 2,
    entries: [
      { name: 'a', skillPath: 'a/SKILL.md' },
      { name: 'b', skillPath: 'b/SKILL.md' },
    ],
    fetchedAt: new Date().toISOString(),
    warnings: [],
  }
  dedupeBySkillPath(catalog)
  assert.equal(catalog.entries.length, 2)
  assert.equal(catalog.warnings.length, 0)
})
