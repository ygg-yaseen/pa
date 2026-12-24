import { type Component, defineAsyncComponent } from 'vue';
import type { RouteRecordRaw } from 'vue-router';

export type NavItem = { label: string; icon: string; route: string; exact?: boolean; mobile?: boolean };
/** background: shows nothing, and runs on every page of PA while the app is turned on. */
export type AppScreens = { icon: string; nav: NavItem[]; routes: RouteRecordRaw; background?: Component };

/** Screens for each app, keyed by the id used in server/apps/registry.ts. */
export const screens: Record<string, AppScreens> = {
  'credit-card': {
    icon: 'lucide-credit-card',
    nav: [
      { label: 'Dashboard', icon: 'lucide-layout-dashboard', route: '/credit-card', exact: true, mobile: true },
      { label: 'Transactions', icon: 'lucide-arrow-left-right', route: '/credit-card/transactions', mobile: true },
      { label: 'Statements', icon: 'lucide-receipt-text', route: '/credit-card/statements', mobile: true },
      { label: 'Cards', icon: 'lucide-credit-card', route: '/credit-card/cards', mobile: true },
      { label: 'Import', icon: 'lucide-upload', route: '/credit-card/import' },
    ],
    routes: {
      path: '/credit-card', meta: { app: 'credit-card' }, component: () => import('./credit-card/Layout.vue'),
      children: [
        { path: '', component: () => import('./credit-card/Dashboard.vue') },
        { path: 'transactions', component: () => import('./credit-card/Transactions.vue') },
        { path: 'statements', component: () => import('./credit-card/Statements.vue') },
        { path: 'statements/:id(\\d+)', component: () => import('./credit-card/Statement.vue') },
        { path: 'cards', component: () => import('./credit-card/Cards.vue') },
        { path: 'import', component: () => import('./credit-card/Import.vue') },
      ],
    },
  },
  planner: {
    icon: 'lucide-calendar-days',
    background: defineAsyncComponent(() => import('./planner/reminding.ts')),
    nav: [
      { label: 'Today', icon: 'lucide-sun', route: '/planner/today', mobile: true },
      { label: 'Calendar', icon: 'lucide-calendar-days', route: '/planner/calendar', mobile: true },
      { label: 'Tasks', icon: 'lucide-circle-check-big', route: '/planner/tasks', mobile: true },
      { label: 'Habits', icon: 'lucide-target', route: '/planner/habits' },
      { label: 'Planner settings', icon: 'lucide-settings-2', route: '/planner/settings' },
    ],
    routes: {
      path: '/planner', meta: { app: 'planner' }, component: () => import('./planner/Layout.vue'),
      children: [
        { path: '', redirect: '/planner/today' },
        { path: 'today', component: () => import('./planner/Today.vue') },
        { path: 'calendar', component: () => import('./planner/Calendar.vue') },
        { path: 'tasks', component: () => import('./planner/Tasks.vue') },
        { path: 'habits', component: () => import('./planner/Habits.vue') },
        { path: 'settings', component: () => import('./planner/Settings.vue') },
      ],
    },
  },
};
export const soonIcons: Record<string, string> = { finance: 'lucide-wallet', wishlist: 'lucide-heart' };
export const isActive = (n: NavItem, path: string) => (n.exact ? path === n.route : path === n.route || path.startsWith(`${n.route}/`));
