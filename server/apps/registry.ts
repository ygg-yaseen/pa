import type { Router } from 'express';
import { creditCard } from './credit-card/index.ts';

export type Migration = string;
export type PaApp = {
  id: string;
  name: string;
  tagline: string;
  features: string[];
  /** An app without a router is listed in the store as "coming soon". */
  router?: Router;
  migrations?: Migration[];
};

/** To add an app: write its module, list it here, and register its screens in web/src/apps/registry.tsx. */
export const apps: PaApp[] = [
  creditCard,
  { id: 'finance', name: 'Finance', tagline: 'Income, budgets and savings in one place', features: [] },
  { id: 'todo', name: 'To-do', tagline: 'Tasks, lists and reminders', features: [] },
  { id: 'wishlist', name: 'Wishlist', tagline: 'Things you want, with prices and links', features: [] },
];
