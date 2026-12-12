<script setup lang="ts">
// 预设与已移除。
//
// 旧实现把「已移除」藏在技能库左栏的一个对话框入口里，而预设页只有清单没有明细；
// DESIGN §15.9 要求两者同屏分段的理由很实在：它们都是「现在没装、但你还想拿回来」的东西。
//
// 应用预设：目标（全局 / 当前项目 / 指定目录）+ 模式（增量 / 精确）+ 逐项勾选 + 精确模式二次确认。
// 旧实现从不传 selectedKeys，所以「逐项勾选」不存在。
import type { Preset, PresetItem, PresetsFile, RemovedSkillView } from '../../../shared/skill-manager'
import { confirm } from '@renderer/shared/feedback'
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { toast } from 'vue-sonner'
import { REMOVED_REASON_LABEL } from '../../../shared/labels'
import { describeOrigin } from '../../../shared/view-model'
import {
  applySkillManagerPreset,
  deleteSkillManagerPreset,
  exportSkillManagerPresets,
  forgetSkillManagerRemoved,
  getSkillManagerPresets,
  importSkillManagerPresets,
  listSkillManagerRemoved,
  reinstallSkillManagerRemoved,
} from '../../ipc'
import { useSkillManagerStore } from '../../stores/skillManager'
import PresetEditDialog from '../dialogs/PresetEditDialog.vue'

const store = useSkillManagerStore()

const presetFile = ref<PresetsFile | null>(null)
const removed = ref<RemovedSkillView[]>([])
const segment = ref<'presets' | 'removed'>('presets')
const loading = ref(false)
const error = ref('')
const busyKey = ref('')

const editOpen = ref(false)
const editing = ref<Preset | null>(null)
const draftItems = ref<PresetItem[]>([])
const draftName = ref('')

const importOpen = ref(false)
const importText = ref('')

const applyOpen = ref(false)
const applyPresetTarget = ref<Preset | null>(null)
const targetKind = ref<'global' | 'project' | 'custom'>('global')
const targetPath = ref('')
const applyMode = ref<'additive' | 'exact'>('additive')
const exactAck = ref(false)
const registerProject = ref(true)
const selectedKeys = ref<Set<string>>(new Set())
const applying = ref(false)

const presets = computed(() => Object.values(presetFile.value?.presets ?? {}).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)))
const projectScope = computed(() => store.scopes.find(item => item.scope.kind === 'project'))
const applyItems = computed(() => applyPresetTarget.value?.items ?? [])

onMounted(async () => {
  // ⋯ 菜单「已移除」深链：?removed=1 直接切到已移除段
  if (useRoute().query.removed === '1') segment.value = 'removed'
  await load()
})

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const [presetResult, removedResult] = await Promise.all([
      getSkillManagerPresets(),
      listSkillManagerRemoved(),
    ])
    presetFile.value = presetResult
    removed.value = removedResult.items
  }
  catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
  finally {
    loading.value = false
  }
}

/** 从当前作用域已装的技能生成草案（排除 forked） */
function openCreate(): void {
  const items: PresetItem[] = store.activeSkills
    .filter(skill => !skill.forked)
    .map(skill => ({
      key: `${skill.origin.sourceType}:${skill.origin.source}${skill.origin.ref ? `@${skill.origin.ref}` : ''}#${skill.origin.skillPath ?? skill.name}`,
      name: skill.name,
      origin: skill.origin,
      installName: skill.dirName,
      enabled: true,
    }))
  const seen = new Set<string>()
  draftItems.value = items.filter((item) => {
    if (seen.has(item.key)) return false
    seen.add(item.key)
    return true
  })
  draftName.value = `${store.activeScope?.scope.label ?? '本机'} 预设`
  editing.value = null
  editOpen.value = true
}

function openEdit(preset: Preset): void {
  editing.value = preset
  editOpen.value = true
}

