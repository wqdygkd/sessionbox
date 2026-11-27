<script setup lang="ts">
import { useToolPaneActive } from '@renderer/shared/components/ui/overlay-target'
import ToolFormPane from '../../../../renderer/shared/components/workspace/ToolFormPane.vue'
import ToolSurface from '../../../../renderer/shared/components/workspace/ToolSurface.vue'
import { humanPikpakBytes } from '../../shared/pikpak-get'
import ConnectionAccountsPane from '../components/ConnectionAccountsPane.vue'
import ShareCardsPane from '../components/ShareCardsPane.vue'
import { usePikpakGetStore } from '../stores/pikpakGetStore'

const store = usePikpakGetStore()
const paneActive = useToolPaneActive()

const queueSummary = computed(() => store.queueSummary)
const refreshError = computed(() => store.refreshError)

/**
 * 标题栏里的队列状态：正常显示「排队 N 个任务 · …」；
 * 轮询失败时改显示「队列已过期 · 最后更新 hh:mm:ss」，避免把冻结的数字当成实时。
 */
const queueStatus = computed<{ text: string, stale: boolean }>(() => {
  if (refreshError.value) {
    const at = store.lastRefreshedAt
    return {
      text: at ? `队列已过期 · 最后更新 ${new Date(at).toLocaleTimeString()}` : '队列已过期',
      stale: true,
    }
  }
  const { tasks, files, bytes } = queueSummary.value
  if (!tasks) return { text: '', stale: false }
  return { text: `排队 ${tasks} 个任务 · ${files} 个文件 · ${humanPikpakBytes(bytes)}`, stale: false }
})

onMounted(async () => {
  try {
    await store.init()
  } catch {
    // 网页预览（无 IPC）或未配置引擎：保持空态，由左栏引导配置
  }
})

onUnmounted(() => {
  store.dispose()
})
</script>

<template>
  <div class="pikpak-get-page tool-page">
    <Teleport v-if="paneActive" defer to="#app-topbar-state">
      <span
        v-if="queueStatus.text"
        class="tb-queue"
        :class="{ 'is-stale': queueStatus.stale }"
        :title="queueStatus.stale ? refreshError : undefined"
      >{{ queueStatus.text }}</span>
    </Teleport>

    <ToolSurface class="pikpak-get-surface">
      <div class="workspace">
        <ToolFormPane title="PikPak 下载">
          <ConnectionAccountsPane />
        </ToolFormPane>
        <ShareCardsPane />
      </div>
    </ToolSurface>
  </div>
</template>

<style scoped lang="scss">
.pikpak-get-page {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 0;
  overflow: hidden;
}

.pikpak-get-surface {
  min-height: 0;
}

.workspace {
  display: flex;
  flex: 1;
  flex-direction: row;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.tb-queue {
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
  white-space: nowrap;
}

.tb-queue.is-stale {
  color: var(--color-warning);
}
</style>
