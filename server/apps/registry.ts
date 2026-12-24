import type { Router } from 'express';
import type { Pool } from 'pg';
import { creditCard } from './credit-card/index.ts';
import { planner } from './planner/index.ts';

export type Migration = string;
/** Something an app has on a day, such as a payment that is due. `color` as in CSS. `path`: the page of PA about it. */
export type AppDay = { key: string; day: string; title: string; value: string; text: string; color: string; done: { word: string; day: string } | null; path: string };
export type PaApp = {
  id: string;
  name: string;
  tagline: string;
  features: string[];
  /** An app without a router is listed in the store as "coming soon". */
  router?: Router;
  migrations?: Migration[];
  /** Work that goes on by itself for as long as a database is open and the app is turned on in it. */
  start?: (db: Pool) => void;
  stop?: (db: Pool) => Promise<void>;
  /** What other apps may show on a calendar. `name`: what it is called, all together. Without `from`, only what is still open. */
  days?: { name: string; read: (db: Pool, from: string | null, to: string) => Promise<AppDay[]> };
  /** The `days` of another app may have changed. */
  daysChanged?: (db: Pool) => void;
  /** Addresses for visitors from outside, who are not signed in. */
  outside?: Router;
};

/** To add an app: write its module, list it here, and register its screens in web/src/apps/registry.ts. */
export const apps: PaApp[] = [
  creditCard,
  planner,
  { id: 'finance', name: 'Finance', tagline: 'Income, budgets and savings in one place', features: [] },
  { id: 'wishlist', name: 'Wishlist', tagline: 'Things you want, with prices and links', features: [] },
];
