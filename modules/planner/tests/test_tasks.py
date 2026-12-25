"""Tasks, steps and lists."""

import pytest

TODAY = '2026-12-25'


def short(tasks):
    return [f'{"  " if t["parent_id"] else ""}{t["title"]}' + (f' {t["due"]}' if t['due'] else '') + (f' {t["due_time"]}' if t['due_time'] else '')
            + (' ✓' if t['done_at'] else '') for t in tasks]


class Tasks:
    def __init__(self, planner):
        self.planner, self.ok, self.call, self.add = planner, planner.ok, planner.call, planner.task

    def open(self):
        return self.ok('GET', '/tasks?open=1')

    def now(self):
        return short(self.open())

    def finish(self, id, done=True, today=TODAY):
        return self.ok('POST', f'/tasks/{id}/done', {'done': done, 'today': today})

    def undo(self, done):
        self.ok('POST', '/undo', {'undo': done['undo']})


@pytest.fixture
def tasks(clean):
    return Tasks(clean)


def test_add_change_finish_delete_and_undo(tasks):
    assert [(x['name'], x['open']) for x in tasks.ok('GET', '/meta')['lists']] == [('My tasks', 0)]
    a = tasks.add('Buy milk', due=TODAY, due_time='18:30', priority=2, minutes=15)
    tasks.add('Call mum')
    assert tasks.now() == ['Buy milk 2026-12-25 18:30', 'Call mum']
    assert tasks.ok('GET', '/meta')['lists'][0]['open'] == 2
    milk = tasks.ok('GET', '/tasks?from=2026-12-25&to=2026-12-25')
    assert [(t['priority'], t['minutes'], t['reminders'], t['rule']) for t in milk] == [(2, 15, None, None)]

    tasks.ok('PATCH', f'/tasks/{a["id"]}', {'due': None})  # without a day there is no time either
    assert tasks.now() == ['Buy milk', 'Call mum']
    done = tasks.finish(a['id'])
    assert tasks.now() == ['Call mum']
    assert short(tasks.ok('GET', '/tasks/finished')) == ['Buy milk ✓']
    assert short(tasks.ok('GET', '/tasks?since=2020-01-01T00:00:00%2B05:30')) == ['Buy milk ✓']
    tasks.undo(done)
    assert tasks.now() == ['Buy milk', 'Call mum']
    gone = tasks.ok('DELETE', f'/tasks/{a["id"]}')
    assert tasks.now() == ['Call mum']
    tasks.undo(gone)
    assert tasks.now() == ['Buy milk', 'Call mum']
    assert len(tasks.ok('GET', '/search?q=milk')['tasks']) == 1


def test_several_tasks_move_at_once_and_back_again(tasks):
    a, b, c = (tasks.add('A', due='2026-12-01', due_time='09:00'), tasks.add('B', due='2026-12-02'), tasks.add('C', due='2026-12-03'))
    tasks.finish(c['id'])
    moved = tasks.ok('POST', '/tasks/move', {'ids': [a['id'], b['id'], c['id']], 'due': TODAY})
    assert tasks.now() == ['A 2026-12-25 09:00', 'B 2026-12-25']
    assert short(tasks.ok('GET', '/tasks/finished')) == ['C 2026-12-03 ✓']
    tasks.undo(moved)
    assert tasks.now() == ['A 2026-12-01 09:00', 'B 2026-12-02']


