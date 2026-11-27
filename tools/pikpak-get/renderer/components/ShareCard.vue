<script setup lang="ts">
import type { IconName } from '@renderer/shared/components/ui/icons'
import type { PikpakGetLink, PikpakGetNode, PikpakGetNodeSortKey, PikpakGetTask } from '../../shared/pikpak-get'
import { useCopy } from '@renderer/shared/composables/useClipboard'
import { toast } from 'vue-sonner'
import { groupPikpakNodes, humanPikpakBytes } from '../../shared/pikpak-get'
import { usePikpakGetStore } from '../stores/pikpakGetStore'

const props = defineProps<{ link: PikpakGetLink }>()

const store = usePikpakGetStore()

const expanded = computed(() => store.expandedLinks.includes(props.link.id))
const parse = computed(() => store.parseFor(props.link.id))
/** 这张卡片是否正在解析（含初次解析与重新解析） */
const reparsing = computed(() => store.parsingLinkId === props.link.id)
const allNodes = computed(() => parse.value?.nodes ?? [])
const childrenByParent = computed(() => groupPikpakNodes(allNodes.value, store.sortKey, store.sortDesc))

/** 每个卡片自己的折叠状态 */
const collapsedFolders = ref<string[]>([])

const files = computed(() => allNodes.value.filter(node => !node.isFolder))
const totalCount = computed(() => files.value.length)
const doneCount = computed(() => files.value.filter(node => node.downloaded).length)
const totalBytes = computed(() => files.value.reduce((sum, node) => sum + node.size, 0))
const doneBytes = computed(() => files.value.filter(node => node.downloaded).reduce((sum, node) => sum + node.size, 0))
const progressPercent = computed(() => totalCount.value ? Math.round((doneCount.value / totalCount.value) * 100) : 0)

/** 每个文件夹的递归体积和：其下所有文件（含子文件夹）的 size 累加 */
const folderSizes = computed(() => {
  const sizes = new Map<string, number>()
  const meta = new Map(allNodes.value.map(node => [node.id, node]))
  for (const node of files.value) {
    let parentId = node.parentId
    while (parentId) {
      sizes.set(parentId, (sizes.get(parentId) ?? 0) + node.size)
      parentId = meta.get(parentId)?.parentId ?? ''
    }
  }
  return sizes
})

/** 这张卡片下的活跃任务：排队 / 运行 / 暂停 / 取消中 */
const activeTasks = computed(() => store.tasks.filter(task =>
  task.linkId === props.link.id && ['queued', 'running', 'paused', 'cancelling'].includes(task.status),
))
const runningTask = computed(() => activeTasks.value.find(task => task.status === 'running') ?? null)
const hasRunning = computed(() => activeTasks.value.some(task => task.status === 'queued' || task.status === 'running' || task.status === 'cancelling'))
const hasPaused = computed(() => activeTasks.value.some(task => task.status === 'paused'))

/** 下载中锁定勾选：本卡只要有活跃任务，勾选就不能再改，展示的是「本次下载」记录的文件集 */
const isLocked = computed(() => activeTasks.value.length > 0)

/** 本次下载记录的文件集：取活跃任务的 fileIds（未带 fileIds 的老任务视为未记录） */
const recordedIds = computed<string[]>(() => {
  const active = activeTasks.value.find(task => task.fileIds?.length)
  return active?.fileIds ?? []
})

/** 锁定期间显示的是任务记录的文件集；空闲期间才是可编辑的勾选 */
const effectiveSelectedIds = computed<string[]>(() => {
  if (isLocked.value) return recordedIds.value
  return store.selectedFor(props.link.id)
})

const effectiveSelectedCount = computed(() => effectiveSelectedIds.value.length)
const effectiveSelectedBytes = computed(() => {
  const ids = new Set(effectiveSelectedIds.value)
  return files.value.filter(node => ids.has(node.id)).reduce((sum, node) => sum + node.size, 0)
})

const marks = computed(() => store.downloadMarks)

/** 当前运行任务正在下的文件行 */
function liveFile(task: PikpakGetTask | null) {
  if (!task?.currentFile) return null
  return task.files[task.currentFile] ?? null
}

const liveFileValue = computed(() => liveFile(runningTask.value))

const visibleNodes = computed(() => {
  const result: Array<{ node: PikpakGetNode, depth: number, state: 'running' | 'queued' | null }> = []
  const visit = (parentId: string, depth: number): void => {
    for (const node of childrenByParent.value.get(parentId) ?? []) {
      result.push({ node, depth, state: node.isFolder || node.downloaded ? null : (marks.value.get(node.id) ?? null) })
      if (node.isFolder && !collapsedFolders.value.includes(node.id)) visit(node.id, depth + 1)
    }
  }
  visit('', 0)
  return result
})

