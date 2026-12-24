<script setup lang="ts">
import { Button, ErrorMessage } from 'frappe-ui';
import { ref } from 'vue';
import { useSignIn } from './google.ts';

/** A real link, so that it opens in the browser where somebody is signed in to Google already. */
const { url, error } = useSignIn();
const gone = ref(false);
</script>
<template>
  <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
    <Button variant="solid" icon-right="lucide-arrow-up-right" label="Sign in with Google" :href="url || undefined" :disabled="!url" @click="gone = true" />
    <p v-if="gone && !error" role="status" class="text-p-sm text-ink-gray-6">Go on in your browser. This page changes by itself when you are done.</p>
    <ErrorMessage :message="error" />
  </div>
</template>
