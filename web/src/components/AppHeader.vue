<script setup lang="ts">
import { Breadcrumbs, PageHeader, PageHeaderBackButton, PageHeaderMobile, PageHeaderTitle } from 'frappe-ui';
import { isMobile } from '../session.ts';

defineProps<{ title: string; parent?: { label: string; route: string } }>();
</script>
<template>
  <PageHeaderMobile v-if="isMobile" :title="title">
    <template v-if="parent" #prefix><PageHeaderBackButton :fallback-route="parent.route" /></template>
    <template #suffix><slot name="mobile"><slot /></slot></template>
  </PageHeaderMobile>
  <PageHeader v-else>
    <Breadcrumbs v-if="parent" :items="[parent, { label: title }]" />
    <PageHeaderTitle v-else :title="title" />
    <div class="flex items-center gap-2"><slot /></div>
  </PageHeader>
</template>
