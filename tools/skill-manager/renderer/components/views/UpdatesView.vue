<script setup lang="ts">
// 更新中心：**仓库一览**（旧页面没有这一层——更新页只是第二次渲染同一个计划对话框）。
//
// 每行一个仓库组，给出可更新 / 失效计数与上次检查时间；点「更新…」才去拉远端并打开计划。
// 「检查全部」只扫有问题的组，逐批并发，失败不阻断其它组。
import type { RepoGroupView, UpdatePlan } from '../../../shared/skill-manager'
import { computed, onMounted, ref } from 'vue'
import { toast } from 'vue-sonner'
import { groupIssueCount } from '../../../shared/view-model'
import { checkSkillManagerUpdates } from '../../ipc'
import { useSkillManagerStore } from '../../stores/skillManager'
import PlanDialog from '../dialogs/PlanDialog.vue'

const store = useSkillManagerStore()

const checking = ref('')
const plan = ref<UpdatePlan | null>(null)
const planScopeId = ref('')
const planOpen = ref(false)

const rows = computed(() => store.scopes.flatMap(scope =>
  scope.groups
    .filter(group => !group.orphan)
    .map(group => ({ scopeId: scope.scope.id, scopeLabel: scope.scope.label, group })),
))

const issueGroups = computed(() => rows.value.filter(row => groupIssueCount(row.group) > 0))
const lastChecked = computed(() => {
  const times = rows.value.map(row => row.group.lastCheckedAt).filter((value): value is string => Boolean(value))
  if (times.length === 0) return '从未检查'
  return `上次检查 ${new Date(times.sort().at(-1)!).toLocaleString('zh-CN')}`
})

onMounted(() => {
  void store.ensureLoaded()
})

async function checkOne(scopeId: string, group: RepoGroupView): Promise<void> {
  checking.value = `${scopeId}|${group.key}`
  try {
    const result = await checkSkillManagerUpdates({ scopeId, groupKey: group.key })
    plan.value = result
    planScopeId.value = scopeId
    planOpen.value = true
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
  finally {
    checking.value = ''
  }
}

async function checkAll(): Promise<void> {
  const targets = issueGroups.value.length > 0 ? issueGroups.value : rows.value
  if (targets.length === 0) {
    toast.info('还没有可检查的仓库')
    return
  }
  checking.value = '*'
  let failed = 0
  for (let i = 0; i < targets.length; i += 2) {
    const batch = targets.slice(i, i + 2)
    const results = await Promise.allSettled(batch.map(t => checkSkillManagerUpdates({ scopeId: t.scopeId, groupKey: t.group.key })))
    for (const result of results) {
      if (result.status === 'rejected') failed++
    }
  }
  checking.value = ''
  await store.refresh({ silent: true })
  if (failed > 0) toast.warning(`已检查 ${targets.length - failed} 个仓库，${failed} 个失败（不影响其它仓库）`)
  else toast.success(`已检查 ${targets.length} 个仓库`)
}

function openPlan(row: { scopeId: string, group: RepoGroupView }): void {
  void checkOne(row.scopeId, row.group)
}
</script>

<template>
  <div class="updates-view">
    <div class="view-toolbar">
      <UiButton type="primary" size="small" :loading="checking === '*'" @click="checkAll">
        检查全部更新
      </UiButton>
      <span class="toolbar-meta">{{ lastChecked }}</span>
      <span class="toolbar-spacer" />
      <span class="toolbar-meta">{{ issueGroups.length }} 个仓库有变化</span>
    </div>

    <div class="view-body">
      <UiEmpty
        v-if="rows.length === 0"
        center
        icon="layers"
        title="还没有可更新的仓库"
        text="先到技能库安装技能，或登记一个已有 skills-lock.json 的项目。"
      />

      <UiTable v-else :data="rows" row-key="key">
        <UiTableColumn label="仓库" min-width="240">
          <template #default="{ row }">
            <div class="repo-cell">
              <span class="repo-name">{{ row.group.displayName }}</span>
              <span class="repo-host">{{ row.group.host }}</span>
            </div>
          </template>
        </UiTableColumn>

        <UiTableColumn label="作用域" width="120">
          <template #default="{ row }">
            <span class="cell-muted">{{ row.scopeLabel }}</span>
          </template>
        </UiTableColumn>

        <UiTableColumn label="已选/可用" width="104">
          <template #default="{ row }">
            {{ row.group.skills.length }}/{{ row.group.counts.remoteTotal }}
          </template>
        </UiTableColumn>

        <UiTableColumn label="可更新" width="88" align="right">
          <template #default="{ row }">
            <span :class="{ 'cell-warn': row.group.counts.update > 0 }">{{ row.group.counts.update }}</span>
          </template>
        </UiTableColumn>

        <UiTableColumn label="已移除" width="88" align="right">
          <template #default="{ row }">
            <span :class="{ 'cell-warn': row.group.counts.removed > 0 }">{{ row.group.counts.removed }}</span>
          </template>
        </UiTableColumn>

        <UiTableColumn label="上次检查" width="160">
          <template #default="{ row }">
            <span class="cell-muted">
              {{ row.group.lastCheckedAt ? new Date(row.group.lastCheckedAt).toLocaleString('zh-CN') : '从未' }}
            </span>
          </template>
        </UiTableColumn>

        <UiTableColumn label="操作" width="104" align="right">
          <template #default="{ row }">
            <UiButton
              size="small"
              :loading="checking === `${row.scopeId}|${row.group.key}`"
              @click="openPlan(row)"
            >
              更新…
            </UiButton>
          </template>
        </UiTableColumn>
      </UiTable>
    </div>

    <PlanDialog v-model="planOpen" :plan="plan" :scope-id="planScopeId" />
  </div>
</template>

<style scoped lang="scss">
.updates-view {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.view-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 48px;
  padding: 0 16px;
  flex: none;
  border-bottom: 1px solid var(--color-border-light);
}

.toolbar-spacer {
  flex: 1;
}

.toolbar-meta {
  font-size: 12px;
  color: var(--color-text-tertiary);
  white-space: nowrap;
}

.view-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 8px 16px 16px;
}

.repo-cell {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.repo-name {
  font-size: 12px;
  font-weight: 500;
}

.repo-host {
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.cell-muted {
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.cell-warn {
  color: var(--color-primary-strong);
  font-weight: 500;
}
</style>
