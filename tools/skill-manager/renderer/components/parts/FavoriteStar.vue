<script setup lang="ts">
// 收藏星标：技能库与收藏页共用。
// 只有一枚 `star` 图标（图标库没有 star-off），未收藏时用弱化色 + 线框观感，靠 aria-label 区分语义。
const props = defineProps<{
  active: boolean
  busy?: boolean
}>()

const emit = defineEmits<{
  toggle: []
}>()
</script>

<template>
  <UiIconButton
    icon="star"
    :label="props.active ? '取消收藏' : '收藏'"
    :size="28"
    :disabled="props.busy"
    class="favorite-star" :class="[{ 'is-favorite': props.active }]"
    @click.stop="emit('toggle')"
  />
</template>

<style scoped lang="scss">
.favorite-star {
  color: var(--color-text-tertiary);

  &:hover {
    color: var(--color-warning);
  }
}

.is-favorite {
  color: var(--color-warning);
}
</style>
