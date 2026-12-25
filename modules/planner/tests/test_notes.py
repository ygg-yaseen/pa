import re
from urllib.parse import quote

FRI = '2026-12-25'


def test_a_note_for_each_day_found_by_its_words(planner):
    p = planner
    assert p.ok('GET', f'/notes/{FRI}') == {'text': ''}
    text = f'Christmas lunch at home.\n\n{"Long talk about many things. " * 20}Idea: a red kite for Anna, 100% sure.'
    p.ok('PUT', f'/notes/{FRI}', {'text': text})
    p.ok('PUT', '/notes/2026-12-24', {'text': 'Red wine'})
    assert p.ok('GET', f'/notes/{FRI}') == {'text': text}

    def found(words):
        return p.ok('GET', f'/search?q={quote(words)}')['notes']
    assert [n['day'] for n in found('red')] == [FRI, '2026-12-24']
    assert re.fullmatch(r'….*a red kite for Anna, 100% sure\.', found('kite ANNA')[0]['text'])
    assert len(found('100%')) == 1
    assert len(found('0%0')) == 0
    assert re.fullmatch(r'Christmas lunch at home\. Long talk .*…', found('lunch')[0]['text'])
    p.ok('PUT', f'/notes/{FRI}', {'text': '  \n'})
    assert p.ok('GET', f'/notes/{FRI}') == {'text': ''}
    assert p.call('PUT', f'/notes/{FRI}', {'text': 'x' * 50_001}).status == 400
    assert p.call('GET', '/notes/today').status == 404
