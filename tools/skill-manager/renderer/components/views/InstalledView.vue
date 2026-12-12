<script setup lang="ts">
import type { IconName } from '@renderer/shared/components/ui/icons'
// 技能库：按仓库分组的主列表。
//
// 与旧实现的关键差别：
// 1. 作用域不再占用左侧一栏，改用工具条里的下拉（全局 / 项目 / 自定义文件夹）；
// 2. 表格只保留「技能 / 状态 / 操作」三列，来源路径并入技能副行；
// 3. 行内操作收进星标 + ⋯ 菜单（预览 / 禁用·启用 / 接管 / 删除）；
// 4. 工具条右侧 ⋯ 菜单收纳预设 / 已移除 / 项目 / 回收站 / 设置。
import type { InstalledSkill, RepoGroupView } from '../../../shared/skill-manager'
import { confirm } from '@renderer/shared/feedback'
import { storeToRefs } from 'pinia'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { STATE_FILTERS } from '../../../shared/view-model'
import { useSkillManagerStore } from '../../stores/skillManager'
import AddFolderDialog from '../dialogs/AddFolderDialog.vue'
import AdoptDialog from '../dialogs/AdoptDialog.vue'
import InstallDialog from '../dialogs/InstallDialog.vue'
import ManageSkillsDialog from '../dialogs/ManageSkillsDialog.vue'
import SkillPreviewDialog from '../dialogs/SkillPreviewDialog.vue'
import TrashDialog from '../dialogs/TrashDialog.vue'
import FavoriteStar from '../parts/FavoriteStar.vue'
import ProgressStrip from '../parts/ProgressStrip.vue'
import StateChip from '../parts/StateChip.vue'

const store = useSkillManagerStore()
const router = useRouter()
const { activeScope, trackedGroups, orphanGroups, counts, issueCount, totalSkills, loading, error, stale, search, stateFilter } = storeToRefs(store)

const installOpen = ref(false)
const installPrefill = ref<{ input: string, ref?: string, names: string[] } | null>(null)
const adoptTarget = ref<InstalledSkill | null>(null)
const previewTarget = ref<InstalledSkill | null>(null)
const trashOpen = ref(false)
const folderOpen = ref(false)
const busyKey = ref('')

const manageOpen = ref(false)
const manageTarget = ref<{ scopeId: string, groupKey: string, groupName: string, names: string[] } | null>(null)

const hasRows = computed(() => trackedGroups.value.length > 0 || orphanGroups.value.length > 0)

const dialogOpen = computed(() =>
  installOpen.value
  || manageOpen.value
  || trashOpen.value
  || adoptTarget.value !== null
  || previewTarget.value !== null,
)

/** 工具栏 ⋯ 菜单：预设 / 已移除 / 项目 / 回收站 / 设置 / 添加文件夹 */
const toolMenuItems = [
  { command: 'presets', label: '预设', icon: 'layers' },
  { command: 'removed', label: '已移除', icon: 'history' },
  { command: 'projects', label: '项目', icon: 'home' },
  { command: 'trash', label: '回收站', icon: 'trash' },
  { command: 'settings', label: '设置', icon: 'gear' },
  { command: 'addFolder', label: '管理文件夹…', icon: 'plus' },
] as const

onMounted(async () => {
  store.startProgressListener()
  await store.ensureLoaded()
  await Promise.all([store.loadFavorites(), store.loadSettings()])
  void store.runAutoCheck()
})

onUnmounted(() => store.dispose())

function openInstall(): void {
  installPrefill.value = null
  installOpen.value = true
}

function openManage(group: RepoGroupView): void {
  manageTarget.value = {
    scopeId: group.scopeId,
    groupKey: group.key,
    groupName: group.displayName,
    names: group.skills.map(skill => skill.name),
  }
  manageOpen.value = true
}

function handleToolMenu(command: string): void {
  if (command === 'trash') {
    trashOpen.value = true
    return
  }
  if (command === 'addFolder') {
    folderOpen.value = true
    return
  }
  if (command === 'removed') {
    void router.push({ name: 'tool-skill-manager-presets', query: { removed: '1' } })
    return
  }
  const routeName: Record<string, string | undefined> = {
    presets: 'tool-skill-manager-presets',
    projects: 'tool-skill-manager-projects',
    settings: 'tool-skill-manager-settings',
  }
  if (routeName[command]) void router.push({ name: routeName[command] })
}

