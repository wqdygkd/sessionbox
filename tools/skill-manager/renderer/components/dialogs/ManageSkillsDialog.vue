<script setup lang="ts">
// 仓库技能面板：**列出全部、自动勾选已选、改选后一次确认**。
//
// 旧实现的「管理技能」其实是安装对话框换了个入口：它只传 names，取消勾选只表示「这次少装」，
// 永远不会卸载。这里改成真正的成员关系编辑：
//   勾选集合 → previewSelection 生成合并计划（install / update / remove）→ applySelection 一次事务执行。
// 预览走同一个计划器，所以「将安装 X · 更新 Y · 移除 Z」与最终执行的动作完全一致。
import type { PlanAction, RepoCatalog, UpdatePlan } from '../../../shared/skill-manager'
import { confirm } from '@renderer/shared/feedback'
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { planActionMeta } from '../../../shared/labels'
import {
  applySkillSelection,
  getRepoCatalog,
  previewSkillSelection,
} from '../../ipc'
import { useSkillManagerStore } from '../../stores/skillManager'

const props = defineProps<{
  modelValue: boolean
  scopeId: string
  groupKey: string
  groupName: string
  /** 当前已选（= 组内已装技能名） */
  selectedNames: string[]
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  'applied': []
}>()

const store = useSkillManagerStore()

const loading = ref(false)
const error = ref('')
const catalog = ref<RepoCatalog | null>(null)
const selected = ref<Set<string>>(new Set())
const plan = ref<UpdatePlan | null>(null)
const previewing = ref(false)
const applying = ref(false)
const query = ref('')
let previewTimer: number | undefined

const entries = computed(() => {
  const list = catalog.value?.entries ?? []
  const q = query.value.trim().toLowerCase()
  if (!q) return list
  return list.filter(entry => entry.name.toLowerCase().includes(q) || (entry.description ?? '').toLowerCase().includes(q))
})

/** 面板里每个技能当前的本地状态（来自 repo-catalog 的 localState） */
function localLabel(state: string | undefined): string {
  if (!state) return '未安装'
  const map: Record<string, string> = {
    'ok': '已安装',
    'update-available': '已安装 · 可更新',
    'disabled': '已禁用',
    'missing': '已选 · 缺目录',
    'orphan': '未托管',
    'invalid': '异常',
    'removed-upstream': '已选 · 上游已删',
    'linked': '链接',
  }
  return map[state] ?? state
}

/**
 * 面板里「应用更改」只执行这些动作：勾上的安装/更新，取消勾选的移除。
 *
 * 刻意排除 `add`：它表示「远端有、但你没勾」，按成员关系语义不该被安装。
 * （`labels.ts` 里 `add` 是 executable，那是给更新计划用的；面板不能直接照抄，
 *  否则仓库里只要有一个未安装技能，按钮就亮着，点下去会把没勾的全装上。）
 */
const APPLICABLE_ACTIONS = new Set<PlanAction>(['install', 'update', 'move', 'reinstall', 'remove'])

function isApplicable(action: PlanAction): boolean {
  return APPLICABLE_ACTIONS.has(action)
}

const changeSummary = computed(() => {
  if (!plan.value) return null
  const items = plan.value.items.filter(item => isApplicable(item.action))
  const counts = new Map<PlanAction, number>()
  for (const item of items) counts.set(item.action, (counts.get(item.action) ?? 0) + 1)
  return { total: items.length, counts: [...counts.entries()] }
})

watch(() => props.modelValue, async (open) => {
  if (open) await load()
})

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  plan.value = null
  query.value = ''
  try {
    const result = await getRepoCatalog(props.scopeId, props.groupKey)
    catalog.value = result
    selected.value = new Set(props.selectedNames)
    // 打开就先算一次：勾选没变也可能有 update（远端更新了），
    // 不该逼用户先随便勾一下再取消才能点「应用更改」。
    // 这一步用的是 repo-catalog 刚解析好的 catalog，不再打远端。
    void runPreview()
  }
  catch (reason) {
    catalog.value = null
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
  finally {
    loading.value = false
  }
}

function toggle(name: string): void {
  const next = new Set(selected.value)
  if (next.has(name)) next.delete(name)
  else next.add(name)
  selected.value = next
  schedulePreview()
}

function selectAll(value: boolean): void {
  selected.value = value ? new Set(entries.value.map(entry => entry.name)) : new Set()
  schedulePreview()
}

/** 停顿 350ms 再算计划：勾选会连点，每次往返后端太重 */
function schedulePreview(): void {
  if (previewTimer) window.clearTimeout(previewTimer)
  previewTimer = window.setTimeout(() => {
    void runPreview()
  }, 350)
}

