<script setup lang="ts">
const { toasts, remove } = useToast()
</script>

<template>
  <div class="toaster" aria-live="polite">
    <div
      v-for="toast in toasts"
      :key="toast.id"
      class="toaster-item"
      :class="`toaster-item--${toast.kind}`"
    >
      <div class="toaster-copy">
        <strong>{{ toast.title }}</strong>
        <span v-if="toast.message">{{ toast.message }}</span>
      </div>
      <button type="button" class="toaster-close" aria-label="Dismiss" @click="remove(toast.id)">✕</button>
    </div>
  </div>
</template>
