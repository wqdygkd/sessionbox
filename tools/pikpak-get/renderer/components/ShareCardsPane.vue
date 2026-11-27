<script setup lang="ts">
import { toast } from 'vue-sonner'
import { usePikpakGetStore } from '../stores/pikpakGetStore'
import ShareCard from './ShareCard.vue'

const store = usePikpakGetStore()

const links = computed(() => store.links)
const connected = computed(() => Boolean(store.connection))

const newUrl = ref('')
const newFolder = ref('')
const newPassCode = ref('')
const busyAdd = ref(false)

async function addLink(): Promise<void> {
  if (!newUrl.value.trim()) {
    toast.warning('请输入分享链接')
    return
  }
  busyAdd.value = true
  try {
    await store.addLink(newUrl.value.trim(), newFolder.value.trim() || undefined, newPassCode.value.trim() || undefined)
    newUrl.value = ''
    newFolder.value = ''
    newPassCode.value = ''
    toast.success('已添加分享链接')
  } catch (error) {
    toast.error((error as Error).message || '添加失败')
  } finally {
    busyAdd.value = false
  }
}
</script>

<template>
  <div class="share-cards">
    <div class="add-bar">
      <div class="add-main">
        <UiInput v-model="newUrl" input-type="url" placeholder="分享链接 https://mypikpak.com/s/xxx" />
        <div class="add-row">
          <UiInput v-model="newPassCode" placeholder="提取密码（可选）" />
          <UiInput v-model="newFolder" placeholder="归档目录（可选）" />
        </div>
      </div>
      <UiButton type="primary" :disabled="busyAdd || !connected" @click="addLink">
        添加链接
      </UiButton>
    </div>

    <div v-if="!connected" class="empty-block">
      <UiEmpty text="请先在左侧配置并连接引擎" />
    </div>
    <div v-else-if="!links.length" class="empty-block">
      <UiEmpty title="还没有分享链接" text="在上方粘贴一条 PikPak 分享链接，添加后这里会出现一张下载卡片。" />
    </div>
    <div v-else class="card-list">
      <ShareCard v-for="link in links" :key="link.id" :link="link" />
    </div>
  </div>
</template>

<style scoped lang="scss">
.share-cards {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.add-bar {
  display: flex;
  align-items: flex-start;
  gap: var(--spacing-sm);
  flex: none;
  padding: var(--spacing-md);
  border-bottom: 1px solid var(--color-border-light);
}

.add-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--spacing-sm);
  min-width: 0;
}

.add-row {
  display: flex;
  gap: var(--spacing-sm);
}

.empty-block {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  padding: var(--spacing-xl);
}

.card-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: var(--spacing-md);
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
}
</style>
