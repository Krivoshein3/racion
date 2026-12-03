"""Password hashing and opaque, revocable sessions. No plaintext passwords/tokens in DB."""
import hashlib
import hmac
import secrets
import threading
import time
from collections import defaultdict, deque

SESSION_SECONDS = 7 * 24 * 60 * 60
SCRYPT_N, SCRYPT_R, SCRYPT_P = 2 ** 17, 8, 1
KDF_WORKERS = threading.BoundedSemaphore(2)


def hash_password(password):
    salt = secrets.token_bytes(16)
    with KDF_WORKERS:
        digest = hashlib.scrypt(password.encode('utf-8'), salt=salt, n=SCRYPT_N,
                                r=SCRYPT_R, p=SCRYPT_P, maxmem=256 * 1024 * 1024, dklen=32)
    return f'scrypt${SCRYPT_N}$8$1${salt.hex()}${digest.hex()}'


def verify_password(password, encoded):
    try:
        algorithm, n, r, p, salt, expected = encoded.split('$')
        if (algorithm, n, r, p) != ('scrypt', str(SCRYPT_N), '8', '1'):
            return False
        with KDF_WORKERS:
            digest = hashlib.scrypt(password.encode('utf-8'), salt=bytes.fromhex(salt),
                n=SCRYPT_N, r=8, p=1, maxmem=256 * 1024 * 1024, dklen=32)
        return hmac.compare_digest(digest.hex(), expected)
    except (ValueError, TypeError):
        return False


def token_hash(token):
    return hashlib.sha256(token.encode('ascii')).hexdigest()


def new_session(db, user_id):
    token = secrets.token_urlsafe(32)
    expires = int(time.time()) + SESSION_SECONDS
    db.execute('DELETE FROM sessions WHERE expires_at<=?', (int(time.time()),))
    db.execute('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)', (token_hash(token), user_id, expires))
    return token, expires


class RateLimiter:
    """Single-instance throttling; expired entries are pruned and size is bounded."""
    def __init__(self):
        self.lock = threading.Lock()
        self.events = defaultdict(deque)

    def allow(self, key, limit=20, window=60):
        now = time.monotonic()
        with self.lock:
            if len(self.events) >= 10000:
                self.events = defaultdict(deque, {k: v for k, v in self.events.items() if v and v[-1] > now - 300})
                if len(self.events) >= 10000:
                    return False
            events = self.events[key]
            while events and events[0] <= now - window:
                events.popleft()
            if len(events) >= limit:
                return False
            events.append(now)
            return True
