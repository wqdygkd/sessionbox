<script setup lang="ts">
// 项目：登记 / 重扫 / 忘记。
//
// 只做登记表本身（PROJECTS_* 通道）。项目的锁与目录统计在技能库里按作用域展示，
// 这里不再重复铺一份数字——旧实现两处各写一遍，日期格式还不一样。
import type { ProjectRecord } from '../../../shared/skill-manager'
import { confirm } from '@renderer/shared/feedback'
import { onMounted, ref } from 'vue'
import { toast } from 'vue-sonner'
import { addSkillManagerProject, listSkillManagerProjects, pickSkillManagerProjectDir, removeSkillManagerProject, rescanSkillManagerProject } from '../../ipc'
import { useSkillManagerStore } from '../../stores/skillManager'

const store = useSkillManagerStore()

const projects = ref<ProjectRecord[]>([])
const pathInput = ref('')
const loading = ref(false)
const busy = ref('')
const error = ref('')

onMounted(async () => {
  await load()
})

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    projects.value = await listSkillManagerProjects()
  }
  catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
  finally {
    loading.value = false
  }
}

/** 主路径：系统目录选择器；手输作为兜底（保留原输入框） */
async function pickDirectory(): Promise<void> {
  try {
    const picked = await pickSkillManagerProjectDir()
    if (!picked) return
    pathInput.value = picked
    await add()
  }
  catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

async function add(): Promise<void> {
  const path = pathInput.value.trim()
  if (!path) return
  busy.value = '*'
  try {
    await addSkillManagerProject(path)
    pathInput.value = ''
    toast.success('已登记项目')
    await Promise.all([load(), store.refresh({ silent: true })])
  }
  catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
  finally {
    busy.value = ''
  }
}

async function rescan(project: ProjectRecord): Promise<void> {
  busy.value = project.id
  try {
    const updated = await rescanSkillManagerProject(project.id)
    projects.value = projects.value.map(item => (item.id === updated.id ? updated : item))
    toast.success('已重新扫描')
    await store.refresh({ silent: true })
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
  finally {
    busy.value = ''
  }
}

async function forget(project: ProjectRecord): Promise<void> {
  try {
    await confirm(`忘记「${project.name}」？只删除登记，不动磁盘上的技能与锁文件。`, '忘记项目', {
      confirmButtonText: '忘记',
      type: 'warning',
    })
  }
  catch {
    return
  }
  busy.value = project.id
  try {
    await removeSkillManagerProject(project.id)
    await Promise.all([load(), store.refresh({ silent: true })])
    toast.success('已忘记项目')
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
  finally {
    busy.value = ''
  }
}

function scopeOf(projectId: string) {
  return store.scopes.find(item => item.scope.id === `project:${projectId}`)?.summary
}
</script>

<template>
  <div class="projects-view">
    <div class="view-toolbar">
      <UiButton type="primary" size="small" :loading="busy === '*'" @click="pickDirectory">
        选择目录…
      </UiButton>
      <span class="toolbar-hint">或手输路径</span>
      <UiInput
        v-model="pathInput"
        class="path-input"
        placeholder="项目根目录，例如 E:\\work\\some-project"
        :disabled="busy === '*'"
        @keyup.enter="add"
      />
      <UiButton size="small" :loading="busy === '*'" :disabled="!pathInput.trim()" @click="add">
        添加
      </UiButton>
      <span class="toolbar-spacer" />
      <UiButton size="small" :disabled="loading" @click="load">
        刷新
      </UiButton>
    </div>

    <div class="view-body">
      <p v-if="error" class="dialog-error">
        {{ error }}
      </p>

      <UiEmpty
        v-if="projects.length === 0 && !loading"
        center
        icon="home"
        title="还没有登记项目"
        text="登记后，该项目的 .agents/skills 与 skills-lock.json 会一起纳入技能库。"
      />

      <div v-else class="project-list">
        <div v-for="project in projects" :key="project.id" class="project-card">
          <div class="project-main">
            <span class="project-name">{{ project.name }}</span>
            <span class="project-path">{{ project.path }}</span>
            <span class="project-meta">
              登记于 {{ new Date(project.addedAt).toLocaleDateString('zh-CN') }}
              · {{ project.lastScanAt ? `上次扫描 ${new Date(project.lastScanAt).toLocaleDateString('zh-CN')}` : '尚未扫描' }}
              <template v-if="scopeOf(project.id)"> · {{ scopeOf(project.id)?.total }} 个技能</template>
            </span>
          </div>
          <div class="project-actions">
            <UiButton size="small" :loading="busy === project.id" @click="rescan(project)">
              重新扫描
            </UiButton>
            <UiButton size="small" text :disabled="busy === project.id" @click="forget(project)">
              忘记
            </UiButton>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.projects-view {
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

.path-input {
  width: 320px;
}

.toolbar-hint {
  font-size: 11px;
  color: var(--color-text-tertiary);
  white-space: nowrap;
}

.toolbar-spacer {
  flex: 1;
}

.view-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 10px 16px 16px;
  border-top: 1px solid var(--color-border-light);
}

.project-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.project-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--color-border-light);
  border-radius: var(--radius-md);
}

.project-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1;
  min-width: 0;
}

.project-name {
  font-size: 12px;
  font-weight: 500;
}

.project-path {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--color-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.project-meta {
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.project-actions {
  display: flex;
  gap: 6px;
  flex: none;
}

.dialog-error {
  margin: 0 0 8px;
  font-size: 12px;
  color: var(--color-error);
}
</style>
