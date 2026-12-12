<script setup lang="ts">
// 管理文件夹：把一个任意目录作为技能根目录加入扫描（folder 作用域，无锁、技能按未托管处理），
// 也能从列表里移除已添加的文件夹。移除只删登记，不动磁盘目录。
import type { FolderRecord } from '../../../shared/skill-manager'
import { onMounted, ref } from 'vue'
import { toast } from 'vue-sonner'
import { addSkillManagerFolder, listSkillManagerFolders, pickSkillManagerFolderDir, removeSkillManagerFolder } from '../../ipc'
import { useSkillManagerStore } from '../../stores/skillManager'

const store = useSkillManagerStore()
const open = defineModel<boolean>({ required: true })

const folders = ref<FolderRecord[]>([])
const pathInput = ref('')
const busy = ref('')
const error = ref('')

onMounted(() => {
  void load()
})

async function load(): Promise<void> {
  folders.value = await listSkillManagerFolders()
}

async function pickDirectory(): Promise<void> {
  try {
    const picked = await pickSkillManagerFolderDir()
    if (picked) {
      pathInput.value = picked
      await add()
    }
  }
  catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

async function add(): Promise<void> {
  const path = pathInput.value.trim()
  if (!path) return
  busy.value = '*'
  error.value = ''
  try {
    await addSkillManagerFolder(path)
    toast.success('已添加文件夹')
    pathInput.value = ''
    await Promise.all([load(), store.refresh({ silent: true })])
  }
  catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
  finally {
    busy.value = ''
  }
}

async function removeFolder(folder: FolderRecord): Promise<void> {
  busy.value = folder.id
  try {
    await removeSkillManagerFolder(folder.id)
    toast.success('已移除文件夹')
    await Promise.all([load(), store.refresh({ silent: true })])
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
  finally {
    busy.value = ''
  }
}
</script>

<template>
  <UiDialog v-model="open" title="管理文件夹" width="560px">
    <div class="folders-body">
      <p class="hint">
        把任意目录直接作为技能根目录扫描。目录里每个含 SKILL.md 的子目录会以「未托管 · 只读」出现，可预览、收藏、删除与接管。移除只删登记，不动磁盘。
      </p>

      <div v-if="folders.length > 0" class="folder-list">
        <div v-for="folder in folders" :key="folder.id" class="folder-row">
          <div class="folder-main">
            <span class="folder-name">{{ folder.name }}</span>
            <span class="folder-path">{{ folder.path }}</span>
          </div>
          <UiIconButton icon="close" label="移除文件夹" :size="26" :disabled="busy === folder.id" @click="removeFolder(folder)" />
        </div>
      </div>

      <div class="field-row">
        <label class="field-label">目录</label>
        <UiInput v-model="pathInput" class="path-input" placeholder="例如 E:\\work\\skills-pack" :disabled="busy === '*'" @keyup.enter="add" />
        <UiButton size="small" :disabled="busy === '*'" @click="pickDirectory">
          选择目录…
        </UiButton>
        <UiButton size="small" type="primary" :loading="busy === '*'" :disabled="!pathInput.trim()" @click="add">
          添加
        </UiButton>
      </div>
      <p v-if="error" class="error">
        {{ error }}
      </p>
    </div>
    <template #footer>
      <UiButton size="small" @click="open = false">
        完成
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped lang="scss">
.folders-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--color-text-tertiary);
}

.folder-list {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--color-border-light);
  border-radius: var(--radius-sm);
  overflow: hidden;
}

.folder-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;

  & + & {
    border-top: 1px solid var(--color-border-light);
  }
}

.folder-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
}

.folder-name {
  font-size: 12px;
  font-weight: 500;
}

.folder-path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.field-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.field-label {
  flex: none;
  font-size: 12px;
  color: var(--color-text-secondary);
}

.path-input {
  flex: 1;
}

.error {
  margin: 0;
  font-size: 12px;
  color: var(--color-error);
}
</style>
