<script setup lang="ts">
// 发现：9 个榜单 + 精选。数据来自 linkly.ai（backend/discover 抓取 GitHub 仓库 CSV 并缓存）。
import type { CuratedFile, DiscoverBoard, DiscoverBoardKey, DiscoverRow, DiscoverView as DiscoverViewData } from '../../../shared/skill-manager'
import { computed, onMounted, ref } from 'vue'
import { toast } from 'vue-sonner'
import {
  addSkillManagerCurated,
  installSkillManagerSkills,
  listSkillManagerCurated,
  listSkillManagerDiscover,
  refreshSkillManagerDiscover,
  removeSkillManagerCurated,
} from '../../ipc'
import { useSkillManagerStore } from '../../stores/skillManager'

interface ColumnDef {
  label: string
  width: string
  align?: 'left' | 'right'
  /** 取行内字段；null 时表示该列是「操作」列 */
  field?: keyof DiscoverRow
}

/** 每个榜单的列定义（与 linkly 对齐）。field 为 undefined 的列渲染操作按钮。 */
const BOARD_DEFS: Array<{ key: DiscoverBoard['key'], label: string, note: string, columns: ColumnDef[] }> = [
  {
    key: 'overall',
    label: '综合 100',
    note: '按 Worth-Installing Score 排序（流行度 / 势能 / 口碑 / 维护 / 可信度）。',
    columns: [
      { label: '#', width: '40px', field: 'rank', align: 'right' },
      { label: '技能', width: '26%', field: 'name' },
      { label: '发布方 · 平台', width: '20%', field: 'publisher' },
      { label: '安装量', width: '12%', field: 'install', align: 'right' },
      { label: 'WIS', width: '10%', field: 'wis', align: 'right' },
      { label: '覆盖', width: '48px', field: 'coverage' },
      { label: '操作', width: '100px', align: 'right' },
    ],
  },
  {
    key: 'installs',
    label: '安装量',
    note: '跨平台原始流行度排名。',
    columns: [
      { label: '#', width: '40px', field: 'rank', align: 'right' },
      { label: '技能', width: '26%', field: 'name' },
      { label: '发布方 · 平台', width: '20%', field: 'publisher' },
      { label: 'skills.sh', width: '12%', field: 'install', align: 'right' },
      { label: 'ClawHub', width: '12%', field: 'install', align: 'right' },
      { label: 'SkillHub', width: '12%', field: 'install', align: 'right' },
      { label: '覆盖', width: '48px', field: 'coverage' },
      { label: '操作', width: '96px', align: 'right' },
    ],
  },
  {
    key: 'trending',
    label: '本周趋势',
    note: '本周上升量最大的技能。',
    columns: [
      { label: '#', width: '40px', field: 'rank', align: 'right' },
      { label: '技能', width: '30%', field: 'name' },
      { label: '发布方', width: '18%', field: 'publisher' },
      { label: '本周', width: '14%', field: 'week', align: 'right' },
      { label: '上周', width: '14%', field: 'prevWeek', align: 'right' },
      { label: '变化', width: '12%', field: 'change', align: 'right' },
      { label: '操作', width: '96px', align: 'right' },
    ],
  },
  {
    key: 'discussed',
    label: '社区热度',
    note: '7 天内在 X / Hacker News / Bluesky / GitHub 的提及量。',
    columns: [
      { label: '#', width: '40px', field: 'rank', align: 'right' },
      { label: '技能', width: '30%', field: 'name' },
      { label: '平台', width: '12%', field: 'platform' },
      { label: 'X', width: '8%', field: 'x', align: 'right' },
      { label: 'HN', width: '8%', field: 'hn', align: 'right' },
      { label: 'Bluesky', width: '9%', field: 'bluesky', align: 'right' },
      { label: 'GitHub', width: '9%', field: 'githubMentions', align: 'right' },
      { label: '互动', width: '9%', field: 'interaction', align: 'right' },
      { label: '操作', width: '96px', align: 'right' },
    ],
  },
  {
    key: 'active',
    label: '维护活跃',
    note: '仍在持续发版更新的技能（发布时间按 45 天半衰期计权）。',
    columns: [
      { label: '#', width: '40px', field: 'rank', align: 'right' },
      { label: '技能', width: '34%', field: 'name' },
      { label: '最近发版', width: '16%', field: 'lastRelease' },
      { label: '版本数', width: '14%', field: 'versions', align: 'right' },
      { label: '下载量', width: '16%', field: 'install', align: 'right' },
      { label: '操作', width: '96px', align: 'right' },
    ],
  },
  {
    key: 'official',
    label: '官方',
    note: '认证发布者的技能榜单。',
    columns: [
      { label: '#', width: '40px', field: 'rank', align: 'right' },
      { label: '技能', width: '30%', field: 'name' },
      { label: '发布方', width: '22%', field: 'publisher' },
      { label: '认证方', width: '12%', field: 'certified' },
      { label: '安装量', width: '14%', field: 'install', align: 'right' },
      { label: '操作', width: '96px', align: 'right' },
    ],
  },
  {
    key: 'rising',
    label: '新星',
    note: '30 天内出现的热门技能。',
    columns: [
      { label: '#', width: '40px', field: 'rank', align: 'right' },
      { label: '技能', width: '32%', field: 'name' },
      { label: '发布方 · 平台', width: '22%', field: 'publisher' },
      { label: '首次出现', width: '12%', field: 'firstSeen' },
      { label: '安装量', width: '14%', field: 'install', align: 'right' },
      { label: '操作', width: '96px', align: 'right' },
    ],
  },
  {
    key: 'repos',
    label: '热门仓库',
    note: '按 GitHub star 排序。',
    columns: [
      { label: '#', width: '40px', field: 'rank', align: 'right' },
      { label: '仓库', width: '26%', field: 'name' },
      { label: 'Star', width: '12%', field: 'stars', align: 'right' },
      { label: '今日', width: '10%', field: 'starToday', align: 'right' },
      { label: '最近推送', width: '14%', field: 'lastRelease' },
      { label: '在榜', width: '10%', field: 'skillsCount', align: 'right' },
      { label: '标签', width: '16%', field: 'tags' },
      { label: '操作', width: '72px', align: 'right' },
    ],
  },
  {
    key: 'vendors',
    label: '发布者',
    note: '按发布者的技能下载总量排名。',
    columns: [
      { label: '#', width: '40px', field: 'rank', align: 'right' },
      { label: '发布者', width: '26%', field: 'name' },
      { label: '平台', width: '14%', field: 'platform' },
      { label: '发布数', width: '12%', field: 'skillsCount', align: 'right' },
      { label: '已追踪', width: '12%', field: 'tracked', align: 'right' },
      { label: '安装总量', width: '16%', field: 'totalInstalls', align: 'right' },
      { label: '操作', width: '72px', align: 'right' },
    ],
  },
]

