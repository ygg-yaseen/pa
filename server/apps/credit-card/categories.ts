export const categories = [
  'Fuel', 'Dining', 'Groceries', 'Shopping', 'Entertainment', 'Subscriptions', 'Travel', 'Health',
  'Bills & utilities', 'Personal care', 'EMI', 'Fees & interest', 'Cashback', 'Payment', 'Other',
];

const rules: [RegExp, string][] = [
  [/surcharge waiver|consolidated fsw/i, 'Fuel'],
  [/cashback/i, 'Cashback'],
  [/^fp emi/i, 'EMI'],
  [/\bint\b.*\bnbr\b|interest|igst|\bgst\b|\btax\b|proc(essing)? fee|annual fee|markup|late fee|finance charge/i, 'Fees & interest'],
  [/medical|pharma|\bhospital\b|clinic|\blab\b/i, 'Health'],
  [/offus|fp emi|emi principal|transfer to merchant emi|conversion into emi|aggregatoremi/i, 'EMI'],
  [/spotify|netflix|claude sub|google play|youtube|prime|hotstar|icloud|openai/i, 'Subscriptions'],
  [/fuel|petrol|energy|\bhp\b pump/i, 'Fuel'],
  [/airbnb|agoda|redbus|irctc|state road|ksrtc|tours|hotels?l?$|fastag|toll fees|uber|\bola\b|indigo|makemytrip|booking/i, 'Travel'],
  [/district movie|orbgen|bookmyshow|cinep|entertainment/i, 'Entertainment'],
  [/airtel|air fiber|\bjio\b|electric|recharge|broadband/i, 'Bills & utilities'],
  [/salon|unisex|beauty|barber/i, 'Personal care'],
  [/hyper(market)?\b|supermarket|lulu|nesto|fish market|grocer|\bmart\b/i, 'Groceries'],
  [/restaura|resto|swiggy|zomato|chai|\btea\b|baker|bakes|bake |cafe|food|burger|mandi|grill|biriyani|sweets|kitch[ae]n|palace|confection|fried|beverages/i, 'Dining'],
  [/flipkart|myntra|amazon|souled|zudio|westside|trent|decathlon|wedding|bridal|cloth|store|helios|hp world|myg|shop|fashion|decor/i, 'Shopping'],
];

/** The bank's own label, used when the merchant name says nothing. */
const bank: Record<string, string> = {
  restaurants: 'Dining', dining: 'Dining', 'food products': 'Dining', fuel: 'Fuel',
  entertainment: 'Entertainment', hotels: 'Travel', travel: 'Travel', 'govt services': 'Travel',
  'cloth stores': 'Shopping', 'dept stores': 'Shopping', 'misc store': 'Shopping', 'retail stores': 'Shopping',
  'leather goods': 'Shopping', shopping: 'Shopping', utilities: 'Bills & utilities', utp: 'Bills & utilities',
  tax: 'Fees & interest', 'tax / fees': 'Fees & interest', 'emi principal': 'EMI', 'emi interest': 'Fees & interest',
  'surcharge waiver': 'Fuel', payment: 'Payment', 'payment received': 'Payment', miscellaneous: 'Other',
};
export const isBankCategory = (s: string) => s.trim().toLowerCase() in bank;

export function categorize(merchant: string, bankCategory: string | null, kind: string): string {
  if (kind === 'payment') return 'Payment';
  return rules.find(([re]) => re.test(merchant))?.[1] ?? bank[bankCategory?.trim().toLowerCase() ?? ''] ?? 'Other';
}