const allSelected = computed(() => files.value.length > 0 && files.value.every(node => effectiveSelectedIds.value.includes(node.id)))

function toggleFolder(id: string): void {
  collapsedFolders.value = collapsedFolders.value.includes(id)
    ? collapsedFolders.value.filter(item => item !== id)
    : [...collapsedFolders.value, id]
}

function filesUnderFolder(folderId: string): string[] {
  const result: string[] = []
  const visit = (id: string): void => {
    for (const child of childrenByParent.value.get(id) ?? []) {
      if (child.isFolder) visit(child.id)
      else result.push(child.id)
    }
  }
  visit(folderId)
  return result
}

function folderSelected(folderId: string): boolean {
  const ids = filesUnderFolder(folderId)
  return ids.length > 0 && ids.every(id => effectiveSelectedIds.value.includes(id))
}

function toggleFolderFiles(folderId: string): void {
  if (isLocked.value) return
  store.toggleFiles(props.link.id, filesUnderFolder(folderId))
}

function toggleFile(nodeId: string): void {
  if (isLocked.value) return
  store.toggleFile(props.link.id, nodeId)
}

function toggleAll(): void {
  if (isLocked.value) return
  if (allSelected.value) store.clearSelection(props.link.id)
  else store.selectAllFiles(props.link.id)
}

async function copyName(node: PikpakGetNode): Promise<void> {
  await useCopy(node.name, node.isFolder ? '文件夹名' : '文件名')
}

async function onExpand(): Promise<void> {
  await store.toggleExpand(props.link.id)
}

async function downloadSelected(): Promise<void> {
  try {
    const task = await store.downloadSelected(props.link.id)
    if (!task) {
      toast.warning('请先勾选要下载的文件')
      return
    }
    toast.success('下载任务已提交到引擎')
  } catch (error) {
    toast.error((error as Error).message || '提交任务失败')
  }
}

async function pause(): Promise<void> {
  try {
    for (const task of activeTasks.value) {
      if (task.status !== 'paused') await store.pauseTask(task.id)
    }
    toast.success('已暂停')
  } catch (error) {
    toast.error((error as Error).message || '暂停失败')
  }
}

async function resume(): Promise<void> {
  try {
    for (const task of activeTasks.value) {
      if (task.status === 'paused') await store.resumeTask(task.id)
    }
    toast.success('已继续')
  } catch (error) {
    toast.error((error as Error).message || '继续失败')
  }
}

async function remove(): Promise<void> {
  try {
    await store.deleteLink(props.link.id)
    toast.success('已删除链接')
  } catch (error) {
    toast.error((error as Error).message || '删除失败')
  }
}

// ---- 编辑链接 ----
const editOpen = ref(false)
const editUrl = ref('')
const editTitle = ref('')
const editFolder = ref('')
const editPassCode = ref('')

function openEdit(): void {
  if (isLocked.value) return
  editUrl.value = props.link.url
  editTitle.value = props.link.title
  editFolder.value = props.link.folder
  editPassCode.value = props.link.passCode
  editOpen.value = true
}

async function saveEdit(): Promise<void> {
  const nextUrl = editUrl.value.trim()
  if (!nextUrl) {
    toast.warning('分享链接不能为空')
    return
  }
  try {
    await store.updateLink(props.link.id, {
      url: nextUrl !== props.link.url ? nextUrl : undefined,
      title: editTitle.value.trim(),
      folder: editFolder.value.trim() || props.link.folder,
      passCode: editPassCode.value.trim(),
    })
    editOpen.value = false
    toast.success('已保存修改')
  } catch (error) {
    toast.error((error as Error).message || '保存失败')
  }
}

/** 勾选的文件中「已下载」的 id（低频动作用） */
const selectedDownloadedIds = computed(() => {
  const downloaded = new Set(files.value.filter(node => node.downloaded).map(node => node.id))
  return store.selectedDownloadOrderFor(props.link.id).filter(id => downloaded.has(id))
})

