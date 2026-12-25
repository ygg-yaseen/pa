"""Times and days as people read them. A time is in minutes from midnight."""

from .days import weekday, ymd

_DAY = 1440
_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec']


def clock_text(minutes: int, style: str, half: bool = True) -> str:
    """`style`: 12 or 24 hours."""
    hours, rest = divmod(minutes % _DAY, 60)
    if style == '24':
        return f'{hours:02}:{rest:02}'
    # A space that does not break: a time never stands on two lines.
    return f'{hours % 12 or 12}' + (f':{rest:02}' if rest else '') + (('\u00a0am' if hours < 12 else '\u00a0pm') if half else '')


def range_text(start: int, end: int, style: str) -> str:
    """3 – 4:30 pm: names the half of the day once when both ends share it."""
    if start == end:
        return clock_text(start, style)
    same = start // (_DAY // 2) == end // (_DAY // 2)
    return f'{clock_text(start, style, not same)}\u00a0–\u2060\u00a0{clock_text(end, style)}'


def day_text(day: int) -> str:
    """Fri, 25 Dec"""
    _, month, date = ymd(day)
    return f'{_WEEKDAYS[weekday(day)]}, {date} {_MONTHS[month - 1]}'
