import logo from './icon.svg';

export default {
  logo,
  icon: 'lucide-credit-card',
  menu: [
    { label: 'Dashboard', icon: 'lucide-layout-dashboard', route: '/credit-card', exact: true, mobile: true },
    { label: 'Transactions', icon: 'lucide-arrow-left-right', route: '/credit-card/transactions', mobile: true },
    { label: 'Statements', icon: 'lucide-receipt-text', route: '/credit-card/statements', mobile: true },
    { label: 'Cards', icon: 'lucide-credit-card', route: '/credit-card/cards', mobile: true },
    { label: 'Import', icon: 'lucide-upload', route: '/credit-card/import' },
  ],
  layout: () => import('./Layout.vue'),
  pages: [
    { path: '', component: () => import('./Dashboard.vue') },
    { path: 'transactions', component: () => import('./Transactions.vue') },
    { path: 'statements', component: () => import('./Statements.vue') },
    { path: 'statements/:id(\\d+)', component: () => import('./Statement.vue') },
    { path: 'cards', component: () => import('./Cards.vue') },
    { path: 'import', component: () => import('./Import.vue') },
  ],
};
