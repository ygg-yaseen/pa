"""What a purchase was for: the same as in that shop before, or else what the shop's name or the bank's own label says."""

import re

categories = [
    'Fuel', 'Dining', 'Groceries', 'Shopping', 'Entertainment', 'Subscriptions', 'Travel', 'Health',
    'Bills & utilities', 'Personal care', 'EMI', 'Fees & interest', 'Cashback', 'Payment', 'Other',
]

# The first rule that fits decides.
_rules = [(re.compile(pattern, re.I), category) for pattern, category in [
    (r'surcharge waiver|consolidated fsw', 'Fuel'),
    (r'cashback', 'Cashback'),
    (r'^fp emi', 'EMI'),
    (r'\bint\b.*\bnbr\b|interest|igst|\bgst\b|\btax\b|proc(essing)? fee|annual fee|markup|late fee|finance charge', 'Fees & interest'),
    (r'medical|pharma|\bhospital\b|clinic|\blab\b', 'Health'),
    (r'offus|fp emi|emi principal|transfer to merchant emi|conversion into emi|aggregatoremi', 'EMI'),
    (r'spotify|netflix|claude sub|google play|youtube|prime|hotstar|icloud|openai', 'Subscriptions'),
    (r'fuel|petrol|energy|\bhp\b pump', 'Fuel'),
    (r'airbnb|agoda|redbus|irctc|state road|ksrtc|tours|hotels?l?$|fastag|toll fees|uber|\bola\b|indigo|makemytrip|booking', 'Travel'),
    (r'district movie|orbgen|bookmyshow|cinep|entertainment', 'Entertainment'),
    (r'airtel|air fiber|\bjio\b|electric|recharge|broadband', 'Bills & utilities'),
    (r'salon|unisex|beauty|barber', 'Personal care'),
    (r'hyper(market)?\b|supermarket|lulu|nesto|fish market|grocer|\bmart\b', 'Groceries'),
    (r'restaura|resto|swiggy|zomato|chai|\btea\b|baker|bakes|bake |cafe|food|burger|mandi|grill|biriyani|sweets|kitch[ae]n|palace'
     r'|confection|fried|beverages', 'Dining'),
    (r'flipkart|myntra|amazon|souled|zudio|westside|trent|decathlon|wedding|bridal|cloth|store|helios|hp world|myg|shop|fashion|decor', 'Shopping'),
]]

_bank = {
    'restaurants': 'Dining', 'dining': 'Dining', 'food products': 'Dining', 'fuel': 'Fuel',
    'entertainment': 'Entertainment', 'hotels': 'Travel', 'travel': 'Travel', 'govt services': 'Travel',
    'cloth stores': 'Shopping', 'dept stores': 'Shopping', 'misc store': 'Shopping', 'retail stores': 'Shopping',
    'leather goods': 'Shopping', 'shopping': 'Shopping', 'utilities': 'Bills & utilities', 'utp': 'Bills & utilities',
    'tax': 'Fees & interest', 'tax / fees': 'Fees & interest', 'emi principal': 'EMI', 'emi interest': 'Fees & interest',
    'surcharge waiver': 'Fuel', 'payment': 'Payment', 'payment received': 'Payment', 'miscellaneous': 'Other',
}


def is_bank_category(text: str) -> bool:
    return text.strip().lower() in _bank


def _name(merchant: str) -> str:
    """However it was paid, like merchant_key in the tables."""
    return re.sub('^(emi )?upi-', '', merchant.lower())


def _beginnings(name: str) -> list[str]:
    """'the blue door' and 'the blue', the longest first. Less than four letters say too little."""
    return [name[:m.start()] for m in re.finditer(r' |$', name) if m.start() >= 4][::-1]


class Shops:
    """What the owner's earlier purchases were for, by shop."""

    def __init__(self, categories: dict[str, str]):
        self._known = {_name(shop): category for shop, category in categories.items()}
        self._beginnings = {part: category for shop, category in self._known.items() for part in _beginnings(shop)}

    def same(self, merchant: str) -> str | None:
        return self._known.get(_name(merchant))

    def alike(self, merchant: str) -> str | None:
        """Banks cut names short or add to them, so one may be the beginning of the other."""
        name = _name(merchant)
        return self._beginnings.get(name) or next((self._known[part] for part in _beginnings(name) if part in self._known), None)


NO_SHOPS = Shops({})


def categorize(merchant: str, bank_category: str | None, kind: str, shops: Shops = NO_SHOPS) -> str:
    if kind == 'payment':
        return 'Payment'
    by_name = next((category for rule, category in _rules if rule.search(merchant)), None)
    return shops.same(merchant) or by_name or shops.alike(merchant) or _bank.get((bank_category or '').strip().lower(), 'Other')
