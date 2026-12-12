<script setup lang="ts">
// 更新 = 对比：**远端有哪些**、**本地装了哪些**、**差在哪**。
// 一张表列完，勾选要执行的行即可。
import type { ApplyPlanResult, PlanItem, UpdatePlan } from '../../../shared/skill-manager'
import { computed, ref } from 'vue'
import { toast } from 'vue-sonner'
import { planActionMeta } from '../../../shared/labels'
import { applySkillManagerPlan, undoSkillManagerPlan } from '../../ipc'
import { useSkillManagerStore } from '../../stores/skillManager'

const props = defineProps<{
  modelValue: boolean
  plan: UpdatePlan | null
  scopeId: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  'applied': [result: ApplyPlanResult]
}>()

const store = useSkillManagerStore()

const selected = ref<Set<string>>(new Set())
const applying = ref(false)
const error = ref('')
const result = ref<ApplyPlanResult | null>(null)

const items = computed(() => props.plan?.items ?? [])

/** 本地是否存在：remove/rename 之外都是本地有；add 是本地没有 */
function inLocal(item: PlanItem): boolean {
  return item.action !== 'add'
}

/** 远端是否存在：remove 说明远端没了 */
function inRemote(item: PlanItem): boolean {
  return item.action !== 'remove'
}

const counts = computed(() => ({
  remote: props.plan?.remoteTotal ?? 0,
  local: props.plan?.localTotal ?? 0,
  same: items.value.filter(item => item.action === 'skip').length,
  changed: items.value.filter(item => item.action === 'update' || item.action === 'move' || item.action === 'reinstall').length,
  onlyRemote: items.value.filter(item => item.action === 'add' || item.action === 'install').length,
  onlyLocal: items.value.filter(item => item.action === 'remove').length,
  blocked: items.value.filter(item => item.action === 'conflict' || item.action === 'ambiguous' || item.action === 'unknown').length,
}))

function resetSelection(): void {
  selected.value = new Set(
    items.value
      .filter(item => planActionMeta(item.action).executable && item.selectedByDefault)
      .map(item => item.name),
  )
  result.value = null
  error.value = ''
}

function onOpenChange(open: boolean): void {
  if (open) resetSelection()
  emit('update:modelValue', open)
}

function toggle(name: string): void {
  const next = new Set(selected.value)
  if (next.has(name)) next.delete(name)
  else next.add(name)
  selected.value = next
}

async function apply(): Promise<void> {
  if (!props.plan || selected.value.size === 0) return
  applying.value = true
  error.value = ''
  try {
    const applied = await applySkillManagerPlan({ planId: props.plan.id, names: [...selected.value] })
    result.value = applied
    toast.success(`已更新 ${applied.updated.length} 个、删除 ${applied.removed.length} 个`)
    if (applied.warnings.length > 0) toast.warning(applied.warnings.join('；'))
    emit('applied', applied)
    await store.refresh({ silent: true })
  }
  catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
  finally {
    applying.value = false
  }
}

async function undo(): Promise<void> {
  applying.value = true
  error.value = ''
  try {
    const undone = await undoSkillManagerPlan({ scopeId: props.scopeId })
    toast.success(`已撤销，恢复 ${undone.restored.length} 个技能`)
    result.value = null
    await store.refresh({ silent: true })
    emit('update:modelValue', false)
  }
  catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
  finally {
    applying.value = false
  }
}
</script>

