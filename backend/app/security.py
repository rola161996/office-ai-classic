from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from pathlib import Path

from .config import settings

TOKEN_COOKIE = "zavro_session"
_SCRYPT_N = 2**14
_SCRYPT_R = 8
_SCRYPT_P = 1


def _validate_secret(raw: bytes, source: str) -> bytes:
    key = raw.strip() if isinstance(raw, (bytes, bytearray)) else str(raw).encode("utf-8").strip()
    if len(key) < 32:
        raise RuntimeError(
            f"{source} tidak valid/terlalu pendek (<32 byte). "
            "Gunakan secret acak minimal 32 byte; jangan pakai nilai kosong/default."
        )
    return key


def _secret_key() -> bytes:
    key_file: Path = settings.data_dir / "secret.key"
    if settings.secret_key:
        return _validate_secret(settings.secret_key.encode("utf-8"), "ZAVRO_SECRET_KEY")
    if key_file.exists():
        return _validate_secret(key_file.read_bytes(), str(key_file))
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    key = secrets.token_urlsafe(48).encode("utf-8")
    fd = os.open(key_file, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
    try:
        os.write(fd, key)
    finally:
        os.close(fd)
    key_file.chmod(0o600)
    return key


SECRET = _secret_key()


def _b64e(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64d(text: str) -> bytes:
    pad = "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode(text + pad)


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"), salt=salt, n=_SCRYPT_N, r=_SCRYPT_R, p=_SCRYPT_P, dklen=32
    )
    return "scrypt${}${}${}${}${}".format(
        _SCRYPT_N, _SCRYPT_R, _SCRYPT_P, _b64e(salt), _b64e(digest)
    )


def verify_password(password: str, encoded: str) -> bool:
    try:
        scheme, n, r, p, salt_b64, hash_b64 = encoded.split("$")
        if scheme != "scrypt":
            return False
        digest = hashlib.scrypt(
            password.encode("utf-8"),
            salt=_b64d(salt_b64),
            n=int(n),
            r=int(r),
            p=int(p),
            dklen=len(_b64d(hash_b64)),
        )
        return hmac.compare_digest(digest, _b64d(hash_b64))
    except Exception:
        return False


def create_token(subject: str, hours: int | None = None, session_version: int = 0) -> str:
    hours = hours if hours is not None else settings.session_hours
    payload = {
        "sub": subject,
        "iat": int(time.time()),
        "exp": int(time.time() + hours * 3600),
        "ver": int(session_version),
    }
    body = _b64e(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = hmac.new(SECRET, body.encode("ascii"), hashlib.sha256).digest()
    return f"{body}.{_b64e(sig)}"


def decode_token(token: str) -> dict | None:
    try:
        body, sig = token.split(".")
        expected = hmac.new(SECRET, body.encode("ascii"), hashlib.sha256).digest()
        if not hmac.compare_digest(expected, _b64d(sig)):
            return None
        payload = json.loads(_b64d(body))
        if int(payload.get("exp", 0)) < time.time():
            return None
        return payload
    except Exception:
        return None
