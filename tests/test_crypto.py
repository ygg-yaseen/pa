"""What PA sealed before it was written in Python still opens."""

import asyncio
from base64 import b64decode

from base import crypto

PASSWORD = 'pässword-made-up'
SEALED = 'oQwYEkv3pEeVr7AU4OX+Qg==.mT/bjp3KgrBkHYIyvUpMZe9wziSpFrrZP8EMVbzDkQFI5+PH1R0='
HASHED = 'QC6LOuHbEr6eWXBmAhUJYg==.PEYkgf0CJL5MkVLnHlraT7G91QLeYwhUiTvKsdHQVX8='
WITH_TOKEN = '17RCJTQPdc2gpqLSxMoueh8zYJJMXSYqLz/U3TVesVvDBRVP650='
WITH_FILE = '55ajnlNBLHzCTupfHtw4oZhT9ltU/YAN45nTEvYRFLmUCwm2JrFvG8GFK3IIbqBJlA=='


def test_passwords():
    async def check():
        assert await crypto.open_with_password(PASSWORD, SEALED) == 'secret ✓'
        assert await crypto.open_with_password('wrong', SEALED) is None
        assert await crypto.verify_password(PASSWORD, HASHED)
        assert not await crypto.verify_password('wrong', HASHED)
        again = await crypto.seal_with_password('new', 'text')
        assert await crypto.open_with_password('new', again) == 'text'
        assert await crypto.verify_password('new', await crypto.hash_password('new'))
    asyncio.run(check())


def test_the_token_of_a_session():
    assert crypto.open_with_token('ab' * 32, WITH_TOKEN) == 'secret ✓'
    assert crypto.open_with_token('cd' * 32, WITH_TOKEN) is None


def test_the_key_file(monkeypatch, tmp_path):
    monkeypatch.setattr(crypto, '_own_key', b64decode('iZNjRu4af03QL7IUpyNb1xNO9e8OHaJHLQW0ErA9Doc='))
    assert crypto.open_here(WITH_FILE) == 'from the key file ✓'
    monkeypatch.setattr(crypto, '_own_key', None)
    monkeypatch.setattr(crypto.config, 'key_file', tmp_path / 'PA' / 'secret.key')
    assert crypto.open_here(WITH_FILE) is None  # another computer
    assert crypto.open_here(crypto.seal_here('mine')) == 'mine'
    assert crypto.config.key_file.stat().st_mode & 0o777 == 0o600
    assert crypto.config.key_file.parent.stat().st_mode & 0o777 == 0o700