async function removePreset(preset: Preset): Promise<void> {
  try {
    await confirm(`删除预设「${preset.name}」？已安装的技能不受影响。`, '删除预设', {
      confirmButtonText: '删除',
      type: 'warning',
    })
  }
  catch {
    return
  }
  try {
    presetFile.value = await deleteSkillManagerPreset(preset.id)
    toast.success('已删除预设')
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
}

function openApply(preset: Preset): void {
  applyPresetTarget.value = preset
  targetKind.value = preset.defaultTarget.kind
  targetPath.value = preset.defaultTarget.path ?? ''
  applyMode.value = preset.applyMode
  exactAck.value = false
  registerProject.value = true
  selectedKeys.value = new Set(preset.items.filter(item => item.enabled !== false).map(item => item.key))
  applyOpen.value = true
}

function toggleKey(key: string): void {
  const next = new Set(selectedKeys.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  selectedKeys.value = next
}

async function submitApply(): Promise<void> {
  const preset = applyPresetTarget.value
  if (!preset) return
  if (targetKind.value !== 'global' && !targetPath.value.trim() && !projectScope.value) {
    toast.error('请填写目标目录')
    return
  }
  if (applyMode.value === 'exact' && !exactAck.value) {
    toast.error('精确模式会移除预设之外的技能，请先确认')
    return
  }
  applying.value = true
  try {
    const result = await applySkillManagerPreset({
      presetId: preset.id,
      target: {
        kind: targetKind.value,
        scopeId: targetKind.value === 'project' ? projectScope.value?.scope.id : undefined,
        path: targetKind.value === 'custom' ? targetPath.value.trim() : undefined,
      },
      mode: applyMode.value,
      selectedKeys: [...selectedKeys.value],
      registerProject: targetKind.value === 'custom' ? registerProject.value : undefined,
    })
    const parts = [
      result.installed.length > 0 ? `安装 ${result.installed.length}` : '',
      result.updated.length > 0 ? `更新 ${result.updated.length}` : '',
      result.removed.length > 0 ? `移除 ${result.removed.length}` : '',
      result.unavailable.length > 0 ? `不可用 ${result.unavailable.length}` : '',
    ].filter(Boolean)
    if (result.status === 'conflict') toast.warning('有冲突项未处理，其余已应用')
    else toast.success(parts.length > 0 ? `已应用：${parts.join(' · ')}` : '没有需要变更的技能')
    if (result.warnings.length > 0) toast.warning(result.warnings.join('；'))
    applyOpen.value = false
    await Promise.all([load(), store.refresh({ silent: true })])
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
  finally {
    applying.value = false
  }
}

async function exportPresets(): Promise<void> {
  try {
    const result = await exportSkillManagerPresets()
    await navigator.clipboard.writeText(result.raw)
    toast.success(`已复制 ${result.count} 个预设到剪贴板`)
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
}

async function submitImport(): Promise<void> {
  if (!importText.value.trim()) return
  try {
    presetFile.value = await importSkillManagerPresets(importText.value.trim())
    importOpen.value = false
    importText.value = ''
    toast.success('已导入预设（不会自动应用）')
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
}

async function reinstall(item: RemovedSkillView): Promise<void> {
  busyKey.value = `${item.scopeId}:${item.name}`
  try {
    const result = await reinstallSkillManagerRemoved(item.scopeId, item.name)
    if (result.status === 'conflict') toast.error(result.conflicts.map(c => c.message).join('；'))
    else toast.success(`已重新安装 ${item.name}`)
    await load()
    await store.refresh({ silent: true })
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
  finally {
    busyKey.value = ''
  }
}

async function forget(item: RemovedSkillView): Promise<void> {
  try {
    await confirm(`遗忘「${item.name}」的记录？只删除本地追踪信息，不动目录或回收站。`, '遗忘已移除技能', {
      confirmButtonText: '遗忘',
      type: 'warning',
    })
  }
  catch {
    return
  }
  try {
    await forgetSkillManagerRemoved(item.scopeId, item.name)
    await load()
    toast.success('已遗忘')
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
}
</script>

<template>
  <div class="presets-view">
    <div class="view-toolbar">
      <div class="seg-row" role="group" aria-label="预设与已移除">
        <button
          type="button"
          class="seg-btn"
          :class="{ 'is-active': segment === 'presets' }"
          :aria-pressed="segment === 'presets'"
          @click="segment = 'presets'"
        >
          预设 {{ presets.length }}
        </button>
        <button
          type="button"
          class="seg-btn"
          :class="{ 'is-active': segment === 'removed' }"
          :aria-pressed="segment === 'removed'"
          @click="segment = 'removed'"
        >
          已移除 {{ removed.length }}
        </button>
      </div>
      <span class="toolbar-spacer" />
      <UiButton size="small" :disabled="loading" @click="exportPresets">
        导出
      </UiButton>
      <UiButton size="small" @click="importOpen = true">
        导入
      </UiButton>
      <UiButton v-if="segment === 'presets'" type="primary" size="small" @click="openCreate">
        新建预设
      </UiButton>
    </div>

    <div class="view-body">
      <p v-if="error" class="dialog-error">
        {{ error }}
      </p>

      <template v-if="segment === 'presets'">
        <UiEmpty
          v-if="presets.length === 0 && !loading"
          center
          icon="layers"
          title="还没有预设"
          text="预设是一份「想要哪些技能」的清单，可从当前作用域生成，也可粘贴 JSON 导入。"
        />
        <div v-else class="row-list">
          <div v-for="preset in presets" :key="preset.id" class="list-row">
            <div class="row-main">
              <span class="row-name">{{ preset.name }}</span>
              <UiChip :tone="preset.applyMode === 'exact' ? 'warning' : 'neutral'" variant="outline">
                {{ preset.applyMode === 'exact' ? '精确' : '增量' }}
              </UiChip>
              <span class="row-meta">{{ preset.items.length }} 项</span>
              <span v-if="preset.lastAppliedAt" class="row-meta">
                上次应用 {{ new Date(preset.lastAppliedAt).toLocaleDateString('zh-CN') }}
              </span>
            </div>
            <span class="row-desc">{{ preset.description || '无说明' }}</span>
            <span class="toolbar-spacer" />
            <div class="row-actions">
              <UiButton size="small" type="primary" @click="openApply(preset)">
                应用预设
              </UiButton>
              <UiButton size="small" @click="openEdit(preset)">
                编辑
              </UiButton>
              <UiIconButton icon="trash" label="删除预设" :size="26" @click="removePreset(preset)" />
            </div>
          </div>
        </div>
      </template>

      <template v-else>
        <UiEmpty
          v-if="removed.length === 0 && !loading"
          center
          icon="history"
          title="没有已移除的记录"
          text="卸载、上游删除或外部删除的技能会保留来源记录，之后还能按来源重装。"
        />
        <div v-else class="row-list">
          <div v-for="item in removed" :key="`${item.scopeId}:${item.name}`" class="list-row">
            <div class="row-main">
              <span class="row-name">{{ item.name }}</span>
              <UiChip tone="warning" variant="outline">
                {{ REMOVED_REASON_LABEL[item.removedReason] }}
              </UiChip>
              <span class="row-meta">{{ item.removedAt.slice(0, 10) }}</span>
            </div>
            <span class="row-desc">{{ describeOrigin(item.origin) }}</span>
            <span class="toolbar-spacer" />
            <div class="row-actions">
              <UiButton
                size="small"
                :loading="busyKey === `${item.scopeId}:${item.name}`"
                :disabled="!item.origin.source"
                @click="reinstall(item)"
              >
                重新安装
              </UiButton>
              <UiButton size="small" text @click="forget(item)">
                遗忘
              </UiButton>
            </div>
          </div>
        </div>
      </template>
    </div>

    <PresetEditDialog
      v-model="editOpen"
      :preset="editing"
      :draft-items="draftItems"
      :draft-name="draftName"
      @saved="load"
    />

    <UiDialog v-model="applyOpen" title="应用预设" width="620px">
      <div class="apply-body">
        <div class="field">
          <span class="field-label">应用目标</span>
          <div class="seg-row">
            <button type="button" class="seg-btn" :class="{ 'is-active': targetKind === 'global' }" @click="targetKind = 'global'">
              全局
            </button>
            <button
              type="button"
              class="seg-btn"
              :class="{ 'is-active': targetKind === 'project' }"
              :disabled="!projectScope"
              @click="targetKind = 'project'"
            >
              当前项目
            </button>
            <button type="button" class="seg-btn" :class="{ 'is-active': targetKind === 'custom' }" @click="targetKind = 'custom'">
              指定目录
            </button>
          </div>
        </div>

        <div v-if="targetKind === 'custom'" class="field">
          <span class="field-label">目标目录（技能会装到 &lt;目录&gt;/.agents/skills）</span>
          <UiInput v-model="targetPath" placeholder="例如 E:\\work\\some-project" />
          <label class="ack-row">
            <UiCheckbox v-model="registerProject" />
            <span>成功后登记为项目</span>
          </label>
        </div>

        <div class="field">
          <span class="field-label">模式</span>
          <div class="seg-row">
            <button type="button" class="seg-btn" :class="{ 'is-active': applyMode === 'additive' }" @click="applyMode = 'additive'">
              增量（保留目标里多出来的技能）
            </button>
            <button type="button" class="seg-btn" :class="{ 'is-active': applyMode === 'exact' }" @click="applyMode = 'exact'">
              精确（移除不在预设里的技能）
            </button>
          </div>
        </div>

        <label v-if="applyMode === 'exact'" class="ack-row">
          <UiCheckbox v-model="exactAck" />
          <span>我明白：精确模式会把预设之外的技能移入回收站</span>
        </label>

        <div class="field">
          <span class="field-label">包含的技能（已选 {{ selectedKeys.size }} / {{ applyItems.length }}）</span>
          <div class="items-list">
            <label v-for="item in applyItems" :key="item.key" class="items-row">
              <UiCheckbox
                :model-value="selectedKeys.has(item.key)"
                @update:model-value="toggleKey(item.key)"
              />
              <span class="item-name">{{ item.name }}</span>
              <span class="item-source">{{ item.origin.source }}</span>
            </label>
          </div>
        </div>
      </div>

      <template #footer>
        <UiButton size="small" @click="applyOpen = false">
          取消
        </UiButton>
        <UiButton
          size="small"
          type="primary"
          :loading="applying"
          :disabled="selectedKeys.size === 0"
          @click="submitApply"
        >
          应用 {{ selectedKeys.size }} 项
        </UiButton>
      </template>
    </UiDialog>

    <UiDialog v-model="importOpen" title="导入预设 JSON" width="620px">
      <div class="apply-body">
        <p class="row-desc">
          粘贴导出的 JSON。导入只新增/覆盖预设，不会自动安装任何技能。
        </p>
        <UiCodeArea v-model="importText" :rows="12" placeholder="{ &quot;version&quot;: 1, &quot;presets&quot;: { … } }" />
      </div>
      <template #footer>
        <UiButton size="small" @click="importOpen = false">
          取消
        </UiButton>
        <UiButton size="small" type="primary" :disabled="!importText.trim()" @click="submitImport">
          导入
        </UiButton>
      </template>
    </UiDialog>
  </div>
</template>

<style scoped lang="scss">
.presets-view {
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
}

.toolbar-spacer {
  flex: 1;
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

  &:disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }
}

.view-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 8px 16px 16px;
  border-top: 1px solid var(--color-border-light);
}

.row-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.list-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  border-radius: var(--radius-sm);

  &:hover {
    background: var(--color-fill);
  }
}

.row-main {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.row-name {
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}

.row-meta {
  font-size: 11px;
  color: var(--color-text-tertiary);
  white-space: nowrap;
}

.row-desc {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.row-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}

.apply-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field-label {
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.ack-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  color: var(--color-text-secondary);
}

.items-list {
  display: flex;
  flex-direction: column;
  max-height: 220px;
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

.dialog-error {
  margin: 0;
  font-size: 12px;
  color: var(--color-error);
}
</style>