/** 行内 ⋯ 菜单：按技能状态给可用的动作 */
function rowMenuItems(skill: InstalledSkill): Array<{ command: string, label: string, icon?: IconName, danger?: boolean }> {
  const items: Array<{ command: string, label: string, icon?: IconName, danger?: boolean }> = [
    { command: 'preview', label: '预览 SKILL.md', icon: 'info' },
  ]
  if (skill.tracked || skill.disabled) {
    items.push({ command: 'toggle', label: skill.disabled ? '启用' : '禁用', icon: skill.disabled ? 'play' : 'pause' })
  }
  if (skill.state === 'orphan' || skill.state === 'linked' || skill.lockManaged === false) {
    items.push({ command: 'adopt', label: '接管', icon: 'plus' })
  }
  items.push({ command: 'delete', label: '删除', icon: 'trash', danger: true })
  return items
}

function handleRowCommand(skill: InstalledSkill, command: string): void {
  if (command === 'preview') {
    previewTarget.value = skill
  }
  else if (command === 'toggle') {
    void toggleEnabled(skill)
  }
  else if (command === 'adopt') {
    adoptTarget.value = skill
  }
  else if (command === 'delete') {
    if (skill.tracked) {
      void uninstall(skill)
    }
    else {
      void removeSkill(skill)
    }
  }
}

