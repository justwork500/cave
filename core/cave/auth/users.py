"""Users: accounts, roles, password and second-factor checks, sign-in throttling, and the last-Admin rule."""

import hashlib
import hmac
import secrets
import sqlite3
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Literal

import pyotp
from pyotp.totp import TOTP

from cave import audit
from cave.auth.passwords import DUMMY_HASH, hash_password, verify_password
from cave.db import Database

Role = Literal["admin", "operator", "household", "guest", "auditor"]

LOCKOUT_ATTEMPTS = 5  # wrong tries for one username from one address
ACCOUNT_CEILING = 25  # wrong tries for one username from anywhere: stops guessing spread over many addresses
ADDRESS_CEILING = 25  # wrong tries from one address across usernames: stops one machine trying many accounts
LOCKOUT_WINDOW = timedelta(minutes=15)
RECOVERY_CODE_COUNT = 10
SUCCEEDED, FAILED, BLOCKED = 1, 0, -1


@dataclass(frozen=True)
class User:
    id: str
    username: str
    display_name: str
    role: Role
    enabled: bool
    expires_at: datetime | None
    has_totp: bool


class LoginError(Exception):
    def __init__(self, message: str, locked: bool = False) -> None:
        super().__init__(message)
        self.message, self.locked = message, locked


def _to_user(row: sqlite3.Row) -> User:
    return User(
        id=row["id"],
        username=row["username"],
        display_name=row["display_name"],
        role=row["role"],
        enabled=bool(row["enabled"]),
        expires_at=datetime.fromisoformat(row["expires_at"]) if row["expires_at"] else None,
        has_totp=row["totp_secret"] is not None,
    )


def create_user(db: Database, actor: str, username: str, password: str, role: Role, display_name: str = "") -> User:
    user_id = uuid.uuid4().hex
    db.execute(
        "INSERT INTO users (id, username, display_name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        (user_id, username, display_name or username, role, hash_password(password), datetime.now(UTC).isoformat()),
    )
    audit.record(db, actor, "user.create", f"user:{user_id}", None, {"username": username, "role": role})
    user = get_user(db, user_id)
    assert user is not None
    return user


def get_user(db: Database, user_id: str) -> User | None:
    row = db.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
    return _to_user(row) if row else None


def is_active(user: User, now: datetime) -> bool:
    return user.enabled and (user.expires_at is None or user.expires_at > now)


def _recent_failures(db: Database, username: str | None, now: datetime, ip: str | None = None) -> int:
    """Wrong tries in the lockout window for a username and/or an address, since that username last got in."""
    since = (now - LOCKOUT_WINDOW).isoformat()
    if username is not None:
        last_ok = db.execute(
            "SELECT max(at) FROM login_attempts WHERE username=? AND ok=1", (username,)
        ).fetchone()[0]
        since = max(since, last_ok) if last_ok else since
    where, args = ["ok=0", "at>?", "at<=?"], [since, now.isoformat()]
    for column, value in (("username", username), ("ip", ip)):
        if value is not None:
            where.append(f"{column}=?")
            args.append(value)
    return int(db.execute(f"SELECT count(*) FROM login_attempts WHERE {' AND '.join(where)}", args).fetchone()[0])


def _locked(db: Database, username: str, ip: str, now: datetime) -> bool:
    """Someone who only knows a username can lock themselves out, not the account's owner at their own address."""
    return (
        _recent_failures(db, username, now, ip) >= LOCKOUT_ATTEMPTS
        or _recent_failures(db, username, now) >= ACCOUNT_CEILING
        or _recent_failures(db, None, now, ip) >= ADDRESS_CEILING
    )


def check_password(db: Database, username: str, password: str, ip: str, now: datetime) -> User:
    def log(ok: int, reason: str | None = None) -> None:
        record_attempt(db, username, ip, now, ok, reason)

    if _locked(db, username, ip, now):
        log(BLOCKED)  # logged, but not counted: attempts while locked must not extend the lockout
        raise LoginError("Too many attempts. Try again in 15 minutes.", locked=True)
    row = db.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
    ok = verify_password(row["password_hash"] if row else DUMMY_HASH, password)
    user = _to_user(row) if row else None
    if not ok or user is None or not is_active(user, now):
        # the person is told the same thing every time; the log says which it was. A turned-off or expired account is
        # only named once the password was right, so the log can't be used to find out which passwords are wrong.
        reason = ("unknown_user" if user is None else "wrong_password" if not ok
                  else "disabled" if not user.enabled else "expired")
        log(FAILED, reason)
        raise LoginError("Wrong username or password.")
    log(SUCCEEDED)
    return user


