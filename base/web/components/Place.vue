<script setup>
import { computed } from 'vue';
import { screens } from '../modules.js';
import { isOn } from '../session.js';

/** A place in an app's screen where other modules add something of theirs. Whatever else is given to it goes on to them. */
defineOptions({ inheritAttrs: false });
const props = defineProps({ name: String });
const parts = computed(() => Object.entries(screens).filter(([id, s]) => s.places[props.name] && isOn(id)));
</script>
<template><component :is="s.places[name]" v-for="[id, s] in parts" :key="id" v-bind="$attrs" /></template>
