"""Starting, stopping and re-reading the MQTT connection while CAVE runs, so settings saved in the console apply now."""

import asyncio
import contextlib
import logging
from pathlib import Path
from typing import Any

import yaml
from fastapi import FastAPI

from cave.config.store import write_atomic
from cave.envconfig import env_secret
from cave.integrations.mqtt import config as mqtt_config
from cave.integrations.mqtt.client import MqttService

log = logging.getLogger(__name__)
CREDENTIAL = ("mqtt", "broker_password")


def password(app: FastAPI) -> tuple[str | None, str]:
    """The broker password and where it comes from. One saved in the console wins over CAVE_MQTT_PASSWORD."""
    saved = app.state.credentials.get(*CREDENTIAL)
    if saved is not None:
        return saved, "console"
    env = env_secret("CAVE_MQTT_PASSWORD")
    return (env, "environment") if env is not None else (None, "none")


def _report_exit(task: "asyncio.Task[None]") -> None:
    if not task.cancelled() and task.exception() is not None:
        log.error("MQTT stopped unexpectedly: %s", task.exception())


async def start(app: FastAPI) -> None:
    """Loads config/mqtt.yaml and connects. A broken file never stops CAVE: the error is kept for the console."""
    app.state.mqtt, app.state.mqtt_error = None, None
    try:
        cfg = mqtt_config.load(app.state.settings.config_dir / "mqtt.yaml")
    except mqtt_config.ConfigError as e:
        log.error("MQTT not started: %s", e)
        app.state.mqtt_error = str(e)
        return
    if cfg is None:
        return
    service = MqttService(cfg, app.state.db, app.state.states, password(app)[0])
    app.state.mqtt = service
    app.state.mqtt_task = asyncio.create_task(service.run())
    app.state.mqtt_task.add_done_callback(_report_exit)


async def stop(app: FastAPI) -> None:
    task: asyncio.Task[None] | None = getattr(app.state, "mqtt_task", None)
    app.state.mqtt_task = None
    if task is not None:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task


async def restart(app: FastAPI) -> None:
    await stop(app)
    await start(app)


def read_raw(config_dir: Path) -> dict[str, Any]:
    path = config_dir / "mqtt.yaml"
    if not path.exists():
        return {}
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    return data if isinstance(data, dict) else {}


def write_broker(config_dir: Path, broker: dict[str, Any], discovery_prefix: str) -> None:
    """Sets the broker and discovery prefix in mqtt.yaml and keeps everything else (the hand-written entities).
    Comments in the file are not kept. The password is never written here."""
    raw = read_raw(config_dir)
    raw["broker"] = {k: v for k, v in broker.items() if v not in (None, "")}
    raw["discovery_prefix"] = discovery_prefix
    write_atomic(config_dir / "mqtt.yaml", yaml.safe_dump(raw, sort_keys=False, allow_unicode=True))
