<script setup lang="ts">
// 安装技能：解析来源 → 勾选技能 → 选目标 → 落盘。
//
// `prefill` 用于「管理技能」：预填来源并勾上该仓库当前已装的技能。
// 注意（B1 待办）：这里的“取消勾选”只表示本次少装，**不会卸载**——真正的合并计划
// （安装 + 更新 + 移除一次事务）要等 preview-selection / apply-selection 通道接通后替换本对话框。
import type { InstallResult, SourceCatalog } from '../../../shared/skill-manager'
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { installSkillManagerSkills, resolveSkillSource } from '../../ipc'
import { useSkillManagerStore } from '../../stores/skillManager'
import ProgressStrip from '../parts/ProgressStrip.vue'

const props = defineProps<{
  modelValue: boolean
  prefill?: { input: string, ref?: string, names: string[] } | null
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  'installed': [result: InstallResult]
}>()

const store = useSkillManagerStore()

const input = ref('')
const gitRef = ref('')
const resolving = ref(false)
const installing = ref(false)
const catalog = ref<SourceCatalog | null>(null)
const selected = ref<Set<string>>(new Set())
const target = ref<'global' | 'project'>('global')
const error = ref('')

const projectScope = computed(() => store.scopes.find(item => item.scope.kind === 'project'))
const projectAvailable = computed(() => Boolean(projectScope.value?.scope.projectPath))
const selectedCount = computed(() => selected.value.size)

watch(() => props.modelValue, (open) => {
  if (!open) return
  error.value = ''
  catalog.value = null
  selected.value = new Set()
  installing.value = false
  resolving.value = false
  if (props.prefill) {
    input.value = props.prefill.input
    gitRef.value = props.prefill.ref ?? ''
    void resolve(props.prefill.names)
  }
  else {
    input.value = ''
    gitRef.value = ''
  }
})

function toggle(name: string): void {
  const next = new Set(selected.value)
  if (next.has(name)) next.delete(name)
  else next.add(name)
  selected.value = next
}

