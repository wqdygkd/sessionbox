<script setup lang="ts">
// Treease 编辑器页：主进程把官方构建产物托管在固定回环端口上，这里只负责起停与承载 webview。
// 编辑器 UI 全部来自站点自身（外观 / 快捷键 / 图视图），页面不加第二条横带。
import type { TreeaseSiteInfo } from '../../shared/treease'
import type { TreeaseWebviewTag } from '../webview'
import { isElectronEnvironment } from '@renderer/shared/environment'
import { computed, onMounted, onUnmounted, ref, shallowRef, useTemplateRef } from 'vue'
import ToolSurface from '../../../../renderer/shared/components/workspace/ToolSurface.vue'
import { TREEASE_WEBVIEW_PARTITION } from '../../../../shared/webview'
import { startTreeaseSite, stopTreeaseSite } from '../ipc'

const isElectron = isElectronEnvironment()
const webviewRef = useTemplateRef<TreeaseWebviewTag>('webview')

const site = shallowRef<TreeaseSiteInfo | null>(null)
const failure = shallowRef<string | null>(null)
const loading = ref(true)
/** 站点起来了但游客页加载失败：与「站点起不来」分开，前者能原地重载 */
const guestFailed = ref(false)

/** 浮层只可能是一种：没桌面端 / 站点起不来 / 游客加载失败 / 加载中，四者互斥 */
const overlay = computed<'web' | 'failed' | 'error' | 'loading' | null>(() => {
  if (!isElectron) return 'web'
  if (failure.value) return 'error'
  if (guestFailed.value) return 'failed'
  if (loading.value) return 'loading'
  return null
})

async function startSite(): Promise<void> {
  failure.value = null
  guestFailed.value = false
  loading.value = true
  try {
    const status = await startTreeaseSite()
    site.value = status
    if (!status.ready) failure.value = status.error ?? '站点未就绪'
  } catch (error) {
    failure.value = error instanceof Error ? error.message : String(error)
  }
}

async function retry(): Promise<void> {
  await stopSite()
  await startSite()
}

async function stopSite(): Promise<void> {
  try {
    await stopTreeaseSite()
  } catch {
    // 卸载阶段主进程可能已在退出：释放失败无需打扰用户
  }
}

function reloadGuest(): void {
  guestFailed.value = false
  loading.value = true
  try {
    webviewRef.value?.reload()
  } catch {
    // webview 未挂载：忽略，重试会重新走一遍站点启动
  }
}

function openInBrowser(): void {
  const url = site.value?.url
  if (url) window.edtRuntime?.openExternal?.(url)
}

/** `did-fail-load` 也会被子帧失败与「被后续导航取消」（ERR_ABORTED = -3）触发，只认主帧真错误 */
function onFailLoad(event: unknown): void {
  const detail = event as { errorCode?: number, isMainFrame?: boolean } | undefined
  if (detail?.isMainFrame === false || detail?.errorCode === -3) return
  loading.value = false
  guestFailed.value = true
}

onMounted(async () => {
  if (isElectron) await startSite()
})

onUnmounted(() => {
  void stopSite()
})
</script>

<template>
  <div class="treease-page">
    <ToolSurface class="treease-surface">
      <webview
        v-if="isElectron && site?.ready && site.url && overlay !== 'error'"
        ref="webview"
        :partition="TREEASE_WEBVIEW_PARTITION"
        :src="site.url"
        class="treease-webview"
        @dom-ready="loading = false"
        @did-finish-load="loading = false"
        @did-fail-load="onFailLoad"
      />

      <div v-if="overlay" class="note">
        <template v-if="overlay === 'web'">
          <UiAlert
            type="info"
            :closable="false"
            show-icon
            title="网页预览不支持 Treease 编辑器"
            description="编辑器跑在本机回环端口上的 webview 里，请使用 everydaytool 桌面端打开本工具。"
          />
        </template>
        <template v-else-if="overlay === 'loading'">
          <span class="muted">正在加载 Treease…</span>
        </template>
        <template v-else>
          <UiAlert
            type="warning"
            :closable="false"
            show-icon
            :title="overlay === 'error' ? 'Treease 本地站点不可用' : '编辑器页面加载失败'"
            :description="overlay === 'error' ? failure ?? '' : '可以原地重载；若反复失败，用系统浏览器打开同一地址确认站点本身是否正常。'"
          />
          <UiGroup gap="sm">
            <UiButton size="small" type="primary" :disabled="!isElectron" @click="overlay === 'error' ? retry() : reloadGuest()">
              {{ overlay === 'error' ? '重试' : '重新加载' }}
            </UiButton>
            <UiButton size="small" :disabled="!site?.url" @click="openInBrowser">
              在系统浏览器打开
            </UiButton>
          </UiGroup>
        </template>
      </div>
    </ToolSurface>
  </div>
</template>

<style scoped lang="scss">
// 不复用全局 `.tool-page`：它带 `overflow: auto` 与画布底色，会给内嵌 webview 再包一层滚动容器，
// 并在 ToolSurface 之上补一次底色（DESIGN §8.4：工具页容器不得再补底色）。
.treease-page {
  display: flex;
  flex: 1;
  min-height: 0;
  height: 100%;
}

// 只补一件事：给浮层一个定位祖先（ToolSurface 自身不带 position）
.treease-surface {
  position: relative;
}

.treease-webview {
  display: flex;
  flex: 1;
  min-height: 0;
  width: 100%;
  border: 0;
}

.note {
  position: absolute;
  inset: 24px;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.note > * {
  pointer-events: auto;
  max-width: 520px;
}
</style>
