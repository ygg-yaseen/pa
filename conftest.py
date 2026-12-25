"""Tests run on throw-away databases only. This file is read before any test, and so before anything from PA."""

import os

os.environ['PA_CONTROL_DB'] = f'patest_{os.getpid()}_'

import pytest  # noqa: E402

from tests.harness import Pa  # noqa: E402


@pytest.fixture(scope='module')
def fresh():
    """PA as it is on the first day: no master password, no databases."""
    with Pa() as pa:
        yield pa


@pytest.fixture(scope='module')
def pa():
    """PA with the database `alice`, and alice signed in."""
    with Pa() as pa:
        pa.sign_up()
        yield pa