def record_attempt(db: Database, username: str, ip: str, now: datetime, ok: int, reason: str | None = None) -> None:
    """ok is SUCCEEDED, FAILED (counts toward lockout) or BLOCKED (made while locked). reason says why it failed."""
    db.execute(
        "INSERT INTO login_attempts (username, at, ok, ip, reason) VALUES (?, ?, ?, ?, ?)",
        (username, now.isoformat(), ok, ip, reason),
    )


def mfa_required(user: User | None) -> bool:
    return user is not None and (user.role in ("admin", "operator") or user.has_totp)


def _hash_code(code: str) -> str:
    return hashlib.sha256(code.strip().lower().encode()).hexdigest()


def setup_totp(db: Database, user_id: str) -> tuple[str, list[str]]:
    secret = pyotp.random_base32()
    codes = [f"{secrets.token_hex(4)}-{secrets.token_hex(4)}" for _ in range(RECOVERY_CODE_COUNT)]
    user = get_user(db, user_id)
    assert user is not None
    with db.transaction() as conn:
        # shortcut: TOTP secret stored unencrypted in the DB; encrypt with a host key when secrets storage lands
        # pending until a code proves the app has it, so an interrupted enrollment can simply start again
        conn.execute("UPDATE users SET totp_pending=? WHERE id=?", (secret, user_id))
        conn.execute("DELETE FROM recovery_codes WHERE user_id=?", (user_id,))
        conn.executemany(
            "INSERT INTO recovery_codes (user_id, code_hash) VALUES (?, ?)",
            [(user_id, _hash_code(c)) for c in codes],
        )
    audit.record(db, f"user:{user_id}", "user.mfa_setup", f"user:{user_id}")
    return TOTP(secret).provisioning_uri(name=user.username, issuer_name="CAVE"), codes


def _matching_step(secret: str, code: str, after: int | None, at: datetime) -> int | None:
    """The 30-second step (this one, or one either side for clock drift) whose code this is, if it is newer than
    the last step a sign-in used: a code that has been used once, or any older one, doesn't match."""
    if not (code.isdigit() and len(code) == 6):
        return None
    totp = TOTP(secret)
    current = int(at.timestamp()) // totp.interval
    for step in (current + 1, current, current - 1):
        if (after is None or step > after) and hmac.compare_digest(totp.generate_otp(step), code):
            return step
    return None


def _use_step(db: Database, user_id: str, step: int) -> bool:
    """Claim a step. Two sign-ins racing with the same code: only the first changes a row."""
    cur = db.execute(
        "UPDATE users SET totp_last_step=? WHERE id=? AND (totp_last_step IS NULL OR totp_last_step<?)",
        (step, user_id, step),
    )
    return cur.rowcount == 1


def verify_second_factor(db: Database, user_id: str, code: str, at: datetime | None = None) -> bool:
    at = at or datetime.now(UTC)
    row = db.execute(
        "SELECT totp_secret, totp_pending, totp_last_step FROM users WHERE id=?", (user_id,)
    ).fetchone()
    if row and not row["totp_secret"] and row["totp_pending"]:
        # first code after enrollment: only the app's code proves it; recovery codes wait until then
        step = _matching_step(row["totp_pending"], code, None, at)
        if step is None:
            return False
        db.execute(
            "UPDATE users SET totp_secret=totp_pending, totp_pending=NULL, totp_last_step=? WHERE id=?",
            (step, user_id),
        )
        audit.record(db, f"user:{user_id}", "user.mfa_confirmed", f"user:{user_id}")
        return True
    if not row or not row["totp_secret"]:
        return False
    step = _matching_step(row["totp_secret"], code, row["totp_last_step"], at)
    if step is not None:
        return _use_step(db, user_id, step)
    cur = db.execute(
        "UPDATE recovery_codes SET used_at=? WHERE user_id=? AND code_hash=? AND used_at IS NULL",
        (datetime.now(UTC).isoformat(), user_id, _hash_code(code)),
    )
    return cur.rowcount == 1