const store = useSkillManagerStore()

const activeBoard = ref<DiscoverBoardKey | 'curated'>('overall')
const installTargetId = ref(store.activeScope?.scope.id ?? '')
const installTargetScope = computed(() => store.scopes.find(item => item.scope.id === installTargetId.value) ?? store.activeScope)
const discover = ref<DiscoverViewData | null>(null)
const curated = ref<CuratedFile | null>(null)
const loading = ref(false)
const selected = ref<DiscoverRow | null>(null)
const busyKey = ref('')

const boardDef = computed(() => BOARD_DEFS.find(item => item.key === activeBoard.value)!)
const board = computed<DiscoverBoard | null>(() => {
  const key = activeBoard.value
  if (key === 'curated') return null
  return discover.value?.boards[key] ?? null
})
const curatedRows = computed(() => Object.values(curated.value?.entries ?? {}).sort((a, b) => a.addedAt.localeCompare(b.addedAt)))

onMounted(async () => {
  await load()
})

async function load(): Promise<void> {
  loading.value = true
  try {
    const [d, c] = await Promise.all([listSkillManagerDiscover(), listSkillManagerCurated()])
    discover.value = d
    curated.value = c
    const key = activeBoard.value
    if (key !== 'curated' && d.boards[key]?.rows[0]) selected.value = d.boards[key].rows[0]
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
  finally {
    loading.value = false
  }
}

async function refresh(): Promise<void> {
  loading.value = true
  try {
    discover.value = await refreshSkillManagerDiscover()
    toast.success('榜单已刷新')
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
  finally {
    loading.value = false
  }
}

function switchBoard(key: DiscoverBoardKey | 'curated'): void {
  activeBoard.value = key
  const first = key === 'curated' ? undefined : discover.value?.boards[key]?.rows[0]
  selected.value = first ?? null
}

/** 是否「安装」列（有 origin 且不是仓库/发布者） */
function installable(row: DiscoverRow): boolean {
  return Boolean(row.origin?.source)
}

function targetScope(): { projectPath?: string } {
  const scope = installTargetScope.value?.scope
  return scope?.kind === 'project' && scope.projectPath ? { projectPath: scope.projectPath } : {}
}

async function installRow(row: DiscoverRow): Promise<void> {
  if (!row.origin?.source || !row.name) return
  busyKey.value = `install:${row.rank}:${row.name}`
  try {
    const result = await installSkillManagerSkills({
      input: row.origin.source,
      ref: row.origin.ref ?? undefined,
      names: [row.name],
      ...targetScope(),
    })
    if (result.status === 'conflict') toast.error(result.conflicts.map(c => c.message).join('；'))
    else toast.success(`已安装到${installTargetScope.value?.scope.kind === 'project' ? '项目' : installTargetScope.value?.scope.kind === 'folder' ? '文件夹' : '全局'}`)
    if (result.warnings.length > 0) toast.warning(result.warnings.join('；'))
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
  finally {
    busyKey.value = ''
  }
}

async function removeCurated(key: string): Promise<void> {
  busyKey.value = `curated:${key}`
  try {
    curated.value = await removeSkillManagerCurated(key)
    toast.success('已移出精选')
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
  finally {
    busyKey.value = ''
  }
}

async function addCuratedFromSelected(): Promise<void> {
  const row = selected.value
  if (!row?.origin?.source) return
  busyKey.value = `curated-add:${row.name}`
  try {
    curated.value = await addSkillManagerCurated({ name: row.name, origin: row.origin })
    toast.success(`已加入精选：${row.name}`)
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
  finally {
    busyKey.value = ''
  }
}

/** 数字 → 短格式（万 / 亿） */
function fmt(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—'
  if (value >= 100_000_000) return `${(value / 100_000_000).toFixed(1)}亿`
  if (value >= 10_000) return `${(value / 10_000).toFixed(value >= 1_000_000 ? 0 : 1)}万`
  return String(value)
}

function cellValue(row: DiscoverRow, field: keyof DiscoverRow): string {
  const value = row[field]
  if (value == null || value === '') return '—'
  if (field === 'install' || field === 'week' || field === 'prevWeek' || field === 'x' || field === 'hn'
    || field === 'bluesky' || field === 'githubMentions' || field === 'interaction' || field === 'stars'
    || field === 'starToday' || field === 'versions' || field === 'skillsCount' || field === 'tracked'
    || field === 'totalInstalls') {
    return fmt(value as number)
  }
  if (field === 'tags' && Array.isArray(value)) return (value as string[]).join(' · ')
  return String(value)
}

function rowSub(row: DiscoverRow): string {
  return row.sub ?? row.platform ?? ''
}
</script>

<template>
  <div class="discover-view">
    <div class="view-toolbar">
      <div class="rank-tabs" role="tablist" aria-label="榜单">
        <button
          v-for="def in BOARD_DEFS"
          :key="def.key"
          type="button"
          class="rank-tab"
          :class="{ 'is-on': activeBoard === def.key }"
          @click="switchBoard(def.key)"
        >
          {{ def.label }}
        </button>
        <button type="button" class="rank-tab" :class="{ 'is-on': activeBoard === 'curated' }" @click="activeBoard = 'curated'">
          精选
        </button>
      </div>
      <span v-if="activeBoard !== 'curated'" class="toolbar-meta">数据取自 linkly.ai</span>
      <div v-if="store.scopes.length > 0" class="install-target-wrap">
        <UiSelect
          :model-value="installTargetScope?.scope.id ?? ''"
          :options="store.scopes.map(scope => ({ value: scope.scope.id, label: `安装到 ${scope.scope.label}` }))"
          size="small"
          @update:model-value="installTargetId = $event"
        />
      </div>
      <button
        v-if="activeBoard !== 'curated'"
        class="icon-btn"
        type="button"
        aria-label="刷新"
        title="刷新"
        :disabled="loading"
        @click="refresh"
      >
        <UiIcon name="refresh" :size="14" />
      </button>
      <UiButton v-if="activeBoard === 'curated'" size="small" @click="addCuratedFromSelected">
        添加精选…
      </UiButton>
    </div>

    <div class="discover-body">
      <div class="discover-scroll">
        <!-- 精选（本地清单） -->
        <template v-if="activeBoard === 'curated'">
          <p class="list-note">
            精选清单保存在本地，可自行增删；与榜单无关。
          </p>
          <UiEmpty
            v-if="curatedRows.length === 0"
            center
            icon="star"
            title="还没有精选"
            text="在榜单里选中一个技能后点「添加精选…」加入本地推荐。"
          />
          <table v-else class="rank-table">
            <colgroup>
              <col style="width: 40%"><col style="width: 40%"><col style="width: 100px">
            </colgroup>
            <thead>
              <tr>
                <th>技能</th><th>说明</th><th style="text-align:right">
                  操作
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="entry in curatedRows" :key="entry.key">
                <td>
                  <div class="name-cell">
                    <span class="nm">{{ entry.name }}</span><span class="sub">{{ entry.origin.source }}</span>
                  </div>
                </td>
                <td class="cell-muted">
                  {{ entry.note || '—' }}
                </td>
                <td>
                  <div class="row-actions">
                    <UiButton size="small" type="primary" @click="installRow({ rank: 0, name: entry.name, origin: entry.origin } as DiscoverRow)">
                      安装
                    </UiButton><UiIconButton icon="close" label="移出精选" :size="26" @click="removeCurated(entry.key)" />
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </template>

        <!-- 9 个榜单 -->
        <template v-else>
          <p class="list-note">
            {{ boardDef.note }} 数据取自 linkly.ai，接入后替换为真实榜单。
          </p>
          <div v-if="loading && !board" class="loading-hint">
            正在加载榜单…
          </div>
          <UiEmpty
            v-else-if="!board || board.rows.length === 0"
            center
            icon="layers"
            :title="board?.error ? '榜单暂不可用' : '暂无数据'"
            :text="board?.error ?? '稍后刷新重试。'"
          />
          <table v-else class="rank-table">
            <colgroup>
              <col v-for="(col, i) in boardDef.columns" :key="i" :style="{ width: col.width }">
            </colgroup>
            <thead>
              <tr>
                <th v-for="(col, i) in boardDef.columns" :key="i" :style="{ textAlign: col.align ?? 'left' }">
                  {{ col.label }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="row in board.rows"
                :key="`${activeBoard}:${row.rank}:${row.name}`"
                :class="{ 'is-selected': selected?.rank === row.rank && selected?.name === row.name }"
                @click="selected = row"
              >
                <template v-for="(col, i) in boardDef.columns" :key="i">
                  <!-- 操作列 -->
                  <td v-if="!col.field" class="row-actions-cell">
                    <div class="row-actions">
                      <UiButton v-if="installable(row)" size="small" type="primary" :loading="busyKey === `install:${row.rank}:${row.name}`" @click.stop="installRow(row)">
                        安装
                      </UiButton>
                      <UiButton v-else size="small" @click.stop="selected = row">
                        查看
                      </UiButton>
                      <UiIconButton v-if="installable(row)" icon="star" label="加入精选" :size="26" :disabled="busyKey === `curated-add:${row.name}`" @click.stop="addCuratedFromSelected()" />
                    </div>
                  </td>
                  <!-- 技能/仓库/发布者主列 -->
                  <td v-else-if="col.field === 'name'" @click.stop="selected = row">
                    <div class="name-cell">
                      <span class="nm">{{ row.name }}</span>
                      <span v-if="rowSub(row)" class="sub">{{ rowSub(row) }}</span>
                    </div>
                  </td>
                  <!-- 变化列（±%/new 上色） -->
                  <td v-else-if="col.field === 'change'" class="cell-change">
                    <span :class="{ up: row.change?.startsWith('+') || row.change === 'new', down: row.change?.startsWith('-') }">{{ row.change || '—' }}</span>
                  </td>
                  <!-- 普通列 -->
                  <td v-else :class="{ 'num-cell': col.align === 'right' }">
                    {{ cellValue(row, col.field) }}
                  </td>
                </template>
              </tr>
            </tbody>
          </table>
        </template>
      </div>

      <!-- 详情面板（仅综合 100） -->
      <aside v-if="activeBoard === 'overall' && selected" class="discover-inspector">
        <div class="ins-head">
          <span class="ins-name">{{ selected.name }}</span>
          <UiChip v-if="selected.certified" tone="info" variant="soft">
            {{ selected.certified }}
          </UiChip>
        </div>
        <div class="ins-author">
          {{ selected.publisher || '—' }}
        </div>
        <p class="ins-desc">
          {{ selected.sub || '暂无描述' }}
        </p>
        <div class="ins-metrics">
          <div class="ins-kv">
            <span>累计下载</span><b>{{ fmt(selected.install) }}</b>
          </div>
          <div class="ins-kv">
            <span>WIS 综合分</span><b>{{ selected.wis ?? '—' }}</b>
          </div>
          <div class="ins-kv">
            <span>平台覆盖</span><b>{{ selected.coverage ?? '—' }}</b>
          </div>
        </div>
        <div class="ins-actions">
          <UiButton v-if="installable(selected)" size="small" type="primary" :loading="busyKey === `install:${selected.rank}:${selected.name}`" @click="installRow(selected)">
            安装
          </UiButton>
          <UiButton v-if="installable(selected)" size="small" @click="addCuratedFromSelected">
            加入精选
          </UiButton>
        </div>
      </aside>
    </div>
  </div>
</template>

<style scoped lang="scss">
.discover-view {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.view-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 48px;
  padding: 0 14px;
  flex: none;
  border-bottom: 1px solid var(--color-border-light);
}

.toolbar-meta {
  font-size: 12px;
  color: var(--color-text-tertiary);
  white-space: nowrap;
  flex: none;
}

.install-target-wrap {
  width: 148px;
  flex: none;
}

.icon-btn {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--color-text-secondary);
  flex: none;

  &:hover {
    background: var(--color-fill);
    color: var(--color-text-primary);
  }
}

.rank-tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: 1;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

.rank-tab {
  height: 26px;
  padding: 0 11px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 12px;
  white-space: nowrap;
  flex: none;

  &:hover {
    background: color-mix(in srgb, var(--color-primary) 7%, transparent);
  }

  &.is-on {
    background: color-mix(in srgb, var(--color-primary) 9%, transparent);
    color: var(--color-text-primary);
    font-weight: 500;
  }
}

.discover-body {
  display: flex;
  gap: 16px;
  flex: 1;
  min-height: 0;
}

.discover-scroll {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: 8px 16px 16px;
}

.list-note {
  margin: 0 0 10px;
  font-size: 11px;
  line-height: 1.6;
  color: var(--color-text-tertiary);
}

.loading-hint {
  padding: 40px 0;
  text-align: center;
  font-size: 12px;
  color: var(--color-text-tertiary);
}

.rank-table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: 12px;

  th {
    position: sticky;
    top: 0;
    z-index: 1;
    padding: 4px 12px;
    background: var(--color-fill);
    color: var(--color-text-secondary);
    font-size: 11px;
    font-weight: 500;
    text-align: left;
    line-height: 20px;

    &:first-child {
      border-top-left-radius: var(--radius-md);
      border-bottom-left-radius: var(--radius-md);
    }

    &:last-child {
      border-top-right-radius: var(--radius-md);
      border-bottom-right-radius: var(--radius-md);
    }
  }

  td {
    height: 42px;
    padding: 4px 12px;
    background: var(--color-table);
    color: var(--color-text-primary);
    line-height: 20px;
    border-top: 1px solid var(--color-border-light);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  tbody tr:first-child td {
    border-top: 0;
  }

  tbody tr:hover td {
    background: var(--color-fill);
    cursor: pointer;
  }

  tbody tr.is-selected td {
    background: color-mix(in srgb, var(--color-primary) 7.5%, var(--color-table));
  }
}

.name-cell {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;

  .nm {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
    font-weight: 500;
    color: var(--color-text-primary);
  }

  .sub {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 11px;
    color: var(--color-text-tertiary);
  }
}

.num-cell {
  text-align: right;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  color: var(--color-text-secondary);
}

.cell-muted {
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.cell-change {
  text-align: right;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;

  .up {
    color: var(--color-success);
  }

  .down {
    color: var(--color-error);
  }
}

.row-actions-cell {
  text-align: right;
}

.row-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
}

.discover-inspector {
  position: sticky;
  top: 0;
  align-self: flex-start;
  flex: 0 0 320px;
  width: 320px;
  padding: 14px;
  border: 1px solid var(--color-border-light);
  border-radius: var(--radius-md);
  background: color-mix(in oklab, var(--color-fill) 70%, var(--color-raised));
  overflow-y: auto;
}

.ins-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ins-name {
  font-size: 16px;
  font-weight: 500;
}

.ins-author {
  margin-top: 4px;
  font-size: 12px;
  color: var(--color-text-secondary);
}

.ins-desc {
  margin: 10px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--color-text-secondary);
}

.ins-metrics {
  display: flex;
  flex-direction: column;
  margin-top: 12px;
  border: 1px solid var(--color-border-light);
  border-radius: var(--radius-sm);
  overflow: hidden;
}

.ins-kv {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 10px;
  font-size: 12px;
  background: var(--color-raised);

  & + & {
    border-top: 1px solid var(--color-border-light);
  }

  span {
    color: var(--color-text-secondary);
  }

  b {
    font-weight: 500;
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
    color: var(--color-text-primary);
  }
}

.ins-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 14px;
}
</style>
