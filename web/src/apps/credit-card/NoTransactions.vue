<script setup lang="ts">
import { Button } from 'frappe-ui';
import EmptyState from '../../components/EmptyState.vue';

defineProps<{ filtered: boolean }>();
</script>
<template>
  <EmptyState v-if="filtered" icon="lucide-search-x" title="No transactions match" text="Try fewer filters or another word." />
  <EmptyState v-else icon="lucide-receipt-text" title="No transactions yet" text="Open a statement to add them, or import your workbook.">
    <Button label="Go to statements" route="/credit-card/statements" /><Button label="Import workbook" route="/credit-card/import" />
  </EmptyState>
</template>
