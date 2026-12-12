<script setup lang="ts">
// 收藏：跨作用域的个人书签，可多分类、可对未安装技能使用。
// 分类从左侧栏改为工具条下方的横向胶囊。
import type { FavoriteViewItem } from '../../../shared/skill-manager'
import { prompt } from '@renderer/shared/feedback'
import { computed, onMounted, ref } from 'vue'
import { toast } from 'vue-sonner'
import { describeOrigin } from '../../../shared/view-model'
import {
  installSkillManagerSkills,
  saveSkillManagerFavoriteCategory,
  toggleSkillManagerFavorite,
  updateSkillManagerFavorite,
} from '../../ipc'
import { useSkillManagerStore } from '../../stores/skillManager'

const store = useSkillManagerStore()

const activeCategory = ref('all')
const busyKey = ref('')

const favorites = computed(() => store.favorites)
const categories = computed(() => favorites.value?.file.categories ?? [])
const items = computed(() => favorites.value?.items ?? [])

const visible = computed(() => {
  if (activeCategory.value === 'all') return items.value
  if (activeCategory.value === 'none') return items.value.filter(item => item.categories.length === 0)
  return items.value.filter(item => item.categories.includes(activeCategory.value))
})

onMounted(async () => {
  await store.loadFavorites()
})

function categoryName(id: string): string {
  return categories.value.find(item => item.id === id)?.name ?? id
}

function countOf(id: string): number {
  if (id === 'all') return items.value.length
  if (id === 'none') return items.value.filter(item => item.categories.length === 0).length
  return items.value.filter(item => item.categories.includes(id)).length
}