<template>
  <UiDialog
    :model-value="props.modelValue"
    :title="`对比：${plan?.groupKey.split('|').at(-1) ?? ''}`"
    width="720px"
    @update:model-value="onOpenChange"
  >
    <div class="diff-body">
      <template v-if="plan">
        <p class="diff-line">
          远端 {{ counts.remote }} 个 · 本地 {{ counts.local }} 个 ·
          <span class="is-changed">变更 {{ counts.changed }}</span> ·
          <span class="is-new">仅远端 {{ counts.onlyRemote }}</span> ·
          <span class="is-gone">仅本地 {{ counts.onlyLocal }}</span> ·
          相同 {{ counts.same }}
          <template v-if="counts.blocked > 0">
            · <span class="is-gone">需处理 {{ counts.blocked }}</span>
          </template>
        </p>

        <div class="diff-list">
          <div class="diff-head">
            <span />
            <span>技能</span>
            <span>远端</span>
            <span>本地</span>
            <span>差异</span>
          </div>

          <label v-for="item in items" :key="item.name" class="diff-row">
            <span class="col-check">
              <UiCheckbox
                v-if="planActionMeta(item.action).executable"
                :model-value="selected.has(item.name)"
                :disabled="applying"
                @update:model-value="toggle(item.name)"
              />
            </span>
            <span class="col-name">
              {{ item.name }}
              <span v-if="item.toPath && item.action === 'move'" class="col-sub">→ {{ item.toPath }}</span>
            </span>
            <span class="col-flag" :class="{ 'is-on': inRemote(item) }">
              {{ inRemote(item) ? '有' : '—' }}
            </span>
            <span class="col-flag" :class="{ 'is-on': inLocal(item) }">
              {{ inLocal(item) ? '已装' : '—' }}
            </span>
            <span class="col-diff">
              <UiChip :tone="planActionMeta(item.action).tone" variant="soft">
                {{ planActionMeta(item.action).label }}
              </UiChip>
              <span v-if="item.localModified" class="col-note">本地已改</span>
            </span>
          </label>
        </div>

        <p class="diff-note">
          勾选 = 执行。未勾选的行不动。「仅远端」勾上就安装；「仅本地」勾上就移入回收站（可恢复）。
        </p>

        <p v-if="error" class="dialog-error">
          {{ error }}
        </p>
        <p v-if="result" class="diff-result">
          已更新 {{ result.updated.length }} 个、删除 {{ result.removed.length }} 个。
        </p>
      </template>

      <p v-else class="diff-note">
        还没有对比结果。
      </p>
    </div>

    <template #footer>
      <UiButton size="small" @click="emit('update:modelValue', false)">
        关闭
      </UiButton>
      <span class="spacer" />
      <UiButton v-if="result" size="small" :loading="applying" @click="undo">
        撤销本次
      </UiButton>
      <UiButton
        size="small"
        type="primary"
        :loading="applying"
        :disabled="!plan || selected.size === 0"
        @click="apply"
      >
        执行{{ selected.size > 0 ? ` ${selected.size} 项` : '' }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped lang="scss">
.diff-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 180px;
}

.diff-line {
  margin: 0;
  font-size: 12px;
  color: var(--color-text-secondary);
}

.is-changed {
  color: var(--color-primary);
}

.is-new {
  color: var(--color-info);
}

.is-gone {
  color: var(--color-warning);
}

.diff-list {
  display: flex;
  flex-direction: column;
  max-height: 400px;
  overflow-y: auto;
  border: 1px solid var(--color-border-light);
  border-radius: var(--radius-sm);
}

.diff-head,
.diff-row {
  display: grid;
  grid-template-columns: 28px minmax(180px, 1fr) 56px 64px 132px;
  align-items: center;
  gap: 8px;
  padding: 5px 10px;
}

.diff-head {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--color-well);
  font-size: 11px;
  color: var(--color-text-tertiary);
  border-bottom: 1px solid var(--color-border-light);
}

.diff-row {
  font-size: 12px;

  & + & {
    border-top: 1px solid var(--color-border-light);
  }
}

.col-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.col-sub {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--color-text-tertiary);
}

.col-flag {
  font-size: 11px;
  color: var(--color-text-tertiary);

  &.is-on {
    color: var(--color-text-secondary);
  }
}

.col-diff {
  display: flex;
  align-items: center;
  gap: 6px;
}

.col-note {
  font-size: 10px;
  color: var(--color-warning);
}

.diff-note {
  margin: 0;
  font-size: 11px;
  line-height: 1.6;
  color: var(--color-text-tertiary);
}

.diff-result {
  margin: 0;
  font-size: 12px;
  color: var(--color-success);
}

.spacer {
  flex: 1;
}

.dialog-error {
  margin: 0;
  font-size: 12px;
  color: var(--color-error);
}
</style>
