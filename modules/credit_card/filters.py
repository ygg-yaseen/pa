"""What the lists and the dashboard can be narrowed down to."""

import re
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from base.fields import Day, Month


class Filter(BaseModel):
    """The part of an address behind the question mark. Empty values count as not given."""
    model_config = ConfigDict(allow_inf_nan=False)

    q: Annotated[str, Field(max_length=100)] = ''
    card: Annotated[list[int], Field(max_length=100)] = []
    category: Annotated[list[str], Field(max_length=100)] = []
    kind: Annotated[list[Literal['debit', 'credit', 'payment']], Field(max_length=3)] = []
    from_: Annotated[Month | None, Field(alias='from')] = None  # months of statements
    to: Month | None = None
    dateFrom: Day | None = None
    dateTo: Day | None = None
    min: float | None = None
    max: float | None = None
    counted: Literal['1', '0'] | None = None
    merchant: Annotated[str | None, Field(max_length=200)] = None
    location: Annotated[str | None, Field(max_length=200)] = None

    @model_validator(mode='before')
    @classmethod
    def _without_empty(cls, given):
        left = {k: [v for v in vs if v != ''] if isinstance(vs, list) else vs for k, vs in dict(given).items()}
        return {k: v for k, v in left.items() if v or k in ('merchant', 'location')}  # those two ask for rows without one


def where(f: Filter) -> tuple[str, list]:
    """The condition in SQL, and its values."""
    parts, values = [], []

    def add(condition: str, value):
        values.append(value)
        parts.append(condition.replace('?', f'${len(values)}'))
    for word in f.q.split():  # every word must appear somewhere in the row
        add("concat_ws(' ', merchant, location, category, bank_category, card, reference, note, amount::text) ilike ?",
            '%' + re.sub(r'([\\%_])', r'\\\1', word) + '%')
    if f.card:
        add('card_id = any(?)', f.card)
    if f.category:
        add('category = any(?)', f.category)
    if f.kind:
        add('kind = any(?)', f.kind)
    if f.from_:
        add('period >= ?', f.from_)
    if f.to:
        add('period <= ?', f.to)
    if f.dateFrom:
        add('date >= ?', f.dateFrom)
    if f.dateTo:
        add('date <= ?', f.dateTo)
    if f.min is not None:
        add('amount >= ?', f.min)
    if f.max is not None:
        add('amount <= ?', f.max)
    if f.counted:
        add('counted = ?', f.counted == '1')
    if f.merchant is not None:
        add('merchant_key = ?', f.merchant)
    if f.location is not None:
        add("upper(coalesce(location,'')) = ?", f.location)
    return f'where {" and ".join(parts)}' if parts else '', values


#: For each way to group: the key, and what to show for it.
group_by = {
    'card': ('card_id::text', 'min(card)'),
    'period': ("to_char(period,'YYYY-MM')", "to_char(min(period),'YYYY-MM')"),
    'category': ('category', 'min(category)'),
    'merchant': ('merchant_key', 'min(merchant_key)'),
    'kind': ('kind', 'min(kind)'),
    'location': ("upper(coalesce(location,''))", "upper(coalesce(min(location),''))"),
}
