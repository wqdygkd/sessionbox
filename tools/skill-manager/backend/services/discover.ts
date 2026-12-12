// 发现榜单：从 linkly.ai 的 GitHub 数据仓库（LinklyAI/best-skills）拉取每日 rankings CSV，
// 解析成 DiscoverRow 并缓存到 cache 层。网络失败时退回上次缓存，绝不因外部源不可用而报错整页。
//
// 数据源：https://raw.githubusercontent.com/LinklyAI/best-skills/main/data/latest/rankings/<file>.csv
// 许可：CC BY 4.0（见 https://github.com/LinklyAI/best-skills）
import type {
  DiscoverBoard,
  DiscoverBoardKey,
  DiscoverRow,
  DiscoverView,
  SkillOrigin,
} from '../../shared/skill-manager.ts'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { resolveLayerPath } from '../../../../backend/utils/data-layers.ts'
import { logger } from '../../../../backend/utils/logger.ts'

const SOURCE_BASE = 'https://raw.githubusercontent.com/LinklyAI/best-skills/main/data/latest/rankings'

/** 榜单 → CSV 文件名（与 linkly 页面 9 个榜单一一对应） */
const BOARD_FILES: Record<DiscoverBoardKey, string> = {
  overall: 'best-100.csv',
  installs: 'top-installs.csv',
  trending: 'trending-7d.csv',
  discussed: 'social-buzz.csv',
  active: 'most-active.csv',
  official: 'official-100.csv',
  rising: 'rising-stars.csv',
  repos: 'top-repos.csv',
  vendors: 'official-vendors.csv',
}

const BOARD_LABELS: Record<DiscoverBoardKey, string> = {
  overall: '综合 100',
  installs: '安装量',
  trending: '本周趋势',
  discussed: '社区热度',
  active: '维护活跃',
  official: '官方',
  rising: '新星',
  repos: '热门仓库',
  vendors: '发布者',
}

const BOARD_NOTES: Record<DiscoverBoardKey, string> = {
  overall: '按 Worth-Installing Score 排序（流行度 / 势能 / 口碑 / 维护 / 可信度）。',
  installs: '跨平台原始流行度排名。',
  trending: '本周上升量最大的技能。',
  discussed: '7 天内在 X / Hacker News / Bluesky / GitHub 的提及量。',
  active: '仍在持续发版更新的技能（发布时间按 45 天半衰期计权）。',
  official: '认证发布者的技能榜单。',
  rising: '30 天内出现的热门技能。',
  repos: '按 GitHub star 排序。',
  vendors: '按发布者的技能下载总量排名。',
}

function cacheRoot(): string {
  return resolveLayerPath('cache', 'skill-manager', 'discover')
}

function cachePath(): string {
  return path.join(cacheRoot(), 'latest.json')
}

