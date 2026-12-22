"""Websocket commands used by the panel, the card and the editor."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
import contextlib
import json
import time
from typing import Any

from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.loader import async_get_integration
from homeassistant.util import dt as dt_util
import voluptuous as vol

from . import license as lic
from .const import (
    DATA_ASK,
    DATA_DIAGNOSTICS,
    DATA_VOICE,
    DOMAIN,
    MAIN_PLAN,
    SIGNAL_ANNOUNCE,
    SIGNAL_ASK,
    SIGNAL_BUILDING_UPDATED,
    SIGNAL_PLANS_UPDATED,
    SIGNAL_RELOAD,
    SIGNAL_STYLE,
)
from .diagnostics_report import DiagnosticsError, DiagnosticsReporter
from .locate.recorder import ws_locate_rec
from .locate.ws import COMMANDS as LOCATE_COMMANDS
from .packs import MAX_PACK_SIZE, PackError, expired, module_sha, parts_of, verify_pack
from .schema import BUILDING_SCHEMA, IMAGE_DATA, empty_building
from .screens import KINDS, screens_of
from .storage import FloorplanData, PlanData, complete
from .timetravel import ws_timetravel_history
from .voice import SENTENCE_MODES, AskBroker, VoiceSettings, async_converse_here

_IMAGE_ID = vol.All(str, vol.Length(min=1, max=64), vol.Match(r"^[A-Za-z0-9_\-.]+$"))
# a floor plan; every command without one means the main plan (as older frontends send them)
_PLAN_ID = vol.All(str, vol.Match(r"^[a-z0-9_]{1,32}$"))
_PLAN = vol.Optional("plan", default=MAIN_PLAN)
_PLAN_NAME = vol.All(str, vol.Length(min=1, max=60))
_PLAN_ICON = vol.Any(None, vol.All(str, vol.Length(max=16)))
_SITE = vol.Any(
    None,
    vol.Schema(
        {
            vol.Required("on"): bool,
            vol.Required("x"): vol.Coerce(float),
            vol.Required("y"): vol.Coerce(float),
            vol.Required("rot"): vol.Coerce(float),
        }
    ),
)


@callback
def async_register_commands(hass: HomeAssistant) -> None:
    """Register all websocket commands."""
    for command in (
        ws_get_building,
        ws_save_building,
        ws_save_building_part,
        ws_subscribe_building,
        ws_get_image,
        ws_set_image,
        ws_delete_image,
        ws_history_list,
        ws_history_snapshot,
        ws_history_restore,
        ws_plans_list,
        ws_plans_subscribe,
        ws_plans_create,
        ws_plans_update,
        ws_plans_order,
        ws_plans_delete,
        ws_plans_restore,
        ws_plans_locate,
        ws_packs_list,
        ws_packs_import,
        ws_packs_remove,
        ws_packs_install,
        ws_modules_code,
        ws_modules_review,
        ws_modules_approve,
        ws_license_get,
        ws_license_activate,
        ws_license_remove,
        ws_license_refresh,
        ws_license_trial_start,
        ws_backup_export,
        ws_backup_import,
        ws_backup_import_part,
        ws_timetravel_history,
        ws_diagnostics_get,
        ws_diagnostics_set,
        ws_diagnostics_delete,
        ws_diagnostics_client,
        ws_voice_subscribe,
        ws_screens_list,
        ws_screens_reload,
        ws_voice_answer,
        ws_voice_settings,
        ws_voice_settings_set,
        ws_voice_converse,
        ws_locate_rec,
        ws_previews_get,
    ):
        websocket_api.async_register_command(hass, command)
    for command in LOCATE_COMMANDS:
        websocket_api.async_register_command(hass, command)


def _data(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict) -> FloorplanData | None:
    data: FloorplanData | None = hass.data.get(DOMAIN)
    if data is None:
        connection.send_error(msg["id"], "not_loaded", "NeonPlan 3D is not set up")
    return data


def _plan(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict) -> PlanData | None:
    if (data := _data(hass, connection, msg)) is None:
        return None
    plan = data.plan(msg["plan"])
    if plan is None:
        connection.send_error(msg["id"], "not_found", "Floor plan not found")
    return plan


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/building/get", _PLAN: _PLAN_ID})
@websocket_api.async_response
async def ws_get_building(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Return the building, its revision and the running integration version.

    The frontend compares the version with its own: after an update the new frontend files are served
    at once, but the backend (and its validation) only changes with a restart.
    """
    if (plan := _plan(hass, connection, msg)) is None:
        return
    integration = await async_get_integration(hass, DOMAIN)
    connection.send_result(
        msg["id"],
        {"building": plan.building, "revision": plan.revision, "plan": plan.id, "version": str(integration.version)},
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): "neonplan3d/building/save",
        vol.Required("building"): BUILDING_SCHEMA,
        _PLAN: _PLAN_ID,
        # the revision the edit was made on: a save over a newer plan (saved elsewhere meanwhile) is refused
        vol.Optional("base_revision"): vol.Coerce(int),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_save_building(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Replace the building, unless it was edited on an older revision than the one stored (#1059)."""
    if (plan := _plan(hass, connection, msg)) is None:
        return
    base = msg.get("base_revision")
    if base is not None and base != plan.revision:
        # a phone that slept in the background overnight would otherwise write its old plan over the newer one
        text = f"The plan was saved elsewhere meanwhile (revision {plan.revision})."
        connection.send_error(msg["id"], "stale_plan", text)
        return
    revision = await plan.async_save_building(msg["building"])
    connection.send_result(msg["id"], {"revision": revision})


# a plan sent in pieces: Home Assistant takes 4 MiB in one message, a large plan is more than that (#1482)
SAVE_PART_MAX = 1_000_000  # characters in one piece
# 64 pieces were too few for a plan of 40 million characters (#1482); the frontend cuts pieces of 600,000
SAVE_PARTS_MAX = 256
_SAVE_PARTS = f"{DOMAIN}_save_parts"
_UPLOAD_ID = vol.All(str, vol.Match(r"^[A-Za-z0-9_-]{1,40}$"))


_PART: dict[str | vol.Marker, Any] = {
    vol.Required("upload"): _UPLOAD_ID,
    vol.Required("index"): vol.All(vol.Coerce(int), vol.Range(min=0, max=SAVE_PARTS_MAX - 1)),
    vol.Required("total"): vol.All(vol.Coerce(int), vol.Range(min=1, max=SAVE_PARTS_MAX)),
    vol.Required("chunk"): vol.All(str, vol.Length(max=SAVE_PART_MAX)),
}


def _take_part(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> str | None:
    """Keep one piece of a text sent in pieces; the whole text with the last piece, None before (already answered).

    The pieces come in order over one connection and are kept only until the last one arrived. A connection has one
    upload at a time: a new one drops what an abandoned one left behind.
    """
    uploads: dict[int, dict[str, Any]] = hass.data.setdefault(_SAVE_PARTS, {})
    key = id(connection)
    held = uploads.get(key)
    if msg["index"] == 0:
        if len(uploads) > 4:
            # connections that went away in the middle of an upload: their pieces are not kept for ever
            uploads.clear()
        held = uploads[key] = {"upload": msg["upload"], "total": msg["total"], "chunks": []}
    if (
        held is None
        or held["upload"] != msg["upload"]
        or held["total"] != msg["total"]
        or len(held["chunks"]) != msg["index"]
        or msg["index"] >= msg["total"]
    ):
        uploads.pop(key, None)
        connection.send_error(msg["id"], "upload_out_of_order", "The pieces did not arrive in order.")
        return None
    held["chunks"].append(msg["chunk"])
    if len(held["chunks"]) < held["total"]:
        connection.send_result(msg["id"], {"received": len(held["chunks"])})
        return None
    uploads.pop(key, None)
    return "".join(held["chunks"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): "neonplan3d/building/save_part",
        **_PART,
        _PLAN: _PLAN_ID,
        vol.Optional("base_revision"): vol.Coerce(int),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_save_building_part(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Take one piece of a plan's JSON text; with the last piece the plan is checked and saved like a whole one."""
    if (plan := _plan(hass, connection, msg)) is None:
        return
    if (text := _take_part(hass, connection, msg)) is None:
        return
    try:
        building = BUILDING_SCHEMA(json.loads(text))
    except (ValueError, vol.Invalid) as err:
        connection.send_error(msg["id"], "invalid_format", f"The plan does not pass the check: {err}")
        return
    base = msg.get("base_revision")
    if base is not None and base != plan.revision:
        text = f"The plan was saved elsewhere meanwhile (revision {plan.revision})."
        connection.send_error(msg["id"], "stale_plan", text)
        return
    revision = await plan.async_save_building(building)
    connection.send_result(msg["id"], {"revision": revision})


@websocket_api.websocket_command(
    {
        vol.Required("type"): "neonplan3d/building/subscribe",
        vol.Optional("plan", default=MAIN_PLAN): vol.Any("*", _PLAN_ID),
    }
)
@callback
def ws_subscribe_building(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Send the new revision whenever the plan changes ("*": any plan, with its id)."""

    @callback
    def forward(revision: int, plan_id: str = MAIN_PLAN) -> None:
        if msg["plan"] in ("*", plan_id):
            connection.send_message(websocket_api.event_message(msg["id"], {"revision": revision, "plan": plan_id}))

    connection.subscriptions[msg["id"]] = async_dispatcher_connect(hass, SIGNAL_BUILDING_UPDATED, forward)
    connection.send_result(msg["id"])


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/image/get", vol.Required("image_id"): _IMAGE_ID})
@callback
def ws_get_image(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Return a background image as data URL."""
    if (data := _data(hass, connection, msg)) is None:
        return
    image = data.get_image(msg["image_id"])
    if image is None:
        connection.send_error(msg["id"], "not_found", "Image not found")
        return
    connection.send_result(msg["id"], {"data": image})


@websocket_api.websocket_command(
    {
        vol.Required("type"): "neonplan3d/image/set",
        vol.Required("image_id"): _IMAGE_ID,
        vol.Required("data"): IMAGE_DATA,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_set_image(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Store a background image."""
    if (data := _data(hass, connection, msg)) is None:
        return
    await data.async_set_image(msg["image_id"], msg["data"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {vol.Required("type"): "neonplan3d/image/delete", vol.Required("image_id"): _IMAGE_ID, _PLAN: _PLAN_ID}
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_delete_image(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Remove a background image."""
    if (data := _data(hass, connection, msg)) is None:
        return
    await data.async_delete_image(msg["image_id"], msg["plan"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/history/list", _PLAN: _PLAN_ID})
@websocket_api.require_admin
@callback
def ws_history_list(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """List the restore points (newest first)."""
    if (plan := _plan(hass, connection, msg)) is None:
        return
    connection.send_result(msg["id"], {"snapshots": plan.history()})


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/history/snapshot", _PLAN: _PLAN_ID})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_history_snapshot(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Keep the current building as a restore point (e.g. before an import)."""
    if (plan := _plan(hass, connection, msg)) is None:
        return
    await plan.async_snapshot()
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {vol.Required("type"): "neonplan3d/history/restore", vol.Required("snapshot_id"): _IMAGE_ID, _PLAN: _PLAN_ID}
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_history_restore(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Go back to a restore point; the current state becomes a restore point itself."""
    if (plan := _plan(hass, connection, msg)) is None:
        return
    building = plan.snapshot(msg["snapshot_id"])
    if building is None:
        connection.send_error(msg["id"], "not_found", "Restore point not found")
        return
    await plan.async_snapshot()
    revision = await plan.async_save_building(complete(building))
    connection.send_result(msg["id"], {"revision": revision})


# ---------------------------------------------------------------------------- floor plans


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/plans/list"})
@callback
def ws_plans_list(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """The floor plans in their order, the bin and the plan Live Presence works on."""
    if (data := _data(hass, connection, msg)) is None:
        return
    connection.send_result(msg["id"], data.plan_list())


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/plans/subscribe"})
@callback
def ws_plans_subscribe(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Send the list again whenever a plan is added, renamed, moved or deleted."""
    if (data := _data(hass, connection, msg)) is None:
        return

    @callback
    def forward() -> None:
        connection.send_message(websocket_api.event_message(msg["id"], data.plan_list()))

    connection.subscriptions[msg["id"]] = async_dispatcher_connect(hass, SIGNAL_PLANS_UPDATED, forward)
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): "neonplan3d/plans/create",
        vol.Required("name"): _PLAN_NAME,
        vol.Optional("icon"): _PLAN_ICON,
        # empty, a copy of another plan, or a plan from a file
        vol.Optional("copy_of"): _PLAN_ID,
        vol.Optional("building"): BUILDING_SCHEMA,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_plans_create(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Add a floor plan; returns its id."""
    if (data := _data(hass, connection, msg)) is None:
        return
    building = msg.get("building") or BUILDING_SCHEMA(empty_building())
    if "copy_of" in msg:
        source = data.plan(msg["copy_of"])
        if source is None:
            connection.send_error(msg["id"], "not_found", "Floor plan not found")
            return
        building = source.building
    try:
        plan_id = await data.async_create_plan(msg["name"], building, msg.get("icon"))
    except ValueError as err:
        connection.send_error(msg["id"], str(err), "Too many floor plans")
        return
    connection.send_result(msg["id"], {"plan": plan_id})


@websocket_api.websocket_command(
    {
        vol.Required("type"): "neonplan3d/plans/update",
        vol.Required("plan"): _PLAN_ID,
        vol.Optional("name"): vol.Any(None, _PLAN_NAME),
        vol.Optional("icon"): _PLAN_ICON,
        vol.Optional("site"): _SITE,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_plans_update(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Rename a plan, change its icon or its place on the property."""
    if (data := _data(hass, connection, msg)) is None:
        return
    changes: dict[str, Any] = {k: msg[k] for k in ("name", "icon", "site") if k in msg}
    if not await data.async_update_plan(msg["plan"], changes):
        connection.send_error(msg["id"], "not_found", "Floor plan not found")
        return
    connection.send_result(msg["id"])


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/plans/order", vol.Required("plans"): [_PLAN_ID]})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_plans_order(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Put the plans in a new order."""
    if (data := _data(hass, connection, msg)) is None:
        return
    await data.async_order_plans(msg["plans"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/plans/delete", vol.Required("plan"): _PLAN_ID})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_plans_delete(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Move a plan into the bin (the main plan stays)."""
    if (data := _data(hass, connection, msg)) is None:
        return
    if not await data.async_delete_plan(msg["plan"]):
        connection.send_error(msg["id"], "not_found", "Floor plan not found or not deletable")
        return
    connection.send_result(msg["id"])


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/plans/restore", vol.Required("plan"): _PLAN_ID})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_plans_restore(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Take a plan back out of the bin."""
    if (data := _data(hass, connection, msg)) is None:
        return
    if not await data.async_restore_plan(msg["plan"]):
        connection.send_error(msg["id"], "not_found", "Floor plan not in the bin")
        return
    connection.send_result(msg["id"])


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/plans/locate", vol.Required("plan"): _PLAN_ID})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_plans_locate(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Choose the plan Live Presence works on."""
    if (data := _data(hass, connection, msg)) is None:
        return
    if not await data.async_set_locate_plan(msg["plan"]):
        connection.send_error(msg["id"], "not_found", "Floor plan not found")
        return
    connection.send_result(msg["id"])


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/packs/list"})
@callback
def ws_packs_list(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Return the imported furniture packs (every user needs them to see the furniture). A trial pack whose time ran
    out is left out and removed (the hourly check would remove it soon anyway)."""
    if (data := _data(hass, connection, msg)) is None:
        return
    now = dt_util.utcnow()
    if data.expired_packs(now):
        hass.async_create_task(data.async_drop_expired(now))
    connection.send_result(msg["id"], {"packs": [_without_code(p) for p in data.packs if not expired(p, now)]})


def _without_code(pack: dict[str, Any]) -> dict[str, Any]:
    """A module's code is fetched on its own (neonplan3d/modules/code): the list stays small. It says whether an
    admin approved the code and whether an update waits for approval."""
    module = pack.get("module")
    if not isinstance(module, dict):
        return pack
    sha = module_sha(pack)
    code = module.get("code")
    if not isinstance(code, str):
        code = ""
    info = {k: v for k, v in module.items() if k != "code"}
    info.update({"approved": bool(sha) and pack.get("approved") == sha, "size": len(code), "sha": sha})
    slim = {k: v for k, v in pack.items() if k not in ("pending", "approved")}
    slim["module"] = info
    pending = pack.get("pending")
    if isinstance(pending, dict):
        pcode = (pending.get("module") or {}).get("code") or ""
        slim["pending"] = {"release": pending.get("release") or 1, "size": len(pcode), "sha": module_sha(pending)}
    # the signed source carries the code as well
    if isinstance(slim.get("source"), dict):
        slim["source"] = {**slim["source"], "module": {k: v for k, v in module.items() if k != "code"}}
    return slim


@websocket_api.websocket_command(
    {vol.Required("type"): "neonplan3d/modules/code", vol.Required("pack_id"): vol.All(str, vol.Length(max=64))}
)
@callback
def ws_modules_code(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """The code of an installed module (every user runs the modules, like everyone sees the furniture)."""
    if (data := _data(hass, connection, msg)) is None:
        return
    pack = next((p for p in data.packs if p["id"] == msg["pack_id"]), None)
    if pack is not None and expired(pack, dt_util.utcnow()):
        # a trial module whose time ran out does not run any more
        pack = None
    module = pack.get("module") if pack else None
    if pack is None or not isinstance(module, dict) or not isinstance(module.get("code"), str):
        connection.send_error(msg["id"], "not_found", "no such module")
        return
    # module code runs only after an admin has seen and approved exactly this code
    if pack.get("approved") != module_sha(pack):
        connection.send_error(msg["id"], "not_approved", "the module waits for an admin's approval")
        return
    connection.send_result(
        msg["id"],
        {
            "id": pack["id"],
            "release": pack.get("release") or 1,
            "api": module["api"],
            "kind": module["kind"],
            "code": module["code"],
        },
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): "neonplan3d/packs/import",
        vol.Required("pack"): vol.All(str, vol.Length(max=MAX_PACK_SIZE)),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_packs_import(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Check a pack file's signature and content, then keep it."""
    if (data := _data(hass, connection, msg)) is None:
        return
    try:
        payload = verify_pack(msg["pack"], instance=await lic.async_instance_fingerprint(hass), now=dt_util.utcnow())
    except PackError as err:
        connection.send_error(msg["id"], err.code, err.detail or err.code)
        return
    waits = await data.async_add_pack(payload, parts_of(msg["pack"]))
    result = {
        "id": payload["id"],
        "name": payload["name"],
        "publisher": payload["publisher"],
        "licensee": payload["licensee"],
        "items": len(payload["items"]),
    }
    if waits:
        # module code: runs only once an admin approved it on the extensions page
        result["approval"] = True
    connection.send_result(msg["id"], result)


@websocket_api.websocket_command(
    {vol.Required("type"): "neonplan3d/packs/remove", vol.Required("pack_id"): vol.All(str, vol.Length(max=64))}
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_packs_remove(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Remove an imported pack."""
    if (data := _data(hass, connection, msg)) is None:
        return
    if not await data.async_remove_pack(msg["pack_id"]):
        connection.send_error(msg["id"], "not_found", "Pack not found")
        return
    connection.send_result(msg["id"])


# ---------------------------------------------------------------------------- shop connection


async def _license_call(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
    call: Callable[[FloorplanData], Awaitable[dict[str, Any]]],
) -> None:
    """Run a shop call and answer with its status, or with the shop's error code."""
    if (data := _data(hass, connection, msg)) is None:
        return
    try:
        connection.send_result(msg["id"], await call(data))
    except lic.LicenseError as err:
        connection.send_error(msg["id"], err.code, err.detail or err.code)


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/license/get"})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_license_get(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """The installation's fingerprint, the key's state and the catalog of bought packs."""
    if (data := _data(hass, connection, msg)) is None:
        return
    # a trial that ended: its packs go now, not only with the next check
    await data.async_drop_expired(dt_util.utcnow())
    connection.send_result(msg["id"], lic.status(data, await lic.async_instance_fingerprint(hass)))


@websocket_api.websocket_command(
    {vol.Required("type"): "neonplan3d/license/activate", vol.Required("key"): vol.All(str, vol.Length(max=40))}
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_license_activate(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Bind this installation to a customer key at the shop and keep the key."""
    await _license_call(hass, connection, msg, lambda data: lic.async_activate(hass, data, msg["key"]))


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/license/remove"})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_license_remove(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Forget the key (installed packs stay)."""
    await _license_call(hass, connection, msg, lambda data: lic.async_remove(hass, data))


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/license/refresh"})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_license_refresh(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Ask the shop again now (new purchases, updates of installed packs)."""
    await _license_call(hass, connection, msg, lambda data: lic.async_refresh(hass, data))


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/license/trial_start"})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_license_trial_start(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Start the free trial of all extensions for this key and installation and install what it brings."""
    await _license_call(hass, connection, msg, lambda data: lic.async_start_trial(hass, data))


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/previews/get"})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_previews_get(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Pictures and names of the shop's furniture (for the library's locked cards); empty while the shop is away."""
    connection.send_result(msg["id"], await lic.async_fetch_previews(hass))


@websocket_api.websocket_command(
    {vol.Required("type"): "neonplan3d/packs/install", vol.Required("pack_id"): vol.All(str, vol.Length(max=64))}
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_packs_install(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Fetch a bought pack from the shop, signed for this installation, and keep it."""
    await _license_call(hass, connection, msg, lambda data: lic.async_install(hass, data, msg["pack_id"]))


# ---------------------------------------------------------------------------- backup

BACKUP_FORMAT = "neonplan3d-backup"


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/backup/export"})
@websocket_api.require_admin
@callback
def ws_backup_export(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """The plans and the packs for a backup file (the frontend adds the images one by one).

    Version 2: `building` is still the main plan (a version-1 reader restores just that), `main` its entry in the
    list of plans, `plans` every further plan with its building."""
    if (data := _data(hass, connection, msg)) is None:
        return
    main = next(e for e in data.index if e["id"] == MAIN_PLAN)
    others = [{**e, "building": data.plans[e["id"]].building} for e in data.index if e["id"] != MAIN_PLAN]
    connection.send_result(
        msg["id"],
        {
            "format": BACKUP_FORMAT,
            "version": 2,
            "building": data.building,
            "main": {k: main.get(k) for k in ("name", "icon", "site")},
            "plans": others,
            "packs": data.packs,
        },
    )


_BACKUP: dict[str | vol.Marker, Any] = {
    vol.Required("building"): dict,
    vol.Optional("packs", default=[]): [dict],
    vol.Optional("main"): dict,
    vol.Optional("plans"): [dict],
}


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/backup/import_part", **_PART})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_backup_import_part(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Take one piece of a backup's JSON text (building, packs, main, plans); with the last piece it is restored like
    a whole one. A backup with a large plan is more than Home Assistant takes in one message (#1482)."""
    if _data(hass, connection, msg) is None:
        return
    if (text := _take_part(hass, connection, msg)) is None:
        return
    try:
        backup = vol.Schema(_BACKUP)(json.loads(text))
    except (ValueError, vol.Invalid) as err:
        connection.send_error(msg["id"], "invalid_format", f"The backup does not pass the check: {err}")
        return
    await _async_import_backup(hass, connection, {**backup, "id": msg["id"]})


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/backup/import", **_BACKUP})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_backup_import(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Replace the plan and the packs from a backup."""
    await _async_import_backup(hass, connection, msg)


async def _async_import_backup(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Replace the plan and the packs from a backup. Packs are checked again: only ones whose
    signature verifies (and that are not bound to another installation) come back; the rest are
    reported as skipped. The state before becomes a restore point.

    A backup with further plans (version 2) brings them back too: the plans there are now go into the bin first
    (nothing is lost), then the backup's plans are added. A version-1 backup touches only the main plan."""
    if (data := _data(hass, connection, msg)) is None:
        return
    try:
        building = BUILDING_SCHEMA(msg["building"])
        others = [
            {**e, "building": BUILDING_SCHEMA(e.get("building") or {})}
            for e in msg.get("plans", [])
            if isinstance(e.get("building"), dict)
        ]
    except vol.Invalid as err:
        connection.send_error(msg["id"], "invalid_format", str(err))
        return
    instance = await lic.async_instance_fingerprint(hass)
    now = dt_util.utcnow()
    packs: list[dict[str, Any]] = []
    skipped: list[dict[str, str]] = []
    for entry in msg["packs"]:
        signature = entry.get("signature")
        source = entry.get("source")
        name = str(entry.get("id") or "?")
        if not isinstance(signature, dict) or not isinstance(source, dict):
            skipped.append({"id": name, "reason": "unsigned"})
            continue
        try:
            text = json.dumps({"payload": source, "signature": signature})
            clean = verify_pack(text, instance=instance, now=now)
        except (PackError, TypeError, ValueError) as err:
            skipped.append({"id": name, "reason": getattr(err, "code", "bad_signature")})
            continue
        packs.append({**clean, "source": source, "signature": parts_of(text)[1], "imported_at": time.time()})
    revision = await data.async_restore(complete(building), packs)
    if "plans" in msg:
        main = msg.get("main") or {}
        await data.async_update_plan(MAIN_PLAN, {k: main.get(k) for k in ("name", "icon", "site") if k in main})
        for plan_id in [e["id"] for e in data.index if e["id"] != MAIN_PLAN]:
            await data.async_delete_plan(plan_id)
        for entry in others:
            name = str(entry.get("name") or "?")[:60]
            icon = entry.get("icon") if isinstance(entry.get("icon"), str) else None
            plan_id = await data.async_create_plan(name, complete(entry["building"]), icon)
            if isinstance(entry.get("site"), dict):
                with contextlib.suppress(vol.Invalid):
                    await data.async_update_plan(plan_id, {"site": _SITE(entry["site"])})
    connection.send_result(
        msg["id"],
        {
            "revision": revision,
            "building": data.building,
            "packs": len(packs),
            "skipped": skipped,
        },
    )


# ---------------------------------------------------------------------------- opt-in diagnostics


def _reporter(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict) -> DiagnosticsReporter | None:
    reporter: DiagnosticsReporter | None = hass.data.get(DATA_DIAGNOSTICS)
    if reporter is None:
        connection.send_error(msg["id"], "not_loaded", "NeonPlan 3D is not set up")
    return reporter


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/diagnostics/get"})
@websocket_api.require_admin
@callback
def ws_diagnostics_get(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Whether the reports are on, and the exact next daily report."""
    if (reporter := _reporter(hass, connection, msg)) is None:
        return
    connection.send_result(msg["id"], reporter.status())


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/diagnostics/set", vol.Required("enabled"): bool})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_diagnostics_set(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Switch the reports on or off."""
    if (reporter := _reporter(hass, connection, msg)) is None:
        return
    await reporter.async_set_enabled(msg["enabled"])
    connection.send_result(msg["id"], reporter.status())


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/diagnostics/delete"})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_diagnostics_delete(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Delete what was sent under our id on the server, forget the id and switch off."""
    if (reporter := _reporter(hass, connection, msg)) is None:
        return
    try:
        await reporter.async_delete()
    except DiagnosticsError as err:
        connection.send_error(msg["id"], err.code, "The NeonPlan server could not be reached")
        return
    connection.send_result(msg["id"], reporter.status())


_DIAG_CLIENT = vol.Schema(
    {
        vol.Optional("device"): vol.All(str, vol.Length(max=20)),
        vol.Optional("browser"): vol.All(str, vol.Length(max=60)),
        vol.Optional("os"): vol.All(str, vol.Length(max=60)),
        vol.Optional("low_end"): vol.Any(None, bool),
        vol.Optional("render_scale"): vol.Any(None, vol.Coerce(float)),
        vol.Optional("fps"): vol.Any(None, vol.Coerce(float)),
        vol.Optional("fps_n"): int,
        vol.Optional("gpu_tier"): vol.Any(None, vol.All(str, vol.Length(max=10))),
        vol.Optional("views"): vol.All({vol.All(str, vol.Length(max=20)): int}, vol.Length(max=20)),
    }
)
_DIAG_ERROR = vol.Schema(
    {
        vol.Required("msg"): vol.All(str, vol.Length(max=1000)),
        vol.Required("where"): vol.All(str, vol.Length(max=200)),
        vol.Optional("count", default=1): int,
        vol.Optional("version", default=""): vol.All(str, vol.Length(max=40)),
    }
)


@websocket_api.websocket_command(
    {
        vol.Required("type"): "neonplan3d/diagnostics/client",
        vol.Optional("client"): vol.Any(None, _DIAG_CLIENT),
        vol.Optional("errors", default=list): vol.All([_DIAG_ERROR], vol.Length(max=50)),
    }
)
@callback
def ws_diagnostics_client(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """A frontend's aggregate and errors (any user: the wall tablets report too). Ignored while the
    reports are off; the answer tells the frontend whether to collect at all."""
    reporter: DiagnosticsReporter | None = hass.data.get(DATA_DIAGNOSTICS)
    if reporter is None or not reporter.enabled:
        connection.send_result(msg["id"], {"enabled": False})
        return
    reporter.add_client(msg.get("client"), msg.get("errors"))
    connection.send_result(msg["id"], {"enabled": True})


@websocket_api.websocket_command(
    {
        vol.Required("type"): "neonplan3d/voice/subscribe",
        vol.Optional("announce", default=False): bool,
        vol.Optional("reload", default=False): bool,
        vol.Optional("style", default=False): bool,
        # what the view shows, for the card templates' overview of the open screens
        vol.Optional("view"): {
            vol.Optional("kind", default="panel"): vol.In(KINDS),
            # the plan this view shows; a view of the main plan leaves it out. Without it here, a view of a second
            # plan was turned away with "invalid_format" and tried again on every update, flooding the log (#1242)
            vol.Optional("plan"): vol.Any(None, _PLAN_ID),
            vol.Optional("screen"): vol.Any(None, vol.All(str, vol.Length(max=60))),
            vol.Optional("template"): vol.Any(None, vol.All(str, vol.Length(max=60))),
            vol.Optional("device"): vol.Any(None, vol.All(str, vol.Length(max=80))),
            vol.Optional("version"): vol.Any(None, vol.All(str, vol.Length(max=24))),
        },
    }
)
@callback
def ws_voice_subscribe(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Every sentence Assist (or the service `neonplan3d.ask`) hands to the views; each open view listens. A view
    that knows them (`announce`) also gets the announcements of the service `neonplan3d.announce` for the screens."""

    @callback
    def forward(ask: dict[str, Any]) -> None:
        # where people are, while shown to admins only: never sent to another user's view (#1129)
        if ask.get("admins_only") and ask.get("show_rooms") and not connection.user.is_admin:
            if not ask.get("ask_id"):
                return
            ask = {**ask, "show_rooms": []}
        connection.send_message(websocket_api.event_message(msg["id"], ask))

    @callback
    def forward_announce(announce: dict[str, Any]) -> None:
        connection.send_message(websocket_api.event_message(msg["id"], {"announce": announce}))

    @callback
    def forward_reload(reload: dict[str, Any]) -> None:
        connection.send_message(websocket_api.event_message(msg["id"], {"reload": reload}))

    @callback
    def forward_style(style: dict[str, Any]) -> None:
        connection.send_message(websocket_api.event_message(msg["id"], {"style": style}))

    unsubs = [async_dispatcher_connect(hass, SIGNAL_ASK, forward)]
    if msg["announce"]:
        unsubs.append(async_dispatcher_connect(hass, SIGNAL_ANNOUNCE, forward_announce))
    if msg["reload"]:
        # asked for by name: an older frontend would take the call for a sentence
        unsubs.append(async_dispatcher_connect(hass, SIGNAL_RELOAD, forward_reload))
    if msg["style"]:
        unsubs.append(async_dispatcher_connect(hass, SIGNAL_STYLE, forward_style))

    screen_key: str | None = None
    if "view" in msg:
        user = connection.user
        info = {**msg["view"], "user": user.name if user else None}
        screen_key = screens_of(hass).add(info, forward_reload if msg["reload"] else None)

    @callback
    def unsubscribe() -> None:
        for unsub in unsubs:
            unsub()
        if screen_key:
            screens_of(hass).remove(screen_key)

    connection.subscriptions[msg["id"]] = unsubscribe
    connection.send_result(msg["id"])


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/screens/list"})
@websocket_api.require_admin
@callback
def ws_screens_list(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """The NeonPlan views open now: panels and dashboard cards, what they show, since when (card templates)."""
    connection.send_result(msg["id"], {"screens": screens_of(hass).listed()})


@websocket_api.websocket_command(
    {vol.Required("type"): "neonplan3d/screens/reload", vol.Required("screen_id"): vol.All(str, vol.Length(max=24))}
)
@websocket_api.require_admin
@callback
def ws_screens_reload(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """One open view loads its page again (its row in the overview)."""
    connection.send_result(msg["id"], {"sent": screens_of(hass).reload(msg["screen_id"])})


@websocket_api.websocket_command(
    {
        vol.Required("type"): "neonplan3d/voice/answer",
        vol.Required("ask_id"): vol.All(str, vol.Length(max=64)),
        vol.Required("text"): vol.All(str, vol.Length(max=2000)),
        vol.Optional("answered", default=True): bool,
    }
)
@callback
def ws_voice_answer(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """A view's answer to a sentence: the first one is taken, later ones are told so (`taken: false`)."""
    broker: AskBroker | None = hass.data.get(DATA_ASK)
    taken = broker.answer(msg["ask_id"], msg["text"], msg["answered"]) if broker else False
    connection.send_result(msg["id"], {"taken": taken})


@websocket_api.websocket_command({vol.Required("type"): "neonplan3d/voice/settings"})
@callback
def ws_voice_settings(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """The voice settings: which sentences Assist hands to NeonPlan."""
    settings: VoiceSettings | None = hass.data.get(DATA_VOICE)
    connection.send_result(msg["id"], {"sentences": settings.sentences if settings else "off"})


@websocket_api.websocket_command(
    {vol.Required("type"): "neonplan3d/voice/settings/set", vol.Required("sentences"): vol.In(SENTENCE_MODES)}
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_voice_settings_set(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Sets which sentences Assist hands to NeonPlan; the sentence files are rewritten and Assist reloads them."""
    settings: VoiceSettings | None = hass.data.get(DATA_VOICE)
    if settings is None:
        connection.send_error(msg["id"], "not_ready", "voice settings not loaded")
        return
    try:
        kept = await settings.async_set_sentences(msg["sentences"])
    except OSError as err:
        connection.send_error(msg["id"], "write_failed", str(err))
        return
    connection.send_result(msg["id"], {"sentences": settings.sentences, "kept": kept})


@websocket_api.websocket_command(
    {
        vol.Required("type"): "neonplan3d/voice/converse",
        vol.Required("text"): vol.All(str, vol.Length(min=1, max=300)),
        vol.Required("area_id"): vol.All(str, vol.Length(min=1, max=64)),
        vol.Optional("language"): vol.All(str, vol.Length(max=16)),
    }
)
@websocket_api.async_response
async def ws_voice_converse(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """A sentence for Assist from a wall tablet that hangs in a room (any user, like Assist's own
    `conversation/process`): "Licht an" switches the lights of that room."""
    try:
        result = await async_converse_here(
            hass, msg["text"], msg.get("language"), msg["area_id"], connection.context(msg)
        )
    except (KeyError, ValueError, HomeAssistantError) as err:
        # Assist is not set up: the view hands the sentence to Assist the usual way
        connection.send_error(msg["id"], "converse_failed", str(err))
        return
    connection.send_result(msg["id"], result)


@websocket_api.websocket_command(
    {
        vol.Required("type"): "neonplan3d/modules/review",
        vol.Required("pack_id"): vol.All(str, vol.Length(max=64)),
        vol.Optional("pending", default=False): bool,
    }
)
@websocket_api.require_admin
@callback
def ws_modules_review(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """A module's code for an admin to read before approving it (the installed code or the waiting update)."""
    if (data := _data(hass, connection, msg)) is None:
        return
    pack = next((p for p in data.packs if p["id"] == msg["pack_id"]), None)
    target = (pack or {}).get("pending") if msg["pending"] else pack
    module = target.get("module") if isinstance(target, dict) else None
    if not isinstance(target, dict) or not isinstance(module, dict) or not isinstance(module.get("code"), str):
        connection.send_error(msg["id"], "not_found", "no such module")
        return
    connection.send_result(
        msg["id"],
        {
            "id": target["id"],
            "name": target.get("name"),
            "publisher": target.get("publisher"),
            "licensee": target.get("licensee"),
            "release": target.get("release") or 1,
            "api": module["api"],
            "kind": module["kind"],
            "sha": module_sha(target),
            "code": module["code"],
        },
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): "neonplan3d/modules/approve",
        vol.Required("pack_id"): vol.All(str, vol.Length(max=64)),
        vol.Required("sha"): vol.All(str, vol.Length(min=64, max=64)),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_modules_approve(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """An admin approves exactly the code they reviewed (by its fingerprint); from then on it runs."""
    if (data := _data(hass, connection, msg)) is None:
        return
    if not await data.async_approve_module(msg["pack_id"], msg["sha"]):
        connection.send_error(msg["id"], "not_found", "no module code with this fingerprint")
        return
    connection.send_result(msg["id"], {"approved": True})