def test_steps_belong_to_their_task(tasks):
    trip = tasks.add('Plan the trip', steps=[{'title': 'Book the train'}, {'title': 'Pack'}])['id']
    assert tasks.now() == ['Plan the trip', '  Book the train', '  Pack']
    train = tasks.open()[1]['id']
    tasks.finish(train)
    assert tasks.now() == ['Plan the trip', '  Book the train ✓', '  Pack']
    tasks.finish(trip)
    assert tasks.open() == []
    assert short(tasks.ok('GET', '/tasks/finished?limit=1')) == ['Plan the trip ✓', '  Book the train ✓', '  Pack ✓']
    tasks.finish(trip, False)  # the step that was finished before stays finished
    assert tasks.now() == ['Plan the trip', '  Book the train ✓', '  Pack']
    assert tasks.call('POST', '/tasks', {'title': 'x', 'parent_id': train}).status == 400
    # the editor sends the steps as they should be
    changed = tasks.ok('PATCH', f'/tasks/{trip}', {'title': 'Plan the big trip', 'steps': [{'title': 'Ask for leave'}, {'id': train, 'title': 'Book the night train', 'done': False}]})
    assert tasks.now() == ['Plan the big trip', '  Ask for leave', '  Book the night train']
    assert short(tasks.ok('GET', '/search?q=night%20trip')['tasks']) == ['Plan the big trip', '  Ask for leave', '  Book the night train']
    tasks.undo(changed)
    assert tasks.now() == ['Plan the trip', '  Book the train ✓', '  Pack']
    tasks.ok('DELETE', f'/tasks/{trip}')
    assert tasks.open() == []


def test_a_repeating_task_comes_back_steps_included(tasks):
    bins = tasks.add('Bins out', due='2026-12-23', due_time='20:00', rule='FREQ=WEEKLY', steps=[{'title': 'Paper'}])['id']
    done = tasks.finish(bins)
    assert done['next'] == '2026-12-30'
    assert tasks.now() == ['Bins out 2026-12-30 20:00', '  Paper']
    tasks.undo(done)
    assert tasks.now() == ['Bins out 2026-12-23 20:00', '  Paper']
    # put off once, it still goes back to Wednesdays
    tasks.ok('PATCH', f'/tasks/{bins}', {'due': '2026-12-26'})
    tasks.finish(bins, today='2026-12-26')
    assert tasks.now() == ['Bins out 2026-12-30 20:00', '  Paper']


def test_tasks_can_be_put_in_order_and_moved_between_lists(tasks):
    a, b, c = (tasks.add(x, **more)['id'] for x, more in (('A', {}), ('B', {}), ('C', {'steps': [{'title': 'c1'}]})))
    mine = tasks.ok('GET', '/meta')['lists'][0]['id']

    def order():
        return ''.join(t['title'] for t in tasks.open() if not t['parent_id'])
    tasks.ok('POST', f'/tasks/{c}/place', {'list_id': mine, 'before': a})
    assert order() == 'CAB'
    for i in range(70):  # until no number is left between two neighbours
        tasks.ok('POST', f'/tasks/{c if i % 2 else b}/place', {'list_id': mine, 'before': a})
        assert order() == ('BCA' if i % 2 else 'CBA')
    home = tasks.ok('POST', '/lists', {'name': 'Home', 'color': '#00b894'})['id']
    moved = tasks.ok('POST', f'/tasks/{c}/place', {'list_id': home, 'before': None})
    assert sorted(t['title'] for t in tasks.open() if t['list_id'] == home) == ['C', 'c1']
    tasks.undo(moved)
    assert not [t for t in tasks.open() if t['list_id'] == home]
    tasks.ok('PATCH', f'/lists/{home}', {'name': 'House'})
    assert [(x['name'], x['color']) for x in tasks.ok('GET', '/meta')['lists']][1] == ('House', '#00b894')
    tasks.ok('DELETE', f'/lists/{home}')
    assert tasks.call('DELETE', f'/lists/{mine}').status == 409


@pytest.mark.parametrize(('wrong', 'status'), [
    ({'title': '  '}, 400), ({'due': '2026-02-30'}, 400), ({'due': TODAY, 'due_time': '25:00'}, 400), ({'rule': 'FREQ=HOURLY', 'due': TODAY}, 400),
    ({'minutes': 3}, 400), ({'list_id': 999}, 404), ({'parent_id': 999}, 404), ({'done_at': TODAY}, 400),
])
def test_wrong_tasks_are_refused(tasks, wrong, status):
    assert tasks.call('POST', '/tasks', {'title': 'x'} | wrong).status == status


def test_a_task_that_is_not_there(tasks):
    assert tasks.call('POST', '/tasks/999/done', {'done': True}).status == 404
