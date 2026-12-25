"""Passwords and sealed secrets: scrypt for passwords, AES-256-GCM for everything that is sealed."""

import asyncio
import hashlib
import hmac
import os
import secrets
import unicodedata
from base64 import b64decode, b64encode
from concurrent.futures import ThreadPoolExecutor
from functools import partial

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.hashes import SHA256
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from .config import config

IV, TAG = 12, 16


def token() -> str:
    return secrets.token_hex(32)


def sha256(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


#: Working out a key takes 64 MB, so only a few are worked out at a time, however many people ask.
_slowly = ThreadPoolExecutor(4, 'password')


async def _key_of(password: str, salt: bytes) -> bytes:
    """Slow on purpose, so it runs beside everything else."""
    plain = unicodedata.normalize('NFKC', password).encode()
    work = partial(hashlib.scrypt, plain, salt=salt, n=2**16, r=8, p=1, maxmem=128 * 2**20, dklen=32)
    return await asyncio.get_running_loop().run_in_executor(_slowly, work)


def _seal(key: bytes, text: str) -> str:
    iv = os.urandom(IV)
    body = AESGCM(key).encrypt(iv, text.encode(), None)
    return b64encode(iv + body[-TAG:] + body[:-TAG]).decode()


def _open(key: bytes, sealed: str) -> str | None:
    raw = b64decode(sealed)
    iv, tag, body = raw[:IV], raw[IV:IV + TAG], raw[IV + TAG:]
    try:
        return AESGCM(key).decrypt(iv, body + tag, None).decode()
    except InvalidTag:
        return None


# With a password. Opening gives None when the password is wrong.

async def seal_with_password(password: str, text: str) -> str:
    salt = os.urandom(16)
    return f'{b64encode(salt).decode()}.{_seal(await _key_of(password, salt), text)}'


async def open_with_password(password: str, sealed: str) -> str | None:
    salt, body = sealed.split('.')
    return _open(await _key_of(password, b64decode(salt)), body)


async def hash_password(password: str) -> str:
    salt = os.urandom(16)
    return f'{b64encode(salt).decode()}.{b64encode(await _key_of(password, salt)).decode()}'


async def verify_password(password: str, hashed: str) -> bool:
    salt, key = hashed.split('.')
    return hmac.compare_digest(await _key_of(password, b64decode(salt)), b64decode(key))


# With the token in somebody's cookie.

def _token_key(given: str) -> bytes:
    return HKDF(algorithm=SHA256(), length=32, salt=None, info=b'pa-session').derive(given.encode())


def seal_with_token(given: str, text: str) -> str:
    return _seal(_token_key(given), text)


def open_with_token(given: str, sealed: str) -> str | None:
    return _open(_token_key(given), sealed)


# With a key file on this computer: for secrets PA needs while nobody is signed in, such as its way into Google.

_own_key: bytes | None = None


def _key_from_file() -> bytes:
    global _own_key
    if _own_key is None:
        config.key_file.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        try:
            file = os.open(config.key_file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            pass
        else:
            with os.fdopen(file, 'wb') as f:
                f.write(os.urandom(32))
        key = config.key_file.read_bytes()
        if len(key) != 32:
            raise RuntimeError(f'{config.key_file} is not a key PA wrote')
        _own_key = key
    return _own_key


def seal_here(text: str) -> str:
    return _seal(_key_from_file(), text)


def open_here(sealed: str) -> str | None:
    """None when it was sealed on another computer, or the key file is gone."""
    return _open(_key_from_file(), sealed)
