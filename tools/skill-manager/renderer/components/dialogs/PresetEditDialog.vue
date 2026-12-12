<script setup lang="ts">
// 预设编辑：名称 / 说明 / 模式 / 逐项勾选。
//
// 旧实现的勾选框是装饰：`item.enabled` 绑了 v-model，但保存时把**全部** items 提交。
// 这里保存前按 enabled 过滤，并且计数用过滤后的长度。
import type { Preset, PresetItem } from '../../../shared/skill-manager'
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { saveSkillManagerPreset } from '../../ipc'
import { useSkillManagerStore } from '../../stores/skillManager'

const props = defineProps<{
  modelValue: boolean
  /** 传入表示编辑，null 表示新建 */
  preset: Preset | null
  /** 新建时的初始条目（从当前作用域生成） */
  draftItems?: PresetItem[]
  draftName?: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  'saved': []
}>()

const store = useSkillManagerStore()

const name = ref('')
const description = ref('')
const applyMode = ref<'additive' | 'exact'>('additive')
const items = ref<Array<PresetItem & { enabled: boolean }>>([])
const saving = ref(false)
const error = ref('')

const enabledItems = computed(() => items.value.filter(item => item.enabled))

watch(() => props.modelValue, (open) => {
  if (!open) return
  error.value = ''
  saving.value = false
  if (props.preset) {
    name.value = props.preset.name
    description.value = props.preset.description ?? ''
    applyMode.value = props.preset.applyMode
    items.value = props.preset.items.map(item => ({ ...item, enabled: item.enabled !== false }))
  }
  else {
    name.value = props.draftName ?? ''
    description.value = ''
    applyMode.value = 'additive'
    items.value = (props.draftItems ?? []).map(item => ({ ...item, enabled: item.enabled !== false }))
  }
})

function toggle(index: number): void {
  const item = items.value[index]
  if (item) item.enabled = !item.enabled
}

async function submit(): Promise<void> {
  if (!name.value.trim()) {
    error.value = '预设需要一个名称'
    return
  }
  if (enabledItems.value.length === 0) {
    error.value = '至少保留一个技能'
    return
  }
  saving.value = true
  error.value = ''
  try {
    await saveSkillManagerPreset({
      id: props.preset?.id,
      name: name.value.trim(),
      description: description.value.trim() || undefined,
      createdFrom: props.preset?.createdFrom ?? `scope:${store.activeScope?.scope.id ?? 'unknown'}`,
      applyMode: applyMode.value,
      installMode: props.preset?.installMode ?? 'copy',
      // 关键：只提交勾选项
      items: enabledItems.value.map(item => ({ ...item, enabled: true })),
    })
    toast.success(props.preset ? '已保存预设' : '已创建预设')
    emit('saved')
    emit('update:modelValue', false)
  }
  catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <UiDialog
    :model-value="props.modelValue"
    :title="props.preset ? '编辑预设' : '新建预设'"
    width="620px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="preset-edit">
      <div class="field-row">
        <div class="field is-wide">
          <span class="field-label">名称</span>
          <UiInput v-model="name" placeholder="例如：前端规范基线" :disabled="saving" />
        </div>
        <div class="field">
          <span class="field-label">应用模式</span>
          <div class="seg-row">
            <button
              type="button"
              class="seg-btn"
              :class="{ 'is-active': applyMode === 'additive' }"
              @click="applyMode = 'additive'"
            >
              增量
            </button>
            <button
              type="button"
              class="seg-btn"
              :class="{ 'is-active': applyMode === 'exact' }"
              @click="applyMode = 'exact'"
            >
              精确
            </button>
          </div>
        </div>
      </div>

      <div class="field">
        <span class="field-label">说明</span>
        <UiInput v-model="description" placeholder="可选：这组技能用来做什么" :disabled="saving" />
      </div>

      <div class="items-head">
        <span class="field-label">包含的技能</span>
        <span class="items-count">已选 {{ enabledItems.length }} / {{ items.length }}</span>
      </div>

      <div class="items-list">
        <label v-for="(item, index) in items" :key="item.key" class="items-row">
          <UiCheckbox :model-value="item.enabled" @update:model-value="toggle(index)" />
          <span class="item-name">{{ item.name }}</span>
          <span class="item-source">{{ item.origin.source }}</span>
        </label>
        <p v-if="items.length === 0" class="cell-muted">
          没有可加入的技能：先在技能库里装一些，或从收藏分类生成。
        </p>
      </div>

      <p class="preset-note">
        预设只保存来源清单，不保存文件；应用时会按当前来源重新解析。
      </p>

      <p v-if="error" class="dialog-error">
        {{ error }}
      </p>
    </div>

    <template #footer>
      <span class="footer-count">{{ enabledItems.length }} 项</span>
      <UiButton size="small" @click="emit('update:modelValue', false)">
        取消
      </UiButton>
      <UiButton size="small" type="primary" :loading="saving" @click="submit">
        保存
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped lang="scss">
.preset-edit {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.field-row {
  display: flex;
  gap: 12px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  flex: none;

  &.is-wide {
    flex: 1;
    min-width: 0;
  }
}

.field-label {
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.seg-row {
  display: flex;
  gap: 4px;
}

.seg-btn {
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--color-border-light);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 12px;
  cursor: pointer;

  &.is-active {
    border-color: color-mix(in srgb, var(--color-primary) 40%, transparent);
    background: color-mix(in srgb, var(--color-primary) 9%, transparent);
    color: var(--color-text-primary);
  }
}

.items-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.items-count {
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.items-list {
  display: flex;
  flex-direction: column;
  max-height: 280px;
  overflow-y: auto;
  border: 1px solid var(--color-border-light);
  border-radius: var(--radius-sm);
}

.items-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  cursor: pointer;

  & + & {
    border-top: 1px solid var(--color-border-light);
  }
}

.item-name {
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}

.item-source {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.preset-note {
  margin: 0;
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.cell-muted {
  margin: 0;
  padding: 12px;
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.footer-count {
  flex: 1;
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.dialog-error {
  margin: 0;
  font-size: 12px;
  color: var(--color-error);
}
</style>
