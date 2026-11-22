"""A minimal NUT (Network UPS Tools) client: the text protocol of upsd on port 3493, read-only."""

import asyncio
import re
from collections.abc import Awaitable, Callable

PORT = 3493
TIMEOUT_SECONDS = 5.0
MAX_LINES = 2000


class NutError(Exception):
    """Its message is one of a few fixed texts: "no answer", "refused <ERR word>", "too large"."""


Exchange = Callable[[str, list[str]], Awaitable[list[list[str]]]]


def parse_line(line: str) -> list[str]:
    r"""Split on spaces; a "quoted value" is one word, with \" and \\ unescaped."""
    words = re.findall(r'"((?:[^"\\]|\\.)*)"|(\S+)', line)
    return [re.sub(r'\\(["\\])', r"\1", quoted) if quoted or not bare else bare for quoted, bare in words]


async def _read(reader: asyncio.StreamReader, command: str, budget: list[int]) -> list[list[str]]:
    lists = command.startswith("LIST ")
    rows: list[list[str]] = []
    while True:
        try:
            raw = await reader.readline()
        except ValueError:  # a line longer than the reader's limit
            raise NutError("too large") from None
        if not raw:
            raise NutError("no answer")
        budget[0] -= 1
        if budget[0] < 0:
            raise NutError("too large")
        words = parse_line(raw.decode("utf-8", "replace").strip())
        if not words:
            continue
        if words[0] == "ERR":
            raise NutError(f"refused {words[1] if len(words) > 1 else 'unknown'}")
        if not lists:
            return [words]
        if words[0] == "END":
            return rows
        if words[0] != "BEGIN":
            rows.append(words)


async def exchange(host: str, commands: list[str]) -> list[list[str]]:
    """One connection: every command's reply lines in order (BEGIN/END lines left out), then LOGOUT."""
    budget = [MAX_LINES]
    try:
        async with asyncio.timeout(TIMEOUT_SECONDS):
            reader, writer = await asyncio.open_connection(host, PORT)
            try:
                result: list[list[str]] = []
                for command in commands:
                    writer.write(f"{command}\n".encode())
                    await writer.drain()
                    result += await _read(reader, command, budget)
                writer.write(b"LOGOUT\n")
                await writer.drain()
                return result
            finally:
                writer.close()
                try:
                    await writer.wait_closed()
                except OSError:
                    pass
    except (TimeoutError, OSError):
        raise NutError("no answer") from None
