/* eslint-disable test/no-import-node-test -- 使用 Node 内置 test runner，避免新增 Vitest 依赖 */
// 筛选 / 搜索 / 计数是「用户看到的数字」的唯一来源，所以按纯函数单测，不依赖 IPC。
import type { InstalledSkill, RepoGroupView, ScanSummary, SkillState } from '../shared/skill-manager.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  countByFilter,
  describeOrigin,
  filterGroups,
  formatBytes,
  groupIssueCount,
  matchesQuery,
  matchesStateFilter,
  sourceWebUrl,
  summaryIssueCount,
  visibleSkills,
} from '../shared/view-model.ts'

function skill(name: string, state: SkillState, extra: Partial<InstalledSkill> = {}): InstalledSkill {
  return {
    key: `global:${name}`,
    name,
    dirName: name,
    scopeId: 'global',
    origin: { sourceType: 'github', source: 'o/r', ref: null, skillPath: `skills/${name}/SKILL.md` },
    state,
    stateReasons: [],
    installMode: 'copy',
    localModified: false,
    disabled: state === 'disabled',
    tracked: true,
    forked: false,
    ...extra,
  }
}

function group(key: string, skills: InstalledSkill[]): RepoGroupView {
  return {
    key,
    scopeId: 'global',
    origin: { sourceType: 'github', source: 'o/r', ref: null },
    displayName: 'o/r',
    host: 'github.com',
    orphan: false,
    skills,
    counts: {
      remoteTotal: skills.length,
      selected: skills.length,
      installed: skills.length,
      ok: 0,
      update: 0,
      modified: 0,
      removed: 0,
      missing: 0,
      orphan: 0,
      linked: 0,
      invalid: 0,
      disabled: 0,
    },
  }
}

function summary(patch: Partial<ScanSummary> = {}): ScanSummary {
  return {
    total: 0,
    onDisk: 0,
    tracked: 0,
    untracked: 0,
    ok: 0,
    update: 0,
    modified: 0,
    missing: 0,
    orphan: 0,
    linked: 0,
    invalid: 0,
    disabled: 0,
    issueCount: 0,
    ...patch,
  }
}

test('筛选档位：每档只命中它该命中的状态', () => {
  assert.equal(matchesStateFilter('ok', 'all'), true)
  assert.equal(matchesStateFilter('update-available', 'update'), true)
  assert.equal(matchesStateFilter('modified', 'update'), true)
  assert.equal(matchesStateFilter('moved', 'update'), true)

  assert.equal(matchesStateFilter('removed-upstream', 'removed'), true)
  assert.equal(matchesStateFilter('removed-external', 'removed'), true)

  assert.equal(matchesStateFilter('orphan', 'orphan'), true)
  assert.equal(matchesStateFilter('linked', 'orphan'), true)

  // 异常档承接 invalid / legacy / shadowed / unknown：此前它们在 UI 里没有归属
  assert.equal(matchesStateFilter('invalid', 'abnormal'), true)
  assert.equal(matchesStateFilter('legacy', 'abnormal'), true)
  assert.equal(matchesStateFilter('unknown', 'abnormal'), true)

  assert.equal(matchesStateFilter('disabled', 'disabled'), true)
  assert.equal(matchesStateFilter('disabled-drift', 'disabled'), true)

  // 跨档不串味
  assert.equal(matchesStateFilter('ok', 'update'), false)
  assert.equal(matchesStateFilter('orphan', 'abnormal'), false)
  assert.equal(matchesStateFilter('disabled', 'all'), true)
})

test('搜索：名称 / 描述 / 分类 / 路径 / 仓库都能命中，空查询恒真', () => {
  const s = skill('grilling', 'ok', {
    description: '反复追问压测方案',
    category: '开发规范',
    skillPath: 'skills/productivity/grilling/SKILL.md',
  })
  assert.equal(matchesQuery(s, ''), true)
  assert.equal(matchesQuery(s, '   '), true)
  assert.equal(matchesQuery(s, 'GRILL'), true, '大小写不敏感')
  assert.equal(matchesQuery(s, '压测'), true)
  assert.equal(matchesQuery(s, '开发规范'), true)
  assert.equal(matchesQuery(s, 'productivity'), true)
  assert.equal(matchesQuery(s, 'o/r'), true)
  assert.equal(matchesQuery(s, 'nonexistent'), false)
})

test('搜索按「仓库显示名」也能命中——旧实现的占位文案承诺过但没做到', () => {
  const s = skill('x', 'ok')
  assert.equal(matchesQuery(s, 'github.com'), false, 'host 不在字段里，但来源在')
  assert.equal(matchesQuery(s, 'o/r'), true)
})

test('可见技能：状态与关键词是「与」的关系', () => {
  const skills = [
    skill('a', 'update-available'),
    skill('b', 'ok'),
    skill('c', 'update-available', { description: 'special' }),
  ]
  assert.equal(visibleSkills(skills, 'update', '').length, 2)
  assert.deepEqual(visibleSkills(skills, 'update', 'special').map(s => s.name), ['c'])
  assert.equal(visibleSkills(skills, 'removed', '').length, 0)
})

