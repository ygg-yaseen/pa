<script setup>
import { onMounted, onUnmounted, ref } from 'vue';
import PageState from '#base/components/PageState.vue';
import { meta, reloadMeta } from './meta.js';

const error = ref('');
const load = () => reloadMeta().then(() => { error.value = ''; }, (e) => { error.value = e.message; });
onMounted(load);
onUnmounted(() => { meta.value = null; }); // never show one user's cards to the next
</script>
<template><RouterView v-if="meta" v-slot="{ Component, route }"><component :is="Component" :key="route.path" /></RouterView><PageState v-else :error="error" @retry="load" /></template>