async function runPreview(): Promise<void> {
  if (!props.groupKey) return
  previewing.value = true
  try {
    plan.value = await previewSkillSelection({
      scopeId: props.scopeId,
      groupKey: props.groupKey,
      selectedNames: [...selected.value],
    })
  }
  catch (reason) {
    plan.value = null
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
  finally {
    previewing.value = false
  }
}

async function apply(): Promise<void> {
  if (!plan.value) return
  const names = plan.value.items.filter(item => isApplicable(item.action)).map(item => item.name)
  if (names.length === 0) {
    toast.info('没有需要变更的技能')
    return
  }
  const removals = plan.value.items.filter(item => item.action === 'remove').length
  if (removals > 0) {
    try {
      await confirm(
        `将移除 ${removals} 个技能（目录移入回收站，并从锁移除），同时应用其它改动。`,
        '应用改选',
        { confirmButtonText: '应用', type: 'warning' },
      )
    }
    catch {
      return
    }
  }
  applying.value = true
  error.value = ''
  try {
    const result = await applySkillSelection({ planId: plan.value.id, names })
    toast.success(`已应用：更新 ${result.updated.length} · 移除 ${result.removed.length}`)
    if (result.warnings.length > 0) toast.warning(result.warnings.join('；'))
    emit('applied')
    emit('update:modelValue', false)
    await store.refresh({ silent: true })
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
    :title="`管理 ${props.groupName} 的技能`"
    width="680px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="manage-body">
      <div class="manage-head">
        <UiSearchInput v-model="query" variant="box" width="220px" placeholder="搜索技能" clearable />
        <UiButton size="small" text @click="selectAll(true)">
          全选
        </UiButton>
        <UiButton size="small" text @click="selectAll(false)">
          全不选
        </UiButton>
        <span class="toolbar-spacer" />
        <span class="manage-meta">已选 {{ selected.size }} / {{ catalog?.entries.length ?? 0 }}</span>
      </div>

      <p v-if="error" class="dialog-error">
        {{ error }}
      </p>
      <p v-else-if="loading" class="cell-muted">
        正在读取仓库技能…（首次需要克隆仓库，可能稍慢）
      </p>

      <div v-else-if="entries.length > 0" class="entry-list">
        <label v-for="entry in entries" :key="entry.skillPath" class="entry-row">
          <UiCheckbox
            :model-value="selected.has(entry.name)"
            :disabled="applying"
            @update:model-value="toggle(entry.name)"
          />
          <span class="entry-name">{{ entry.name }}</span>
          <UiChip
            :tone="entry.localState === 'update-available' ? 'primary' : 'neutral'"
            variant="outline"
          >
            {{ localLabel(entry.localState) }}
          </UiChip>
          <span class="entry-desc">{{ entry.description || '' }}</span>
          <span class="entry-path">{{ entry.skillPath }}</span>
        </label>
      </div>

      <p v-else class="cell-muted">
        这个仓库没有可管理的技能。
      </p>

      <div class="manage-summary">
        <template v-if="changeSummary">
          <span class="cell-muted" :class="{ 'is-stale': previewing }">将变更 {{ changeSummary.total }} 项</span>
          <UiChip
            v-for="[action, count] in changeSummary.counts"
            :key="action"
            :tone="planActionMeta(action).tone"
            variant="soft"
            :class="{ 'is-stale': previewing }"
          >
            {{ planActionMeta(action).label }} {{ count }}
          </UiChip>
          <span v-if="previewing" class="summary-pending">计算中…</span>
        </template>
        <template v-else-if="previewing">
          <span class="cell-muted">正在计算改动…</span>
        </template>
        <span v-else class="cell-muted">
          改勾选会自动重算改动。
        </span>
      </div>

      <p class="manage-note">
        勾选是「这个仓库要装哪些技能」：新勾的会安装，取消勾选的会**移入回收站**（可恢复）。
        只想跳过本次更新请用「更新」页的计划对话框。
      </p>
    </div>

    <template #footer>
      <UiButton size="small" @click="emit('update:modelValue', false)">
        取消
      </UiButton>
      <UiButton
        size="small"
        type="primary"
        :loading="applying"
        :disabled="!plan || (changeSummary?.total ?? 0) === 0"
        @click="apply"
      >
        应用更改{{ changeSummary ? `（${changeSummary.total}）` : '' }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped lang="scss">
.manage-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 240px;
}

.manage-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.toolbar-spacer {
  flex: 1;
}

.manage-meta {
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.entry-list {
  display: flex;
  flex-direction: column;
  max-height: 340px;
  overflow-y: auto;
  border: 1px solid var(--color-border-light);
  border-radius: var(--radius-sm);
}

.entry-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  cursor: pointer;

  & + & {
    border-top: 1px solid var(--color-border-light);
  }
}

.entry-name {
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}

.entry-desc {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.entry-path {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--color-text-tertiary);
  white-space: nowrap;
}

.manage-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-height: 22px;
}

/* 重算时旧计数变淡而不是消失：底部不闪、不跳高度 */
.is-stale {
  opacity: 0.45;
  transition: opacity 0.15s ease;
}

.summary-pending {
  font-size: 11px;
  color: var(--color-text-tertiary);
}

@media (prefers-reduced-motion: reduce) {
  .is-stale {
    transition: none;
  }
}

.manage-note {
  margin: 0;
  font-size: 11px;
  line-height: 1.7;
  color: var(--color-text-tertiary);
}

.cell-muted {
  margin: 0;
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.dialog-error {
  margin: 0;
  font-size: 12px;
  color: var(--color-error);
}
</style>