async function toggleEnabled(skill: InstalledSkill): Promise<void> {
  const disabling = !skill.disabled
  try {
    await confirm(
      disabling
        ? `禁用后新开的 agent 会话不再加载「${skill.name}」，当前会话不受影响；目录会移到禁用区，可随时启用。`
        : `启用「${skill.name}」会把它移回扫描目录。`,
      disabling ? '禁用技能' : '启用技能',
      { confirmButtonText: disabling ? '禁用' : '启用', type: 'warning' },
    )
  }
  catch {
    return
  }
  busyKey.value = skill.key
  try {
    const { warnings } = await store.setEnabled(skill.scopeId, [skill.name], !skill.disabled)
    if (warnings.length > 0) toast.warning(warnings.join('；'))
    else toast.success(disabling ? '已禁用' : '已启用')
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
  finally {
    busyKey.value = ''
  }
}

async function uninstall(skill: InstalledSkill): Promise<void> {
  try {
    await confirm(
      `删除「${skill.name}」？目录会移入回收站，并从${skill.scopeId === 'global' ? '全局锁' : 'skills-lock.json'} 移除该条目。可在「更新 → 撤销本次」或回收站恢复。`,
      '删除技能',
      { confirmButtonText: '删除', type: 'warning' },
    )
  }
  catch {
    return
  }
  busyKey.value = skill.key
  try {
    const { warnings } = await store.uninstallSkill(skill.scopeId, skill.name)
    if (warnings.length > 0) toast.warning(warnings.join('；'))
    else toast.success(`已删除「${skill.name}」，可在回收站恢复`)
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
  finally {
    busyKey.value = ''
  }
}

async function removeSkill(skill: InstalledSkill): Promise<void> {
  try {
    await confirm(
      `「${skill.name}」不在锁文件里，删除后只能靠回收站或重新提供来源找回。将移入回收站。`,
      '删除未托管技能',
      { confirmButtonText: '移到回收站', type: 'warning' },
    )
  }
  catch {
    return
  }
  busyKey.value = skill.key
  try {
    await store.removeSkill(skill.scopeId, skill.name)
    toast.success('已移到回收站')
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
  finally {
    busyKey.value = ''
  }
}

async function toggleFavorite(skill: InstalledSkill): Promise<void> {
  const active = Boolean(store.favoriteFor(skill.origin))
  busyKey.value = skill.key
  try {
    await store.setFavorite(skill, !active)
    toast.success(active ? '已取消收藏' : '已收藏')
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
  finally {
    busyKey.value = ''
  }
}
</script>

<template>
  <div class="installed-view">
    <div class="view-toolbar">
      <UiSearchInput
        v-model="search"
        variant="box"
        width="200px"
        placeholder="搜索技能、仓库或路径"
        clearable
      />

      <div v-if="store.scopes.length > 0" class="scope-select-wrap">
        <UiSelect
          :model-value="activeScope?.scope.id"
          :options="store.scopes.map(scope => ({ value: scope.scope.id, label: `${scope.scope.label}（${scope.summary.total}）` }))"
          @update:model-value="store.setScope"
        />
      </div>

      <div class="filter-row" role="group" aria-label="状态筛选">
        <button
          v-for="item in STATE_FILTERS"
          :key="item.key"
          type="button"
          class="filter-chip"
          :class="{ 'is-active': stateFilter === item.key }"
          :aria-pressed="stateFilter === item.key"
          @click="stateFilter = item.key"
        >
          {{ item.label }}
          <span class="filter-num">{{ counts[item.key] }}</span>
        </button>
      </div>

      <span class="toolbar-spacer" />

      <span class="toolbar-meta">
        {{ totalSkills }} 个技能<template v-if="issueCount > 0"> · {{ issueCount }} 项待处理</template>
      </span>
      <UiIconButton icon="refresh" label="重新扫描" :size="28" :disabled="loading" @click="store.refresh()" />

      <UiDropdown :items="[...toolMenuItems]" @command="handleToolMenu">
        <template #trigger>
          <UiIconButton icon="more" label="更多" :size="28" />
        </template>
      </UiDropdown>

      <UiButton type="primary" size="small" @click="openInstall">
        安装技能
      </UiButton>
    </div>

    <ProgressStrip v-if="!dialogOpen" />

    <div v-if="stale && error" class="stale-bar" role="status">
      <UiIcon name="alert" :size="14" />
      <span>扫描失败，正在显示上次结果：{{ error }}</span>
      <UiButton size="small" @click="store.refresh()">
        重试
      </UiButton>
    </div>

    <div class="view-body">
      <div class="table-area">
        <div v-if="loading && !hasRows" class="loading-hint">
          正在扫描本机技能…
        </div>

        <UiEmpty
          v-else-if="!hasRows"
          :title="search || stateFilter !== 'all' ? '没有匹配的技能' : '这个作用域还没有技能'"
          :text="search || stateFilter !== 'all' ? '换个关键词或把筛选切回「全部」。' : '点右上角「安装技能」，或先登记一个项目。'"
          center
        />

        <template v-else>
          <section v-for="group in trackedGroups" :key="group.key" class="repo-group">
            <header class="group-head">
              <button type="button" class="group-title" @click="store.toggleGroup(group.key)">
                <UiIcon :name="store.isCollapsed(group.key) ? 'chevronRight' : 'chevronDown'" :size="14" />
                <span class="group-name">{{ group.displayName }}</span>
              </button>
              <UiChip variant="outline">
                {{ group.skills.length }}/{{ group.counts.remoteTotal }} 已选
              </UiChip>
              <UiChip v-if="group.counts.update > 0" tone="primary" variant="soft">
                {{ group.counts.update }} 待更新
              </UiChip>
              <UiChip v-if="group.counts.removed > 0" tone="warning" variant="soft">
                {{ group.counts.removed }} 失效
              </UiChip>
              <span class="toolbar-spacer" />
              <UiButton size="small" @click="openManage(group)">
                管理技能
              </UiButton>
            </header>

            <UiTable
              v-show="!store.isCollapsed(group.key)"
              :data="group.skills"
              row-key="key"
            >
              <UiTableColumn label="技能" min-width="300">
                <template #default="{ row }">
                  <div class="skill-cell">
                    <span class="skill-name">{{ row.name }}</span>
                    <UiChip v-if="row.installMode === 'symlink'" variant="outline">
                      链接
                    </UiChip>
                    <UiChip v-if="row.lockManaged === false" variant="outline">
                      本地
                    </UiChip>
                    <span class="skill-desc">{{ row.description || '暂无描述' }}</span>
                  </div>
                </template>
              </UiTableColumn>

              <UiTableColumn label="状态" width="104">
                <template #default="{ row }">
                  <StateChip :state="row.state" />
                </template>
              </UiTableColumn>

              <UiTableColumn label="操作" width="80" align="right">
                <template #default="{ row }">
                  <div class="row-actions">
                    <FavoriteStar
                      :active="Boolean(store.favoriteFor(row.origin))"
                      :busy="busyKey === row.key"
                      @toggle="toggleFavorite(row)"
                    />
                    <UiDropdown :items="rowMenuItems(row)" @command="(cmd: string) => handleRowCommand(row, cmd)">
                      <template #trigger>
                        <UiIconButton icon="more" label="更多操作" :size="28" :disabled="busyKey === row.key" />
                      </template>
                    </UiDropdown>
                  </div>
                </template>
              </UiTableColumn>
            </UiTable>
          </section>

          <section v-if="orphanGroups.length > 0" class="repo-group is-orphan">
            <header class="group-head">
              <span class="group-name">未托管</span>
              <UiChip variant="outline">
                来源未知 · 只读
              </UiChip>
              <span class="toolbar-spacer" />
              <span class="group-host">{{ orphanGroups.reduce((sum, g) => sum + g.skills.length, 0) }} 个</span>
            </header>

            <UiTable :data="orphanGroups.flatMap(group => group.skills)">
              <UiTableColumn label="技能" min-width="300">
                <template #default="{ row }">
                  <div class="skill-cell">
                    <span class="skill-name">{{ row.name }}</span>
                    <span class="skill-desc">{{ row.description || '暂无描述' }}</span>
                  </div>
                </template>
              </UiTableColumn>
              <UiTableColumn label="状态" width="104">
                <template #default="{ row }">
                  <StateChip :state="row.state" />
                </template>
              </UiTableColumn>
              <UiTableColumn label="操作" width="80" align="right">
                <template #default="{ row }">
                  <div class="row-actions">
                    <FavoriteStar
                      :active="Boolean(store.favoriteFor(row.origin))"
                      :busy="busyKey === row.key"
                      @toggle="toggleFavorite(row)"
                    />
                    <UiDropdown :items="rowMenuItems(row)" @command="(cmd: string) => handleRowCommand(row, cmd)">
                      <template #trigger>
                        <UiIconButton icon="more" label="更多操作" :size="28" :disabled="busyKey === row.key" />
                      </template>
                    </UiDropdown>
                  </div>
                </template>
              </UiTableColumn>
            </UiTable>
          </section>
        </template>
      </div>
    </div>

    <InstallDialog v-model="installOpen" :prefill="installPrefill" />
    <ManageSkillsDialog
      v-model="manageOpen"
      :scope-id="manageTarget?.scopeId ?? ''"
      :group-key="manageTarget?.groupKey ?? ''"
      :group-name="manageTarget?.groupName ?? ''"
      :selected-names="manageTarget?.names ?? []"
      @applied="() => {}"
    />
    <SkillPreviewDialog :skill="previewTarget" @close="previewTarget = null" />
    <AdoptDialog :skill="adoptTarget" @close="adoptTarget = null" />
    <TrashDialog v-model="trashOpen" />
    <AddFolderDialog v-model="folderOpen" />
  </div>
</template>

<style scoped lang="scss">
.installed-view {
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
  padding: 0 16px;
  flex: none;
  border-bottom: 1px solid var(--color-border-light);
}

.toolbar-spacer {
  flex: 1;
}

.toolbar-meta {
  font-size: 12px;
  color: var(--color-text-tertiary);
  white-space: nowrap;
}

.scope-select-wrap {
  width: 168px;
  flex: none;
}

.filter-row {
  display: flex;
  align-items: center;
  gap: 2px;
}

.filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 9px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 12px;
  cursor: pointer;

  &:hover {
    background: color-mix(in srgb, var(--color-primary) 7%, transparent);
  }

  &.is-active {
    background: color-mix(in srgb, var(--color-primary) 9%, transparent);
    color: var(--color-text-primary);
    font-weight: 500;
  }
}

.filter-num {
  font-size: 11px;
  color: var(--color-text-tertiary);
  font-variant-numeric: tabular-nums;
}

.stale-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 16px 8px;
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-warning) 10%, transparent);
  color: var(--color-text-secondary);
  font-size: 12px;
}

.view-body {
  display: flex;
  flex: 1;
  min-height: 0;
}

.table-area {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: 8px 16px 16px;
}

.loading-hint {
  padding: 40px 0;
  text-align: center;
  font-size: 12px;
  color: var(--color-text-tertiary);
}

.group-head {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 34px;
}

.group-title {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-text-primary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.group-name {
  font-size: 12px;
  font-weight: 500;
  color: var(--color-text-primary);
}

.group-host {
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.is-orphan .group-name {
  color: var(--color-text-secondary);
}

.skill-cell {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.skill-name {
  font-size: 12px;
  font-weight: 500;
  color: var(--color-text-primary);
  white-space: nowrap;
}

.skill-desc {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.row-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
}
</style>
