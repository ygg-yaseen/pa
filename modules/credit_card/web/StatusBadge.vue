<script setup>
import { Badge } from 'frappe-ui';
defineProps({ value: String });
const themes = { paid: 'green', unpaid: 'amber', overdue: 'red' };
</script>
<template><Badge :theme="themes[value] ?? 'gray'" :label="value[0].toUpperCase() + value.slice(1)" /></template>
