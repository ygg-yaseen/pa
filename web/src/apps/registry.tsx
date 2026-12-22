import { type ComponentType, lazy } from 'react';
import { CreditCard, Heart, ListChecks, type LucideIcon, Wallet } from 'lucide-react';

/** Screens for each app, keyed by the id used in server/apps/registry.ts. */
export const screens: Record<string, { icon: LucideIcon; component: ComponentType }> = {
  'credit-card': { icon: CreditCard, component: lazy(() => import('./credit-card/index.tsx')) },
};
export const soonIcons: Record<string, LucideIcon> = { finance: Wallet, todo: ListChecks, wishlist: Heart };
