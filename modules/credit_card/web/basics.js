export const base = '/apps/credit-card';
export const colorOf = (c) => (c ? `var(--card-${c})` : 'var(--card-0)');
export const kindName = { debit: 'Purchase', credit: 'Credit', payment: 'Bill payment' };
export const GROUPS = { card: 'Card', period: 'Statement month', category: 'Category', merchant: 'Merchant', location: 'City', kind: 'Type' };
