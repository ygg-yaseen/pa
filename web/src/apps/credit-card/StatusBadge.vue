<script setup lang="ts">
import { Badge } from 'frappe-ui';
defineProps<{ value: string }>();
const themes: Record<string, 'green' | 'amber' | 'red' | 'gray'> = { paid: 'green', unpaid: 'amber', overdue: 'red' };
</script>
<template><Badge :theme="themes[value] ?? 'gray'" :label="value[0].toUpperCase() + value.slice(1)" /></template>