async function unfavorite(item: FavoriteViewItem): Promise<void> {
  busyKey.value = item.key
  try {
    store.favorites = await toggleSkillManagerFavorite({ origin: item.origin, name: item.name, favorite: false })
    toast.success('已取消收藏')
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
  finally {
    busyKey.value = ''
  }
}

async function editNote(item: FavoriteViewItem): Promise<void> {
  try {
    const answer = await prompt(`为「${item.name}」写一句备注`, '收藏备注', { inputPlaceholder: item.note ?? '' })
    store.favorites = await updateSkillManagerFavorite({ key: item.key, note: answer?.value ?? '' })
    toast.success('已保存备注')
  }
  catch {
    // 取消
  }
}

async function installToScope(item: FavoriteViewItem): Promise<void> {
  const scope = store.activeScope?.scope
  if (!scope) {
    toast.error('还没有可用的作用域')
    return
  }
  busyKey.value = item.key
  try {
    const result = await installSkillManagerSkills({
      input: item.origin.source,
      ref: item.origin.ref ?? undefined,
      names: [item.name],
      projectPath: scope.kind === 'project' ? scope.projectPath : undefined,
    })
    if (result.status === 'conflict') {
      toast.error(result.conflicts.map(conflict => conflict.message).join('；'))
      return
    }
    toast.success(`已安装到${scope.kind === 'global' ? '全局' : scope.label}`)
    if (result.warnings.length > 0) toast.warning(result.warnings.join('；'))
    await store.refresh({ silent: true })
    await store.loadFavorites()
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
  finally {
    busyKey.value = ''
  }
}

async function createCategory(): Promise<void> {
  try {
    const answer = await prompt('分类名称', '新建分类', { inputPlaceholder: '例如：开发规范' })
    const name = answer?.value?.trim()
    if (!name) return
    store.favorites = await saveSkillManagerFavoriteCategory({ name })
    toast.success('已新建分类')
  }
  catch (reason) {
    if (reason instanceof Error) toast.error(reason.message)
  }
}

async function renameCategory(id: string): Promise<void> {
  try {
    const answer = await prompt('新的分类名称', '重命名分类', { inputPlaceholder: categoryName(id) })
    const name = answer?.value?.trim()
    if (!name) return
    store.favorites = await saveSkillManagerFavoriteCategory({ id, name })
    toast.success('已重命名')
  }
  catch (reason) {
    if (reason instanceof Error) toast.error(reason.message)
  }
}
</script>

<template>
  <div class="favorites-view">
    <div class="view-toolbar">
      <span class="toolbar-title">收藏</span>
      <span class="toolbar-meta">{{ items.length }} 个 · 跨全局与项目</span>
      <span class="toolbar-spacer" />
      <UiButton size="small" @click="createCategory">
        新建分类
      </UiButton>
    </div>

    <div class="category-row" role="group" aria-label="分类筛选">
      <button type="button" class="filter-chip" :class="{ 'is-active': activeCategory === 'all' }" @click="activeCategory = 'all'">
        全部 <span class="filter-num">{{ countOf('all') }}</span>
      </button>
      <button
        v-for="category in categories"
        :key="category.id"
        type="button"
        class="filter-chip"
        :class="{ 'is-active': activeCategory === category.id }"
        @click="activeCategory = category.id"
        @dblclick="renameCategory(category.id)"
      >
        {{ category.name }} <span class="filter-num">{{ countOf(category.id) }}</span>
      </button>
      <button type="button" class="filter-chip" :class="{ 'is-active': activeCategory === 'none' }" @click="activeCategory = 'none'">
        未分类 <span class="filter-num">{{ countOf('none') }}</span>
      </button>
    </div>

    <div class="view-body">
      <UiEmpty
        v-if="visible.length === 0"
        center
        icon="star"
        :title="items.length === 0 ? '还没有收藏' : '这个分类下没有收藏'"
        :text="items.length === 0 ? '在技能库某一行点星标即可收藏；未安装的技能也能收藏。' : '换一个分类看看。'"
      />

      <UiTable v-else :data="visible" row-key="key">
        <UiTableColumn label="技能" min-width="220">
          <template #default="{ row }">
            <div class="fav-cell">
              <span class="fav-name">{{ row.displayName || row.name }}</span>
              <span v-if="row.note" class="fav-note">{{ row.note }}</span>
            </div>
          </template>
        </UiTableColumn>

        <UiTableColumn label="分类" width="180">
          <template #default="{ row }">
            <div class="fav-cats">
              <UiChip v-for="id in row.categories" :key="id" variant="outline">
                {{ categoryName(id) }}
              </UiChip>
              <span v-if="row.categories.length === 0" class="cell-muted">未分类</span>
            </div>
          </template>
        </UiTableColumn>

        <UiTableColumn label="状态" width="104">
          <template #default="{ row }">
            <UiChip v-if="row.installed" tone="success" variant="soft">
              已安装
            </UiChip>
            <UiChip v-else variant="outline">
              未安装
            </UiChip>
          </template>
        </UiTableColumn>

        <UiTableColumn label="来源" min-width="180" show-overflow-tooltip>
          <template #default="{ row }">
            <span class="cell-muted">{{ describeOrigin(row.origin) }}</span>
          </template>
        </UiTableColumn>

        <UiTableColumn label="操作" width="200" align="right">
          <template #default="{ row }">
            <div class="row-actions">
              <UiButton size="small" text :disabled="busyKey === row.key" @click="editNote(row)">
                备注
              </UiButton>
              <UiButton size="small" :disabled="busyKey === row.key || !row.origin.source" @click="installToScope(row)">
                安装到{{ store.activeScope?.scope.kind === 'project' ? '项目' : '全局' }}
              </UiButton>
              <UiIconButton icon="star" label="取消收藏" :size="26" :disabled="busyKey === row.key" @click="unfavorite(row)" />
            </div>
          </template>
        </UiTableColumn>
      </UiTable>
    </div>
  </div>
</template>

<style scoped lang="scss">
.favorites-view {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.view-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 48px;
  padding: 0 16px;
  flex: none;
  border-bottom: 1px solid var(--color-border-light);
}

.toolbar-title {
  font-size: 12px;
  font-weight: 500;
}

.toolbar-meta {
  font-size: 12px;
  color: var(--color-text-tertiary);
}

.toolbar-spacer {
  flex: 1;
}

.category-row {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 8px 16px 0;
  flex: none;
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

.view-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 8px 16px 16px;
}

.fav-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.fav-name {
  font-size: 12px;
  font-weight: 500;
}

.fav-note {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.fav-cats {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.cell-muted {
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.row-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
}
</style>
