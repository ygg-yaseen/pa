import { useColorScheme } from 'frappe-ui';
import { createApp } from 'vue';
import App from './App.vue';
import { router } from './router.ts';
import './style.css';

const saved = localStorage.getItem('theme');
useColorScheme().setColorScheme(saved === 'light' || saved === 'dark' ? saved : 'system');
createApp(App).use(router).mount('#root');