def reset_password(db: Database, actor: str, username: str, new_password: str) -> User:
    """Set a new password without the old one (for someone locked out; run on the machine itself). Signs the user
    out everywhere and clears their sign-in lockout. The password itself is never written to the audit log."""
    row = db.execute("SELECT id FROM users WHERE username=?", (username,)).fetchone()
    if row is None:
        raise KeyError(username)
    with db.transaction() as conn:
        conn.execute("UPDATE users SET password_hash=? WHERE id=?", (hash_password(new_password), row["id"]))
        conn.execute("DELETE FROM sessions WHERE user_id=?", (row["id"],))
        conn.execute("DELETE FROM login_attempts WHERE username=?", (username,))
    audit.record(db, actor, "user.password_reset", f"user:{row['id']}")
    user = get_user(db, row["id"])
    assert user is not None
    return user


class LastAdminError(Exception):
    pass


def list_users(db: Database) -> list[User]:
    return [_to_user(r) for r in db.execute("SELECT * FROM users ORDER BY username").fetchall()]


def update_user(
    db: Database,
    actor: str,
    user_id: str,
    *,
    display_name: str | None = None,
    role: Role | None = None,
    enabled: bool | None = None,
    expires_at: datetime | None = None,
    clear_expiry: bool = False,
) -> User:
    """Change a user. Refuses to leave CAVE without an enabled Admin. clear_expiry removes the account's expiry."""
    old = get_user(db, user_id)
    if old is None:
        raise KeyError(user_id)
    new_role = role or old.role
    new_enabled = old.enabled if enabled is None else enabled
    new_expiry = None if clear_expiry else (expires_at or old.expires_at)
    with db.transaction() as conn:
        at = datetime.now(UTC)
        still_admin = new_role == "admin" and new_enabled and (new_expiry is None or new_expiry > at)
        if old.role == "admin" and is_active(old, at) and not still_admin:
            others = conn.execute(
                "SELECT count(*) FROM users WHERE role='admin' AND enabled=1 AND id<>? "
                "AND (expires_at IS NULL OR expires_at>?)",
                (user_id, at.isoformat()),
            ).fetchone()[0]
            if others == 0:
                raise LastAdminError("CAVE needs at least one enabled Admin.")
        conn.execute(
            "UPDATE users SET display_name=?, role=?, enabled=?, expires_at=? WHERE id=?",
            (
                old.display_name if display_name is None else display_name,
                new_role,
                int(new_enabled),
                new_expiry.isoformat() if new_expiry else None,
                user_id,
            ),
        )
    new = get_user(db, user_id)
    assert new is not None
    fields = ("display_name", "role", "enabled", "expires_at")
    audit.record(
        db, actor, "user.update", f"user:{user_id}",
        {f: str(getattr(old, f)) for f in fields}, {f: str(getattr(new, f)) for f in fields},
    )
    return new


def delete_user(db: Database, actor: str, user_id: str) -> User:
    """Remove a user, their sessions, group memberships, tokens and notifications. Refuses to remove the last
    enabled Admin. Access they held directly is removed too, and each loss is audited like any access change."""
    old = get_user(db, user_id)
    if old is None:
        raise KeyError(user_id)
    at = datetime.now(UTC)
    with db.transaction() as conn:
        if old.role == "admin" and is_active(old, at):
            others = conn.execute(
                "SELECT count(*) FROM users WHERE role='admin' AND enabled=1 AND id<>? "
                "AND (expires_at IS NULL OR expires_at>?)",
                (user_id, at.isoformat()),
            ).fetchone()[0]
            if others == 0:
                raise LastAdminError("CAVE needs at least one enabled Admin.")
        held = conn.execute(
            "SELECT item_id FROM assignments WHERE target_kind='user' AND target_id=? ORDER BY item_id", (user_id,)
        ).fetchall()
        conn.execute("DELETE FROM assignments WHERE target_kind='user' AND target_id=?", (user_id,))
        conn.execute("DELETE FROM users WHERE id=?", (user_id,))
    for r in held:
        audit.record(db, actor, "item.assignments", f"item:{r['item_id']}", [["user", user_id]], [])
    fields = ("username", "display_name", "role", "enabled", "expires_at")
    audit.record(db, actor, "user.delete", f"user:{user_id}", {f: str(getattr(old, f)) for f in fields}, None)
    return old