async function reparse(): Promise<void> {
  if (isLocked.value || reparsing.value) return
  // 记录重解析前的文件清单，用于对比增删
  const before = new Set((parse.value?.nodes ?? []).filter(node => !node.isFolder).map(node => node.id))
  try {
    const result = await store.parseLink(props.link.id, true)
    if (!result) return
    const after = new Set(result.nodes.filter(node => !node.isFolder).map(node => node.id))
    const added = [...after].filter(id => !before.has(id))
    const removed = [...before].filter(id => !after.has(id))
    // 有变化才提示，无变化不提示
    if (before.size > 0 && (added.length || removed.length)) {
      const parts: string[] = []
      if (added.length) parts.push(`新增 ${added.length} 个`)
      if (removed.length) parts.push(`删除 ${removed.length} 个`)
      toast.info(`文件列表有变化：${parts.join('，')}`)
    }
  } catch (error) {
    toast.error((error as Error).message || '重新解析失败')
  }
}

async function deleteRecords(): Promise<void> {
  if (!selectedDownloadedIds.value.length) {
    toast.warning('请勾选「已下载」的文件或文件夹')
    return
  }
  try {
    const count = await store.resetRecords(props.link.id, selectedDownloadedIds.value)
    toast.success(`已删除 ${count} 条下载记录`)
    await store.parseLink(props.link.id, true)
  } catch (error) {
    toast.error((error as Error).message || '删除记录失败')
  }
}

async function redownload(): Promise<void> {
  if (!selectedDownloadedIds.value.length) {
    toast.warning('请勾选「已下载」的文件或文件夹')
    return
  }
  try {
    await store.resetRecords(props.link.id, selectedDownloadedIds.value)
    await store.startDownload({ linkId: props.link.id, fileIds: selectedDownloadedIds.value })
    toast.success('已重新提交下载')
  } catch (error) {
    toast.error((error as Error).message || '重新下载失败')
  }
}

const moreItems = computed<Array<{ command: string, label: string, icon: IconName }>>(() => {
  const items: Array<{ command: string, label: string, icon: IconName }> = []
  if (selectedDownloadedIds.value.length) {
    items.push({ command: 'deleteRecords', label: `删除记录（${selectedDownloadedIds.value.length}）`, icon: 'trash' })
    items.push({ command: 'redownload', label: `重新下载（${selectedDownloadedIds.value.length}）`, icon: 'download' })
  }
  return items
})

function onMoreCommand(command: string): void {
  if (command === 'deleteRecords') void deleteRecords()
  else if (command === 'redownload') void redownload()
}

const SORT_OPTIONS: Array<{ label: string, value: PikpakGetNodeSortKey }> = [
  { label: '解析顺序', value: 'default' },
  { label: '文件名', value: 'name' },
  { label: '文件大小', value: 'size' },
  { label: '后缀', value: 'ext' },
]

function onSortChange(value: string): void {
  store.setSortKey(value as PikpakGetNodeSortKey)
}

function formatTime(iso: string | null): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString()
}

function taskStatusLabel(status: string): string {
  const labels: Record<string, string> = { queued: '排队中', running: '下载中', paused: '已暂停', cancelling: '取消中' }
  return labels[status] ?? status
}
</script>