/** 极简 CSV 解析：处理带引号字段（引号内可含逗号、换行、转义引号）。 */
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cell += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(cell)
      cell = ''
    } else if (ch === '\n') {
      row.push(cell)
      cell = ''
      rows.push(row)
      row = []
    } else if (ch !== '\r') {
      cell += ch
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

function toRecord(header: string[], cells: string[]): Record<string, string> {
  const record: Record<string, string> = {}
  for (let i = 0; i < header.length; i++) {
    record[header[i].trim()] = (cells[i] ?? '').trim()
  }
  return record
}

/** 按多个候选表头名取值；命中空串视为缺失 */
function pick(record: Record<string, string>, names: string[]): string | undefined {
  for (const name of names) {
    const value = record[name]
    if (value !== undefined && value !== '') return value
  }
  return undefined
}

function pickNum(record: Record<string, string>, names: string[]): number | null {
  const value = pick(record, names)
  if (value === undefined || value === '—' || value === '-') return null
  const n = Number(value.replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

function pickTags(record: Record<string, string>): string[] | undefined {
  const value = pick(record, ['tags', 'flags'])
  if (!value) return undefined
  return value.split(/[|\s]+/).filter(Boolean).slice(0, 4)
}

/** 变化列：linkly 用 +N / -N / 0 / new 表示相对 7 天前名次变化 */
function normalizeChange(value: string | undefined): string | undefined {
  if (!value) return undefined
  if (value === 'new') return 'new'
  if (value === '0' || value === '') return '0'
  const n = Number(value.replace(/\+/g, ''))
  if (!Number.isFinite(n)) return undefined
  if (n > 0) return `+${n}`
  if (n < 0) return `${n}`
  return '0'
}

/** 从 repo_url / url 构造可安装的 origin（只认 github 直链；clawhub/skillhub 暂不可装） */
function resolveOrigin(record: Record<string, string>): SkillOrigin | undefined {
  const repoUrl = pick(record, ['repo_url']) ?? pick(record, ['url'])
  if (!repoUrl) return undefined
  const match = /github\.com\/([\w.-]+\/[\w.-]+)/i.exec(repoUrl)
  if (!match) return undefined
  return {
    sourceType: 'github',
    source: match[1].replace(/\.git$/i, ''),
    sourceUrl: `https://github.com/${match[1].replace(/\.git$/i, '')}`,
    ref: null,
  }
}

function mapRow(record: Record<string, string>, rank: number): DiscoverRow {
  const name = pick(record, ['skill', 'repo', 'vendor', 'name']) ?? '—'
  const vendor = pick(record, ['vendor', 'publisher', 'author'])
  const platform = pick(record, ['platform', 'registry'])
  const install = pickNum(record, ['install', 'installs', 'downloads', 'total_installs'])
  const sub = [vendor, platform].filter(Boolean).join(' · ') || undefined

  return {
    rank,
    name,
    sub,
    publisher: vendor,
    platform,
    certified: pick(record, ['certified', 'registry']),
    install,
    wis: pickNum(record, ['wis']),
    coverage: pick(record, ['coverage']),
    week: pickNum(record, ['week', 'this_week']),
    prevWeek: pickNum(record, ['last_week', 'prev_week']),
    change: normalizeChange(pick(record, ['rank_change_7d', 'change', 'delta'])),
    x: pickNum(record, ['x', 'x_mentions']),
    hn: pickNum(record, ['hn', 'hacker_news']),
    bluesky: pickNum(record, ['bluesky']),
    githubMentions: pickNum(record, ['github', 'github_mentions']),
    interaction: pickNum(record, ['interaction', 'interactions']),
    lastRelease: pick(record, ['last_release', 'last_push', 'recent_push']),
    versions: pickNum(record, ['versions', 'version_count']),
    firstSeen: pick(record, ['first_seen', 'first_seen_days']),
    stars: pickNum(record, ['star', 'stars']),
    starToday: pickNum(record, ['today', 'star_today', 'star_change']),
    skillsCount: pickNum(record, ['skills_count', 'in_rank', 'published', 'group_size']),
    tags: pickTags(record),
    tracked: pickNum(record, ['tracked']),
    totalInstalls: pickNum(record, ['total_installs', 'installs']),
    origin: resolveOrigin(record),
  }
}

function parseBoard(csvText: string): DiscoverRow[] {
  const rows = parseCsv(csvText)
  if (rows.length < 2) return []
  const header = rows[0]
  const result: DiscoverRow[] = []
  for (let i = 1; i < rows.length; i++) {
    const record = toRecord(header, rows[i])
    const rank = pickNum(record, ['rank', '#']) ?? i
    const row = mapRow(record, rank)
    if (row.name !== '—') result.push(row)
    if (result.length >= 100) break
  }
  return result
}

async function fetchCsv(key: DiscoverBoardKey): Promise<string> {
  const url = `${SOURCE_BASE}/${BOARD_FILES[key]}`
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return await response.text()
}

interface CachedDiscover {
  fetchedAt: string
  source: string
  boards: Record<DiscoverBoardKey, DiscoverBoard>
}

function readCache(): CachedDiscover | null {
  try {
    const file = cachePath()
    if (!existsSync(file)) return null
    return JSON.parse(readFileSync(file, 'utf8')) as CachedDiscover
  } catch {
    return null
  }
}

function writeCache(data: CachedDiscover): void {
  try {
    mkdirSync(cacheRoot(), { recursive: true })
    writeFileSync(cachePath(), JSON.stringify(data), 'utf8')
  } catch (error) {
    logger.warn('Failed to cache skill-manager discover data', { error: (error as Error).message })
  }
}

function emptyBoard(key: DiscoverBoardKey, error?: string): DiscoverBoard {
  return { key, label: BOARD_LABELS[key], note: BOARD_NOTES[key], rows: [], fetchedAt: '', source: SOURCE_BASE, error }
}

function buildBoards(fetchedAt: string, partial: Partial<Record<DiscoverBoardKey, DiscoverBoard>>): Record<DiscoverBoardKey, DiscoverBoard> {
  const boards = {} as Record<DiscoverBoardKey, DiscoverBoard>
  for (const key of Object.keys(BOARD_FILES) as DiscoverBoardKey[]) {
    boards[key] = partial[key] ?? emptyBoard(key)
  }
  void fetchedAt
  return boards
}

/** 拉取全部 9 个榜单；单榜失败不影响其它榜（保留该榜为空 + error）。 */
async function fetchAll(): Promise<CachedDiscover> {
  const fetchedAt = new Date().toISOString()
  const partial: Partial<Record<DiscoverBoardKey, DiscoverBoard>> = {}
  await Promise.all(
    (Object.keys(BOARD_FILES) as DiscoverBoardKey[]).map(async (key) => {
      try {
        const csv = await fetchCsv(key)
        partial[key] = {
          key,
          label: BOARD_LABELS[key],
          note: BOARD_NOTES[key],
          rows: parseBoard(csv),
          fetchedAt,
          source: SOURCE_BASE,
        }
      } catch (error) {
        partial[key] = emptyBoard(key, (error as Error).message)
      }
    }),
  )
  return { fetchedAt, source: SOURCE_BASE, boards: buildBoards(fetchedAt, partial) }
}

export async function listDiscover(forceRefresh = false): Promise<DiscoverView> {
  const cached = readCache()
  if (!forceRefresh && cached) {
    return { fetchedAt: cached.fetchedAt, source: cached.source, boards: cached.boards }
  }
  try {
    const fresh = await fetchAll()
    writeCache(fresh)
    return { fetchedAt: fresh.fetchedAt, source: fresh.source, boards: fresh.boards }
  } catch {
    // 全量失败：退回缓存；无缓存则返回空（前端口径：显示空态 + error）
    if (cached) {
      return { fetchedAt: cached.fetchedAt, source: cached.source, boards: cached.boards }
    }
    const boards = buildBoards('', {})
    return { fetchedAt: '', source: SOURCE_BASE, boards }
  }
}