async function resolve(preselect?: string[]): Promise<void> {
  if (!input.value.trim()) {
    error.value = '请填写来源'
    return
  }
  resolving.value = true
  error.value = ''
  try {
    const result = await resolveSkillSource(input.value.trim(), gitRef.value.trim() || undefined)
    catalog.value = result
    const available = new Set(result.entries.map(entry => entry.name))
    const seed = (preselect ?? []).filter(name => available.has(name))
    selected.value = new Set(seed)
  }
  catch (reason) {
    catalog.value = null
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
  finally {
    resolving.value = false
  }
}

async function submit(): Promise<void> {
  if (selectedCount.value === 0) {
    error.value = '至少勾选一个技能'
    return
  }
  if (target.value === 'project' && !projectScope.value?.scope.projectPath) {
    error.value = '当前没有可用的项目目标'
    return
  }
  installing.value = true
  error.value = ''
  try {
    const result = await installSkillManagerSkills({
      input: input.value.trim(),
      ref: gitRef.value.trim() || undefined,
      names: [...selected.value],
      projectPath: target.value === 'project' ? projectScope.value?.scope.projectPath : undefined,
    })
    if (result.status === 'conflict') {
      error.value = result.conflicts.map(item => item.message).join('；')
      return
    }
    toast.success(`已安装 ${result.installed.length} 个、更新 ${result.updated.length} 个技能`)
    if (result.warnings.length > 0) toast.warning(result.warnings.join('；'))
    emit('installed', result)
    emit('update:modelValue', false)
    await store.refresh({ silent: true })
  }
  catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
  finally {
    installing.value = false
  }
}
</script>

<template>
  <UiDialog
    :model-value="props.modelValue"
    title="安装技能"
    width="640px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="install-body">
      <div class="field-row">
        <UiInput
          v-model="input"
          placeholder="owner/repo、GitHub / TFS 地址，或本地目录"
          :disabled="resolving || installing"
          @keyup.enter="resolve()"
        />
        <UiInput
          v-model="gitRef"
          placeholder="ref（可选）"
          class="ref-input"
          :disabled="resolving || installing"
        />
        <UiButton size="small" :loading="resolving" @click="resolve()">
          解析
        </UiButton>
      </div>

      <div class="field-row">
        <span class="field-label">安装到</span>
        <button
          type="button"
          class="seg-btn"
          :class="{ 'is-active': target === 'global' }"
          :aria-pressed="target === 'global'"
          @click="target = 'global'"
        >
          全局
        </button>
        <button
          type="button"
          class="seg-btn"
          :class="{ 'is-active': target === 'project' }"
          :aria-pressed="target === 'project'"
          :disabled="!projectAvailable"
          @click="target = 'project'"
        >
          当前项目
        </button>
        <span v-if="!projectAvailable" class="field-hint">还没有登记项目</span>
      </div>

      <p v-if="error" class="dialog-error">
        {{ error }}
      </p>

      <div v-if="catalog" class="catalog">
        <div class="catalog-head">
          <span class="catalog-name">{{ catalog.displayName }}</span>
          <span class="catalog-meta">
            {{ catalog.entries.length }} 个技能 · {{ catalog.resolvedRef }}
          </span>
          <span class="toolbar-spacer" />
          <UiButton size="small" text @click="selected = new Set(catalog.entries.map(e => e.name))">
            全选
          </UiButton>
          <UiButton size="small" text @click="selected = new Set()">
            全不选
          </UiButton>
        </div>

        <p v-if="catalog.warnings.length > 0" class="catalog-warn">
          {{ catalog.warnings.join('；') }}
        </p>

        <div class="catalog-list">
          <label
            v-for="entry in catalog.entries"
            :key="entry.skillPath"
            class="catalog-item"
          >
            <UiCheckbox
              :model-value="selected.has(entry.name)"
              @update:model-value="toggle(entry.name)"
            />
            <span class="catalog-skill">{{ entry.name }}</span>
            <span class="catalog-desc">{{ entry.description || '' }}</span>
            <span class="catalog-path">{{ entry.skillPath }}</span>
          </label>
        </div>
      </div>

      <p v-else class="dialog-note">
        先解析来源，确认仓库里有哪些技能。未勾选的技能不会被下载。
      </p>

      <!-- 安装进度就显示在弹窗里：页面级的进度条在弹窗背后，用户看不到 -->
      <ProgressStrip />
    </div>

    <template #footer>
      <span class="footer-count">
        <template v-if="catalog">已选 {{ selectedCount }} / {{ catalog.entries.length }}</template>
      </span>
      <UiButton size="small" @click="emit('update:modelValue', false)">
        取消
      </UiButton>
      <UiButton
        size="small"
        type="primary"
        :loading="installing"
        :disabled="!catalog || selectedCount === 0"
        @click="submit"
      >
        安装{{ selectedCount > 0 ? ` ${selectedCount} 个` : '' }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped lang="scss">
.install-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.field-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ref-input {
  width: 140px;
  flex: none;
}

.field-label {
  font-size: 12px;
  color: var(--color-text-secondary);
}

.field-hint {
  font-size: 11px;
  color: var(--color-text-tertiary);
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

  &:disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }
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

.catalog {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
}

.catalog-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.catalog-name {
  font-size: 12px;
  font-weight: 500;
}

.catalog-meta {
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.catalog-warn {
  margin: 0;
  font-size: 11px;
  color: var(--color-warning);
}

.catalog-list {
  display: flex;
  flex-direction: column;
  max-height: 320px;
  overflow-y: auto;
  border: 1px solid var(--color-border-light);
  border-radius: var(--radius-sm);
}

.catalog-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  cursor: pointer;

  & + & {
    border-top: 1px solid var(--color-border-light);
  }
}

.catalog-skill {
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}

.catalog-desc {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.catalog-path {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--color-text-tertiary);
  white-space: nowrap;
}

.toolbar-spacer {
  flex: 1;
}

.footer-count {
  flex: 1;
  font-size: 11px;
  color: var(--color-text-tertiary);
}
</style>