<template>
  <div class="share-card" :class="{ 'is-expanded': expanded }">
    <div class="card-head" @click="onExpand">
      <span class="card-caret">{{ expanded ? '▾' : '▸' }}</span>
      <div class="card-title">
        <div class="card-name">
          {{ link.title || link.url }}
          <UiChip v-if="link.passCode" tone="primary" variant="soft" mono>
            提取码
          </UiChip>
        </div>
        <div class="card-meta mono">
          {{ link.folder }}<template v-if="reparsing">
            · 解析中…
          </template>
          <template v-else-if="parse?.parsedAt">
            · 解析于 {{ formatTime(parse.parsedAt) }}
          </template>
        </div>
      </div>

      <div class="card-actions" @click.stop>
        <UiIconButton
          icon="refresh"
          class="reparse-btn"
          :class="{ 'is-spinning': reparsing }"
          label="重新解析"
          :disabled="isLocked || reparsing"
          @click="reparse"
        />
        <UiIconButton icon="pencil" label="编辑链接" :disabled="isLocked" @click="openEdit" />
        <UiDropdown v-if="expanded && moreItems.length" :items="moreItems" @command="onMoreCommand">
          <template #trigger>
            <UiIconButton icon="more" :size="28" label="更多操作" />
          </template>
        </UiDropdown>
        <UiIconButton v-if="hasPaused && !hasRunning" icon="play" label="继续下载" @click="resume" />
        <UiIconButton v-else-if="hasRunning" icon="pause" label="暂停下载" @click="pause" />
        <UiIconButton icon="trash" label="删除链接" @click="remove" />
      </div>
    </div>

    <div class="card-progress" @click="onExpand">
      <UiProgress :percentage="progressPercent" :show-text="false" />
      <div class="progress-line mono">
        <span>{{ doneCount }}/{{ totalCount }} 个文件</span>
        <span v-if="totalBytes">{{ humanPikpakBytes(doneBytes) }} / {{ humanPikpakBytes(totalBytes) }}</span>
        <span v-if="effectiveSelectedCount" class="selected">已选 {{ effectiveSelectedCount }} · {{ humanPikpakBytes(effectiveSelectedBytes) }}</span>
      </div>
      <div v-if="liveFileValue" class="live-line mono">
        <UiStatusTag pulsing />
        {{ liveFileValue.name }} · {{ humanPikpakBytes(liveFileValue.downloaded) }}/{{ humanPikpakBytes(liveFileValue.size) }}
        <template v-if="liveFileValue.state">
          · {{ liveFileValue.state }}
        </template>
        <template v-if="liveFileValue.speed > 0">
          · {{ humanPikpakBytes(liveFileValue.speed) }}/s
        </template>
      </div>
      <div v-else-if="activeTasks.length" class="live-line mono">
        {{ taskStatusLabel(activeTasks[0].status) }}
      </div>
    </div>

    <div v-if="expanded" class="card-body" @click.stop>
      <div class="tree-toolbar">
        <span class="sort-field">
          <UiSelect :model-value="store.sortKey" :options="SORT_OPTIONS" size="small" @update:model-value="onSortChange" />
        </span>
        <UiButton size="small" :disabled="store.sortKey === 'default'" @click="store.toggleSortDesc()">
          {{ store.sortDesc ? '降序' : '升序' }}
        </UiButton>
        <UiButton size="small" :disabled="isLocked" @click="toggleAll">
          {{ allSelected ? '清空' : '全选' }}
        </UiButton>
        <div class="toolbar-spacer" />
        <UiButton type="primary" size="small" :disabled="!effectiveSelectedCount || isLocked" @click="downloadSelected">
          下载选中{{ effectiveSelectedCount ? `（${effectiveSelectedCount}）` : '' }}
        </UiButton>
      </div>

      <div v-if="!parse" class="tree-empty">
        <UiEmpty text="正在解析这份分享…" />
      </div>
      <div v-else-if="!files.length" class="tree-empty">
        <UiEmpty text="这份分享没有可下载的文件" />
      </div>
      <div v-else class="file-tree">
        <template v-for="{ node, depth, state } in visibleNodes" :key="node.id">
          <div v-if="node.isFolder" class="folder-row" :style="{ paddingLeft: `${depth * 16 + 12}px` }">
            <UiCheckbox :model-value="folderSelected(node.id)" :disabled="isLocked" @update:model-value="toggleFolderFiles(node.id)" />
            <span class="folder-caret" @click="toggleFolder(node.id)">{{ collapsedFolders.includes(node.id) ? '▸' : '▾' }}</span>
            <span class="folder-name mono" @click="toggleFolder(node.id)">{{ node.name }}</span>
            <span v-if="folderSizes.get(node.id)" class="file-size mono">{{ humanPikpakBytes(folderSizes.get(node.id) ?? 0) }}</span>
            <UiIconButton class="row-copy" icon="copy" :size="22" label="复制文件夹名" @click.stop="copyName(node)" />
          </div>
          <div v-else class="file-row" :style="{ paddingLeft: `${depth * 16 + 12}px` }">
            <div class="file-hit" @click="toggleFile(node.id)">
              <span class="hit-check" @click.stop>
                <UiCheckbox :model-value="effectiveSelectedIds.includes(node.id)" :disabled="isLocked" @update:model-value="toggleFile(node.id)" />
              </span>
              <span class="file-path mono">{{ node.name }}</span>
              <span
                v-if="node.downloaded"
                class="downloaded-mark"
                :class="{ 'is-missing': !node.exists }"
                :title="node.exists ? '已下载' : '已下载但文件缺失（可删除记录重新下载）'"
              >{{ node.exists ? '✓' : '!' }}</span>
              <span v-if="state" class="queue-mark" :class="`is-${state}`">
                <UiStatusTag :pulsing="state === 'running'" />
                {{ state === 'running' ? '下载中' : '排队中' }}
              </span>
              <span class="file-size mono">{{ humanPikpakBytes(node.size) }}</span>
            </div>
            <UiIconButton class="row-copy" icon="copy" :size="22" label="复制文件名" @click.stop="copyName(node)" />
          </div>
        </template>
      </div>
    </div>

    <UiDialog v-model="editOpen" title="编辑分享链接" width="640px">
      <div class="edit-form">
        <UiFormField label="分享链接">
          <UiInput v-model="editUrl" input-type="url" placeholder="https://mypikpak.com/s/xxx" />
        </UiFormField>
        <UiFormField label="标题">
          <UiInput v-model="editTitle" placeholder="自定义标题（可选）" />
        </UiFormField>
        <UiFormField label="提取密码">
          <UiInput v-model="editPassCode" placeholder="提取密码（留空清除）" />
        </UiFormField>
        <UiFormField label="归档目录">
          <UiInput v-model="editFolder" placeholder="归档目录" />
        </UiFormField>
      </div>
      <template #footer>
        <UiButton @click="editOpen = false">
          取消
        </UiButton>
        <UiButton type="primary" @click="saveEdit">
          保存
        </UiButton>
      </template>
    </UiDialog>
  </div>
