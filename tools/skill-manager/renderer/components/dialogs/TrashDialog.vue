<script setup lang="ts">
// 回收站：列出被移除 / 被覆盖的目录，可恢复、永久删除或清空。
// 与旧实现的差别：删除与清空是危险色按钮（DESIGN 要求），并且清空有忙碌态防重复提交。
import type { TrashItemView, TrashListResult } from '../../../shared/skill-manager'
import { confirm } from '@renderer/shared/feedback'
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { formatBytes } from '../../../shared/view-model'
import { clearSkillManagerTrash, deleteSkillManagerTrash, listSkillManagerTrash, restoreSkillManagerTrash } from '../../ipc'

const props = defineProps<{
  modelValue: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

const REASON_LABEL: Record<string, string> = {
  'uninstall': '卸载',
  'install': '安装覆盖',
  'update-plan': '更新替换',
  'disabled-drift': '禁用冲突',
  'preset-exact': '预设清理',
}

const loading = ref(false)
const clearing = ref(false)
const error = ref('')
const data = ref<TrashListResult | null>(null)
const busyKey = ref('')

const items = computed<TrashItemView[]>(() => data.value?.items ?? [])

watch(() => props.modelValue, async (open) => {
  if (!open) return
  await load()
})

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    data.value = await listSkillManagerTrash()
  }
  catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
  finally {
    loading.value = false
  }
}

function keyOf(item: TrashItemView): string {
  return `${item.operationId}:${item.name}`
}

async function restore(item: TrashItemView): Promise<void> {
  busyKey.value = keyOf(item)
  try {
    const result = await restoreSkillManagerTrash(item.operationId, item.name)
    toast.success(`已恢复 ${item.name}`)
    if (result.warnings.length > 0) toast.warning(result.warnings.join('；'))
    await load()
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
  finally {
    busyKey.value = ''
  }
}

async function purge(item: TrashItemView): Promise<void> {
  try {
    await confirm(`永久删除回收站里的「${item.name}」？目录会被删除，无法恢复。`, '永久删除', {
      confirmButtonText: '永久删除',
      type: 'warning',
    })
  }
  catch {
    return
  }
  busyKey.value = keyOf(item)
  try {
    await deleteSkillManagerTrash(item.operationId, item.name)
    toast.success('已永久删除')
    await load()
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
  finally {
    busyKey.value = ''
  }
}

async function clearAll(): Promise<void> {
  try {
    await confirm(
      `清空回收站会永久删除 ${items.value.length} 项（${formatBytes(data.value?.totalBytes ?? 0)}），无法恢复。`,
      '清空回收站',
      { confirmButtonText: '清空', type: 'warning' },
    )
  }
  catch {
    return
  }
  clearing.value = true
  try {
    const result = await clearSkillManagerTrash()
    toast.success(`已清空，释放 ${formatBytes(result.freedBytes)}`)
    await load()
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
  finally {
    clearing.value = false
  }
}
</script>

<template>
  <UiDialog
    :model-value="props.modelValue"
    title="回收站"
    width="680px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="trash-body">
      <div class="trash-summary">
        <span v-if="data">
          {{ items.length }} 项 · {{ formatBytes(data.totalBytes) }}
        </span>
        <span v-if="data" class="trash-policy">
          保留 {{ data.retentionDays }} 天 · 上限 {{ formatBytes(data.maxBytes) }}
        </span>
        <span class="toolbar-spacer" />
        <UiButton size="small" :disabled="loading || clearing" @click="load">
          刷新
        </UiButton>
      </div>

      <p v-if="error" class="dialog-error">
        {{ error }}
      </p>
      <p v-else-if="loading" class="dialog-note">
        正在读取回收站…
      </p>

      <div v-else-if="items.length > 0" class="trash-list">
        <div v-for="item in items" :key="keyOf(item)" class="trash-item">
          <div class="trash-main">
            <span class="trash-name">{{ item.name }}</span>
            <span class="trash-meta">
              {{ REASON_LABEL[item.reason] ?? item.reason }} · {{ item.ageDays }} 天前 · {{ formatBytes(item.sizeBytes) }}
            </span>
            <span class="trash-path">{{ item.sourcePath }}</span>
          </div>
          <div class="trash-actions">
            <UiButton
              size="small"
              :loading="busyKey === keyOf(item)"
              :disabled="!item.restorable"
              @click="restore(item)"
            >
              {{ item.restorable ? '恢复' : '目标占用' }}
            </UiButton>
            <UiButton size="small" tone="danger" :disabled="busyKey === keyOf(item)" @click="purge(item)">
              永久删除
            </UiButton>
          </div>
        </div>
      </div>

      <UiEmpty
        v-else
        center
        icon="trash"
        title="回收站是空的"
        text="卸载、更新覆盖或上游删除的技能会先放到这里。"
      />
    </div>

    <template #footer>
      <UiButton
        size="small"
        tone="danger"
        :loading="clearing"
        :disabled="items.length === 0"
        @click="clearAll"
      >
        清空回收站
      </UiButton>
      <span class="toolbar-spacer" />
      <UiButton size="small" @click="emit('update:modelValue', false)">
        关闭
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped lang="scss">
.trash-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 200px;
}

.trash-summary {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--color-text-secondary);
}

.trash-policy {
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.toolbar-spacer {
  flex: 1;
}

.trash-list {
  display: flex;
  flex-direction: column;
  max-height: 380px;
  overflow-y: auto;
  border: 1px solid var(--color-border-light);
  border-radius: var(--radius-sm);
}

.trash-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;

  & + & {
    border-top: 1px solid var(--color-border-light);
  }
}

.trash-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
}

.trash-name {
  font-size: 12px;
  font-weight: 500;
}

.trash-meta {
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.trash-path {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--color-text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.trash-actions {
  display: flex;
  gap: 6px;
  flex: none;
}

.dialog-error {
  margin: 0;
  font-size: 12px;
  color: var(--color-error);
}

.dialog-note {
  margin: 0;
  font-size: 12px;
  color: var(--color-text-tertiary);
}
</style>