test('过滤组：没有可见技能的组整组消失', () => {
  const groups = [
    group('g1', [skill('a', 'ok'), skill('b', 'update-available')]),
    group('g2', [skill('c', 'ok')]),
  ]
  assert.equal(filterGroups(groups, 'all', '').length, 2)
  const onlyUpdate = filterGroups(groups, 'update', '')
  assert.equal(onlyUpdate.length, 1)
  assert.equal(onlyUpdate[0].key, 'g1')
  assert.deepEqual(onlyUpdate[0].skills.map(s => s.name), ['b'])
})

test('计数：一键一档，且 all 等于总数', () => {
  const skills = [
    skill('a', 'ok'),
    skill('b', 'update-available'),
    skill('c', 'removed-upstream'),
    skill('d', 'orphan'),
    skill('e', 'invalid'),
    skill('f', 'disabled'),
  ]
  const counts = countByFilter(skills)
  assert.equal(counts.all, 6)
  assert.equal(counts.update, 1)
  assert.equal(counts.removed, 1)
  assert.equal(counts.orphan, 1)
  assert.equal(counts.abnormal, 1)
  assert.equal(counts.disabled, 1)
})

test('问题计数：未托管不算故障（它是常态，红色告警会淹没真问题）', () => {
  assert.equal(summaryIssueCount(summary({ update: 2, missing: 3, invalid: 1, modified: 1 })), 7)
  assert.equal(summaryIssueCount(summary({ orphan: 40, linked: 12 })), 0)
  assert.equal(summaryIssueCount(summary({ disabled: 9 })), 0, '已禁用是用户主动选择，不算待处理')
})

test('组问题计数与总口径一致', () => {
  const g = group('g', [])
  g.counts.update = 1
  g.counts.removed = 2
  g.counts.missing = 1
  assert.equal(groupIssueCount(g), 4)
})

test('来源描述：GitHub 省略协议、本地取目录名、缺失给兜底文案', () => {
  assert.equal(describeOrigin({ sourceType: 'github', source: 'mattpocock/skills' }), 'mattpocock/skills')
  assert.equal(describeOrigin({ sourceType: 'local', source: 'E:\\work\\skills-pack' }), '本地 · skills-pack')
  assert.equal(describeOrigin({ sourceType: 'git', source: 'https://tfs.example/_git/x' }), 'https://tfs.example/_git/x')
  assert.equal(describeOrigin(undefined), '来源未知')
})

test('来源地址：github 有 ref 时深链到技能目录，无 ref 停在仓库根', () => {
  // 有 ref + 子目录 → /tree/<ref>/<dir>
  assert.equal(
    sourceWebUrl({ sourceType: 'github', source: 'o/r', ref: 'main', skillPath: 'skills/foo/SKILL.md' }),
    'https://github.com/o/r/tree/main/skills/foo',
  )
  // 有 ref 但技能在仓库根 → 停在仓库根（没有子目录可深链）
  assert.equal(
    sourceWebUrl({ sourceType: 'github', source: 'o/r', ref: 'main', skillPath: 'SKILL.md' }),
    'https://github.com/o/r',
  )
  // 无 ref → 不猜默认分支
  assert.equal(
    sourceWebUrl({ sourceType: 'github', source: 'o/r', ref: null, skillPath: 'skills/foo/SKILL.md' }),
    'https://github.com/o/r',
  )
  // 容忍 URL 形式与 .git 后缀
  assert.equal(
    sourceWebUrl({ sourceType: 'github', source: 'https://github.com/o/r.git', ref: null }),
    'https://github.com/o/r',
  )
})

test('来源地址：本地 / SSH / 未知名返回 null（界面隐藏按钮）', () => {
  assert.equal(sourceWebUrl({ sourceType: 'local', source: 'E:\\work\\skills-pack' }), null)
  assert.equal(sourceWebUrl({ sourceType: 'node_modules', source: 'some-pkg' }), null)
  assert.equal(sourceWebUrl({ sourceType: 'unknown', source: 'x' }), null)
  assert.equal(sourceWebUrl(undefined), null)
  // SSH 形态不擅自改写
  assert.equal(sourceWebUrl({ sourceType: 'git', source: 'git@host:o/r.git' }), null)
  // http(s) 的 git 来源直接可用
  assert.equal(
    sourceWebUrl({ sourceType: 'git', source: 'https://tfs.example/_git/x' }),
    'https://tfs.example/_git/x',
  )
})

test('字节格式化：超过 1 GB 不再显示成 2048.0 MB', () => {
  assert.equal(formatBytes(0), '0 B')
  assert.equal(formatBytes(512), '512 B')
  assert.equal(formatBytes(2048), '2.0 KB')
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB')
  assert.equal(formatBytes(2 * 1024 * 1024 * 1024), '2.0 GB')
})
