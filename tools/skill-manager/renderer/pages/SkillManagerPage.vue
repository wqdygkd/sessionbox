<script setup lang="ts">
// 技能管理的薄壳：只做「页签 + 数据装载 + 视图分发」。
//
// 竖脊只有 4 个主视图（技能库 / 更新 / 收藏 / 发现）；预设 / 项目 / 设置仍保留路由，
// 由各视图工具栏的 ⋯ 菜单跳转，因此这里仍要按路由分发到对应组件。
import type { SpineItem } from '../../../../renderer/shared/components/workspace/WorkspaceSpine.vue'
import { useToolPath } from '@renderer/shared/composables/useToolPath'
import { computed, onMounted, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import ToolSurface from '../../../../renderer/shared/components/workspace/ToolSurface.vue'
import WorkspaceSpine from '../../../../renderer/shared/components/workspace/WorkspaceSpine.vue'
import DiscoverView from '../components/views/DiscoverView.vue'
import FavoritesView from '../components/views/FavoritesView.vue'
import InstalledView from '../components/views/InstalledView.vue'
import PresetsView from '../components/views/PresetsView.vue'
import ProjectsView from '../components/views/ProjectsView.vue'
import SettingsView from '../components/views/SettingsView.vue'
import UpdatesView from '../components/views/UpdatesView.vue'
import { useSkillManagerStore } from '../stores/skillManager'
import { SKILL_MANAGER_SPINE, SKILL_MANAGER_TABS, tabKeyFromPath } from '../tabs'

const VIEWS = {
  installed: InstalledView,
  updates: UpdatesView,
  favorites: FavoritesView,
  discover: DiscoverView,
  presets: PresetsView,
  projects: ProjectsView,
  settings: SettingsView,
} as const

const router = useRouter()
const toolPath = useToolPath()
const store = useSkillManagerStore()

const activeTab = computed(() => tabKeyFromPath(toolPath.value))
const activeView = computed(() => VIEWS[activeTab.value])

const spineItems = computed<SpineItem[]>(() => SKILL_MANAGER_SPINE.map((tab) => {
  if (tab.key === 'installed') return { key: tab.key, label: tab.label, count: store.totalSkills }
  if (tab.key === 'updates') return { key: tab.key, label: tab.label, count: store.issueCount || undefined }
  if (tab.key === 'favorites') return { key: tab.key, label: tab.label, count: store.favorites?.items.length || undefined }
  return { key: tab.key, label: tab.label }
}))

function switchTab(key: string): void {
  const tab = SKILL_MANAGER_TABS.find(item => item.key === key)
  if (tab) void router.push({ name: tab.routeName })
}

onMounted(async () => {
  store.startProgressListener()
  await store.ensureLoaded()
  await Promise.all([store.loadFavorites(), store.loadSettings()])
  void store.runAutoCheck()
})

onUnmounted(() => store.dispose())
</script>

<template>
  <ToolSurface class="skill-surface">
    <template #spine>
      <WorkspaceSpine
        :model-value="activeTab"
        :items="spineItems"
        @update:model-value="switchTab"
      />
    </template>

    <component :is="activeView" />
  </ToolSurface>
</template>

<style scoped lang="scss">
.skill-surface {
  margin: 0;
}
</style>
