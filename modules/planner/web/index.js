import logo from './icon.svg';

export default {
  logo,
  icon: 'lucide-calendar-days',
  menu: [
    { label: 'Today', icon: 'lucide-sun', route: '/planner/today', mobile: true },
    { label: 'Calendar', icon: 'lucide-calendar-days', route: '/planner/calendar', mobile: true },
    { label: 'Tasks', icon: 'lucide-circle-check-big', route: '/planner/tasks', mobile: true },
    { label: 'Habits', icon: 'lucide-target', route: '/planner/habits' },
    { label: 'Planner settings', icon: 'lucide-settings-2', route: '/planner/settings' },
  ],
  layout: () => import('./Layout.vue'),
  pages: [
    { path: '', redirect: '/planner/today' },
    { path: 'today', component: () => import('./Today.vue') },
    { path: 'calendar', component: () => import('./Calendar.vue') },
    { path: 'tasks', component: () => import('./Tasks.vue') },
    { path: 'habits', component: () => import('./Habits.vue') },
    { path: 'settings', component: () => import('./Settings.vue') },
  ],
  background: () => import('./reminding.js'),
};