</template>

<style scoped lang="scss">
.share-card {
  border: 1px solid var(--color-border-light);
  border-radius: var(--radius-sm);
  background: var(--color-table);
  overflow: hidden;

  &.is-expanded {
    border-color: color-mix(in srgb, var(--color-primary) 20%, transparent);
  }
}

.card-head {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-sm) var(--spacing-md);
  cursor: pointer;
  user-select: none;

  &:hover {
    background: color-mix(in srgb, var(--color-primary) 7%, transparent);
  }
}

.card-caret {
  flex: none;
  width: 12px;
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
}

.card-title {
  flex: 1;
  min-width: 0;
}

.card-name {
  display: flex;
  align-items: center;
  gap: var(--spacing-xs);
  font-size: var(--font-size-sm);
  color: var(--color-text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-meta {
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 2px;
}

/* 重新解析按钮：解析中旋转 + 禁用，解析后恢复 */
.reparse-btn.is-spinning {
  animation: reparse-spin 0.9s linear infinite;
}

@keyframes reparse-spin {
  from {
    transform: rotate(0deg);
  }

  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .reparse-btn.is-spinning {
    animation: none;
  }
}

.card-progress {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 0 var(--spacing-md) var(--spacing-sm);
  cursor: pointer;
}

.progress-line {
  display: flex;
  gap: var(--spacing-md);
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);

  .selected {
    color: var(--color-primary-strong);
  }
}

.live-line {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-body {
  border-top: 1px solid var(--color-border-light);
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.tree-toolbar {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: 8px 14px;
  border-bottom: 1px solid var(--color-border-light);
}

.sort-field {
  display: inline-flex;
  flex: none;
  width: 104px;
}

.toolbar-spacer {
  flex: 1;
}

.tree-empty {
  padding: var(--spacing-lg);
}

.file-tree {
  max-height: 360px;
  overflow-y: auto;
  padding: var(--spacing-sm) 0;
}

.folder-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding-right: 8px;
  padding-top: var(--spacing-xs);
  padding-bottom: var(--spacing-xs);
  border-radius: var(--radius-sm);
  cursor: pointer;
  user-select: none;

  &:hover {
    background: color-mix(in srgb, var(--color-primary) 7%, transparent);
  }
}

.folder-caret {
  flex: none;
  width: 12px;
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
}

.folder-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-text-primary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
}

.file-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-xs);
  padding-right: 8px;
  padding-top: var(--spacing-xs);
  padding-bottom: var(--spacing-xs);
  border-radius: var(--radius-sm);

  &:hover {
    background: color-mix(in srgb, var(--color-primary) 7%, transparent);
  }
}

.file-hit {
  display: flex;
  flex: 1;
  align-items: center;
  gap: var(--spacing-sm);
  min-width: 0;
  cursor: pointer;
  user-select: none;
}

.hit-check {
  display: inline-flex;
  flex: none;
}

.row-copy {
  flex: none;
  opacity: 0;
  transition: opacity var(--duration-fast) var(--ease-out);
}

.file-row:hover .row-copy,
.file-row:focus-within .row-copy,
.folder-row:hover .row-copy,
.folder-row:focus-within .row-copy {
  opacity: 1;
}

.file-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
}

.downloaded-mark {
  flex: none;
  color: var(--color-success);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);

  &.is-missing {
    color: var(--color-warning);
  }
}

.queue-mark {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 5px;
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
  white-space: nowrap;

  &.is-running {
    color: var(--color-text-secondary);
  }
}

.file-size {
  flex: none;
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
}

.edit-form {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
}

/* 让编辑弹窗里的输入框撑满控件列，整体更宽更长 */
.edit-form :deep(.ui-form-control) {
  width: 100%;
}

.edit-form :deep(.ui-input) {
  width: 100%;
}
</style>
