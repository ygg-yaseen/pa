def rupees(amount: float | None) -> str:
    """₹1,23,456.50: the last three digits stand together, the others in pairs."""
    whole, _, rest = f'{abs(amount or 0):.2f}'.partition('.')
    head, tail = whole[:-3], whole[-3:]
    pairs = [head[max(0, end - 2):end] for end in range(len(head), 0, -2)][::-1]
    return f'{"-" if (amount or 0) < 0 else ""}₹{",".join([*pairs, tail])}.{rest}'
