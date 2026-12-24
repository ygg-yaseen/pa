<script setup lang="ts">
import { Button, Dialog, type DialogSize, ErrorMessage, toast } from 'frappe-ui';
import { ref } from 'vue';
import { isMobile } from '../session.ts';

/** A form in a dialog: shows server errors, blocks double submits, and closes when `run` succeeds. If `run` returns a text, even an empty one, it stays open and shows it. */
const props = defineProps<{ title: string; submit: string; run: () => Promise<string | void>; size?: DialogSize; danger?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const open = ref(true);
const busy = ref(false);
const error = ref('');
const done = ref('');
if (isMobile.value) toast.dismiss(); // a phone shows toasts over the dialog's buttons
async function go() {
  if (busy.value) return;
  busy.value = true; error.value = ''; done.value = '';
  try { const said = await props.run(); if (typeof said === 'string') done.value = said; else open.value = false; } catch (e) { error.value = (e as Error).message; } finally { busy.value = false; }
}
const close = () => { open.value = false; };
/** The browser scrolls to what gets the focus; a long form should still open at its top. */
function begin(e: FocusEvent) {
  const button = e.currentTarget as HTMLButtonElement;
  if (!button.form?.contains(e.relatedTarget as Node | null)) requestAnimationFrame(() => button.closest('.dialog-scroll-container')?.scrollTo(0, 0));
}
</script>
<template>
  <Dialog v-model:open="open" :title="title" :size="size ?? 'lg'" @after-leave="emit('close')">
    <form class="flex flex-col gap-4" @submit.prevent="go">
      <slot />
      <ErrorMessage :message="error" />
      <div class="flex items-center gap-2 pt-1">
        <slot name="extra" :close="close" />
        <p role="status" class="line-clamp-2 min-w-0 flex-1 text-sm text-ink-green-7">{{ done }}</p>
        <Button :label="done ? 'Done' : 'Cancel'" @click="close" />
        <!-- Focused when no field asks for it, so Enter confirms instead of closing. -->
        <Button variant="solid" :theme="danger ? 'red' : 'gray'" type="submit" autofocus :label="submit" :loading="busy" @focus.once="begin" />
      </div>
    </form>
  </Dialog>
</template>
