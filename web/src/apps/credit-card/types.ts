export type CardRef = { id: number; name: string; last4: string | null; color: number | null; archived: boolean; billing_day: number | null; due_day: number | null };
export type Meta = { cards: CardRef[]; categories: string[]; range: { first: string | null; last: string | null } };
export type Card = CardRef & { bank: string | null; network: string | null; credit_limit: number | null; notes: string | null; outstanding: number; statements: number; spent: number };
export type Bill = {
  id: number; card_id: number; card: string; color: number | null; last4: string | null; period: string;
  /** due: the day it has to be paid, which is `due_date`, or follows from the card where that was not entered */
  statement_date: string | null; due_date: string | null; due: string | null; amount_override: number | null; min_due: number | null;
  paid_on: string | null; paid_amount: number | null; notes: string | null; computed: number; amount: number; tx_count: number; payments: number; status: string;
};
export type Kind = 'debit' | 'credit' | 'payment';
export type NewTx = {
  date: string; time: string | null; merchant: string; location: string | null; category: string; bank_category: string | null;
  amount: number; kind: Kind; counted: boolean; reference: string | null; note: string | null;
};
export type Tx = NewTx & { id: number; statement_id: number; card_id: number; card: string; color: number | null; period: string; net: number };
export const base = '/apps/credit-card';
export const colorOf = (c: number | null) => (c ? `var(--card-${c})` : 'var(--card-0)');
export const kindName: Record<Kind, string> = { debit: 'Purchase', credit: 'Credit', payment: 'Bill payment' };
export const GROUPS = { card: 'Card', period: 'Statement month', category: 'Category', merchant: 'Merchant', location: 'City', kind: 'Type' };
export type GroupKey = keyof typeof GROUPS;
