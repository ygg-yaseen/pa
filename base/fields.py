"""Kinds of values for the models of requests, with the words people see when one is wrong."""

import re
from copy import copy
from datetime import date
from typing import Annotated

from fastapi import Path
from pydantic import AfterValidator, BaseModel, BeforeValidator, Field, StringConstraints, create_model
from pydantic_core import PydanticCustomError

from .web import Exactly, rule


def _as_a_number(message: str):
    def check(value):
        if isinstance(value, bool) or not isinstance(value, int | float):
            raise PydanticCustomError('number', message)
        return value
    return BeforeValidator(check)


def _is_day(value: str) -> bool:
    try:
        return bool(re.fullmatch(r'\d{4}-\d\d-\d\d', value, re.A) and date.fromisoformat(value))
    except ValueError:
        return False


def line(limit: int = 200, long: str = 'That text is too long'):
    """Text without spaces around it. It may be empty."""
    return Annotated[str, StringConstraints(strip_whitespace=True), rule(lambda v: len(v) <= limit, long)]


def words(limit: int = 200, missing: str = 'This cannot be empty', long: str = 'That text is too long'):
    """Text that has to be there."""
    return Annotated[line(limit, long), rule(len, missing)]


def maybe_words(limit: int = 200):
    """Text that may be left empty, which is kept as None."""
    return Annotated[line(limit) | None, AfterValidator(lambda v: v or None)]


def whole(least: int, most: int, message: str = 'Enter a whole number'):
    return Annotated[int, _as_a_number(message), Field(ge=least, le=most)]


#: The number of a record in an address. Any other is not found.
Id = Annotated[int, Path(ge=1, le=2**31 - 1)]
#: 2026-12-25, kept as text.
Day = Annotated[str, rule(_is_day, 'Enter a valid date')]
MaybeDay = Annotated[str | None, AfterValidator(lambda v: v or None), rule(lambda v: v is None or _is_day(v), 'Enter a valid date')]
#: 2026-12, kept as its first day.
Month = Annotated[str, rule(re.compile(r'[0-9]{4}-(0[1-9]|1[0-2])').fullmatch, 'Choose a month'), AfterValidator(lambda v: f'{v}-01')]
Amount = Annotated[float, _as_a_number('Enter an amount'), rule(lambda v: v >= 0, 'Amount cannot be negative'), Field(le=1e11)]


def part_of[M: BaseModel](model: type[M]) -> type[M]:
    """For changing something: the same rules, but every field may be left out. `sent` tells which were not."""
    fields = {}
    for name, field in model.model_fields.items():
        optional = copy(field)
        optional.default = None
        fields[name] = (field.annotation, optional)
    return create_model(f'{model.__name__}Part', __base__=Exactly, **fields)


def sent(body: BaseModel) -> dict:
    """The fields a request brought, with their values."""
    return {name: getattr(body, name) for name in type(body).model_fields if name in body.model_fields_set}
