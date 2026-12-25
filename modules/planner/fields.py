"""Kinds of values for the Planner's requests."""

import re
from datetime import date
from typing import Annotated

from pydantic import AfterValidator

from base.fields import whole
from base.web import rule

from .repeat import parse_rule
from .zone import is_zone

Colour = Annotated[str, AfterValidator(str.lower), rule(re.compile('#[0-9a-f]{6}').fullmatch, 'Choose a colour')]
Clock = Annotated[str, rule(re.compile('([01][0-9]|2[0-3]):[0-5][0-9]').fullmatch, 'Enter a valid time')]
Zone = Annotated[str, rule(lambda v: len(v) <= 64 and is_zone(v), 'Unknown time zone')]
Repeat = Annotated[str, rule(lambda v: len(v) <= 500 and parse_rule(v), 'PA cannot follow this repeat')]
#: Minutes before something, up to four weeks.
Reminders = Annotated[list[whole(0, 40_320)], rule(lambda v: len(v) <= 5, 'Five reminders at most')]


def today() -> str:
    """On this computer's clock, for requests that do not say."""
    return date.today().isoformat()
