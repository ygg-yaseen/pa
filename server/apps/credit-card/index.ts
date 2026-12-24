import type { PaApp } from '../registry.ts';
import { days } from './days.ts';
import { router } from './routes.ts';
import { migrations } from './schema.ts';

export const creditCard: PaApp = {
  id: 'credit-card',
  name: 'Credit Card',
  tagline: 'Cards, monthly statements and where the money went',
  features: ['Keep every card and its billing dates', 'Record each month’s statement and mark it paid', 'Search, filter and group transactions', 'Dashboard with spending analysis', 'Import your Excel workbook'],
  router,
  migrations,
  days,
};
