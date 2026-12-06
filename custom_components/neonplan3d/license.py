"""Shop connection: a customer key lists the bought packs, fetches them bound to this installation
and keeps them up to date.

The key comes from the customer's account at the shop. Packs fetched this way are signed for this
installation's fingerprint (a hash of Home Assistant's instance id), so a copied file is refused
elsewhere. Everything installed keeps working without the shop: the connection only serves updates
and new purchases, checked once a day.
"""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
import json
import logging
import random
import re
import time
from typing import Any

import aiohttp
from homeassistant.components import persistent_notification
from homeassistant.core import HomeAssistant
from homeassistant.helpers import instance_id
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.loader import async_get_integration
from homeassistant.util import dt as dt_util

from .const import DOMAIN, PANEL_URL_PATH
from .packs import PackError, fingerprint, parts_of, valid_until, verify_pack
from .storage import FloorplanData

_LOGGER = logging.getLogger(__name__)

SHOP_API = "https://mastershort.de/wp-json/neonplan/v1"
SHOP_URL = "https://mastershort.de/neonplan3d/"
REFRESH_INTERVAL = timedelta(hours=24)
# the first check after a start waits a random while (5 minutes to 6 hours): many installations restart
# at the same moment after a Home Assistant release, and their checks should not arrive together
FIRST_CHECK_DELAY = (300, 6 * 3600)
# a check this recent makes the next one wait (a restart does not ask the shop again)
MIN_CHECK_AGE = 20 * 3600
# a key whose last shop answer predates the trial (4.1) is asked again 1 to 10 minutes after the start, not after
# up to 6 hours and a day: until then the extensions page had no trial card to show
CATCH_UP_DELAY = (60, 600)
KEY_PATTERN = re.compile(r"^NP(-[A-Z0-9]{4}){4}$")
_TIMEOUT = aiohttp.ClientTimeout(total=30)
# HTTP 429 (the shop's host throttles, or our own limiter): wait and try again this often, in seconds
RETRY_WAITS = (5.0, 15.0)
RETRY_AFTER_MAX = 60.0
# a pause between the pack downloads of the daily check, so they never arrive as a burst
PACK_PAUSE = 2.0
_user_agent: str | None = None
_version = "dev"


class LicenseError(Exception):
    """The shop refused or could not be reached; `code` says why."""

    def __init__(self, code: str, detail: str = "") -> None:
        """Keep the reason."""
        super().__init__(f"{code}: {detail}" if detail else code)
        self.code = code
        self.detail = detail


def normalize_key(key: str) -> str:
    """Upper case, dashes in place: 'np1234abcd...' and 'NP-1234-ABCD-…' both become the canonical form."""
    raw = re.sub(r"[^A-Za-z0-9]", "", key).upper()
    if raw.startswith("NP") and len(raw) == 18:
        raw = "-".join([raw[:2], raw[2:6], raw[6:10], raw[10:14], raw[14:18]])
    if not KEY_PATTERN.match(raw):
        raise LicenseError("invalid_key", "a key looks like NP-XXXX-XXXX-XXXX-XXXX")
    return raw


async def async_instance_fingerprint(hass: HomeAssistant) -> str:
    """This installation's fingerprint: what a bound pack carries."""
    return fingerprint(await instance_id.async_get(hass))


async def _user_agent_of(hass: HomeAssistant) -> str:
    """Our own User-Agent. Home Assistant's default names aiohttp, and the shop's web host answers
    every request with that word in the User-Agent with HTTP 429 before WordPress sees it."""
    global _user_agent, _version
    if _user_agent is None:
        try:
            version = (await async_get_integration(hass, DOMAIN)).version
        except Exception:
            version = None
        _version = str(version) if version else "dev"
        _user_agent = f"NeonPlan3D/{_version} (Home Assistant; +https://github.com/Mastershort/neonplan3d)"
    return _user_agent


async def user_agent(hass: HomeAssistant) -> str:
    """The User-Agent of every request to our servers (the shop and the opt-in diagnostics)."""
    return await _user_agent_of(hass)


def _retry_wait(res: aiohttp.ClientResponse, attempt: int) -> float | None:
    """How long to wait before trying again after a 429, None when the attempts are used up."""
    if attempt >= len(RETRY_WAITS):
        return None
    wait = RETRY_WAITS[attempt]
    after = res.headers.get("Retry-After")
    if after and after.isdigit():
        wait = max(wait, min(float(after), RETRY_AFTER_MAX))
    return wait


async def _post(hass: HomeAssistant, path: str, body: dict[str, Any]) -> Any:
    """One request to the shop; errors become LicenseErrors with the shop's code when it sent one.
    A 429 is retried a few times with a pause (the host throttles bursts from one address)."""
    session = async_get_clientsession(hass)
    headers = {"User-Agent": await _user_agent_of(hass)}
    # the shop answers an add-on that needs a newer NeonPlan 3D with a readable "please update" message
    body = {**body, "version": _version}
    attempt = 0
    try:
        while True:
            async with session.post(f"{SHOP_API}/{path}", json=body, headers=headers, timeout=_TIMEOUT) as res:
                text = await res.text()
                if res.status == 429:
                    wait = _retry_wait(res, attempt)
                    if wait is not None:
                        _LOGGER.debug("Shop answered 429 for %s, trying again in %.0f s", path, wait)
                        attempt += 1
                        await asyncio.sleep(wait)
                        continue
                    raise LicenseError("rate_limit", "HTTP 429")
                if res.status >= 400:
                    code, detail = "shop_error", f"HTTP {res.status}"
                    try:
                        err = await res.json(content_type=None)
                        if isinstance(err, dict) and isinstance(err.get("code"), str):
                            code = err["code"].removeprefix("ms_np_")
                            detail = str(err.get("message") or detail)
                    except ValueError:
                        pass
                    raise LicenseError(code, detail)
                return text
    except (TimeoutError, aiohttp.ClientError, OSError) as err:
        raise LicenseError("shop_unreachable", str(err)) from err


async def async_fetch_catalog(hass: HomeAssistant, key: str, instance: str) -> dict[str, Any]:
    """The customer's packs (id, name, release, shop page) and name; binds this installation to the key."""
    # the language, so the shop names its offers in it (an English installation saw German shop texts, #825)
    lang = (hass.config.language or "en")[:10]
    text = await _post(hass, "catalog", {"key": key, "instance": instance, "lang": lang})
    try:
        data = json.loads(text)
    except ValueError as err:
        raise LicenseError("shop_error", "unexpected answer") from err
    if not isinstance(data, dict) or not isinstance(data.get("packs"), list):
        raise LicenseError("shop_error", "unexpected answer")
    packs = []
    for p in data["packs"]:
        if not isinstance(p, dict) or not isinstance(p.get("id"), str):
            continue
        entry = {
            "id": p["id"][:40],
            "name": str(p.get("name") or p["id"])[:80],
            "release": int(p.get("release") or 1),
            "url": str(p.get("url") or SHOP_URL)[:300],
        }
        # an extension that comes with the free trial (not bought): the extensions page marks it "Test"
        if p.get("trial") is True:
            entry["trial"] = True
        packs.append(entry)
    return {
        "licensee": str(data.get("licensee") or "")[:80] or None,
        "packs": packs,
        "offers": _offers(data.get("offers")),
        "loyalty": _loyalty(data.get("loyalty")),
        "supporter": _supporter(data.get("supporter")),
        "newsletter": _newsletter(data.get("newsletter")),
        "trial": _trial(data.get("trial")),
    }


def _https(value: Any) -> str | None:
    """A shop link or picture: https only, short."""
    text = str(value or "")
    return text[:300] if text.startswith("https://") else None


def _offers(raw: Any) -> list[dict[str, Any]]:
    """Packs and Pro add-ons the customer does not own yet, as the shop announces them."""
    out: list[dict[str, Any]] = []
    if not isinstance(raw, list):
        return out
    for o in raw[:40]:
        if not isinstance(o, dict) or not isinstance(o.get("id"), str) or not _https(o.get("url")):
            continue
        out.append(
            {
                "id": o["id"][:40],
                "name": str(o.get("name") or o.get("name_en") or o["id"])[:80],
                "teaser": str(o.get("teaser") or o.get("teaser_en") or "")[:200],
                "image": _https(o.get("image")),
                "url": _https(o.get("url")),
                "kind": o.get("kind") if o.get("kind") in ("pack", "pro", "bundle", "fun") else "pack",
                "price": str(o.get("price") or "")[:40],
                "new": bool(o.get("new")),
                # the Supporter Pass: its tile mentions what comes with it (NeonPlan Print)
                "supporter_pass": bool(o.get("supporter_pass")),
                # not sold on its own (the furniture workshop's kits): it comes with the Supporter Pass, linked here
                "pass_only": bool(o.get("pass_only")),
                "pass_url": _https(o.get("pass_url")),
            }
        )
    return out


def _loyalty(raw: Any) -> dict[str, Any] | None:
    """The customer's loyalty code (a discount on further purchases), if the shop gives one."""
    if not isinstance(raw, dict):
        return None
    code = str(raw.get("code") or "")
    try:
        percent = int(raw.get("percent") or 0)
    except (TypeError, ValueError):
        return None
    if not re.fullmatch(r"[A-Z0-9-]{4,30}", code) or not 0 < percent <= 50:
        return None
    return {"code": code, "percent": percent}


def _newsletter(raw: Any) -> dict[str, Any] | None:
    """The shop's invitation to its newsletter (with the taster packs as a thank-you): only for customers who have
    not signed up yet; the link leads to the sign-up with double opt-in."""
    if not isinstance(raw, dict) or not _https(raw.get("url")):
        return None
    return {"url": _https(raw.get("url"))}


_ISO_TIME = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})?$")


def _utc_time(raw: Any) -> str | None:
    """An ISO date-time from the shop, as "YYYY-MM-DDTHH:MM:SSZ" in UTC (without a zone it is UTC); None otherwise."""
    if not isinstance(raw, str) or not _ISO_TIME.match(raw):
        return None
    try:
        when = datetime.fromisoformat(raw)
    except ValueError:
        return None
    when = when.replace(tzinfo=UTC) if when.tzinfo is None else when.astimezone(UTC)
    return when.strftime("%Y-%m-%dT%H:%M:%SZ")


def _trial(raw: Any) -> dict[str, Any] | None:
    """The free trial of all extensions (4.1): whether this key and installation may start it, whether it runs and
    until when, whether it was used (with this key or on this installation) and how many days it lasts. Strict:
    the flags booleans, the end an ISO time, 1 to 31 days - anything else counts as no trial."""
    if not isinstance(raw, dict):
        return None
    flags = {k: raw.get(k) for k in ("available", "active", "used")}
    if not all(isinstance(v, bool) for v in flags.values()):
        return None
    days = raw.get("days")
    if isinstance(days, bool) or not isinstance(days, int) or not 1 <= days <= 31:
        return None
    until = _utc_time(raw.get("until"))
    if (raw.get("until") is not None and until is None) or (flags["active"] and until is None):
        return None
    return {**flags, "until": until, "days": days}


def _supporter(raw: Any) -> dict[str, Any] | None:
    """A Supporter-Pass holder's Discord code: typed into /supporter on Discord, it unlocks the supporter
    role and the beta channels there."""
    if not isinstance(raw, dict):
        return None
    code = str(raw.get("code") or "")
    until = str(raw.get("until") or "")
    if not re.fullmatch(r"[A-Z0-9-]{4,30}", code):
        return None
    return {"code": code, "until": until if re.fullmatch(r"\d{4}-\d{2}-\d{2}", until) else None}


# ---------------------------------------------------------------------------- previews of the shop's furniture

# what every pack holds, as pictures and names only (never the models): the library shows the items not owned yet
# with a lock, a tap leads to the pack in the shop. A plain file on the shop, the same for everyone - fetched only
# when an admin opens the furniture library, at most once a day, and nothing about the installation is sent along.
PREVIEW_URL = "https://mastershort.de/np-previews/index.json"
PREVIEW_MAX_AGE = 24 * 3600
_previews: dict[str, Any] = {"at": 0.0, "data": None}
_ID = re.compile(r"^[a-z0-9_.-]{1,64}$")


def _texts(raw: Any, size: int) -> dict[str, str]:
    """A name per language: short strings under language codes."""
    if not isinstance(raw, dict):
        return {}
    return {str(k)[:10]: str(v)[:size] for k, v in list(raw.items())[:24] if isinstance(v, str) and v}


def _words(raw: Any, count: int, size: int) -> list[str]:
    return [str(w)[:size] for w in raw[:count] if isinstance(w, str)] if isinstance(raw, list) else []


def clean_previews(raw: Any) -> dict[str, Any]:
    """The shop's preview list, checked: links https only, ids plain, texts short, at most 4000 items."""
    if not isinstance(raw, dict):
        raise LicenseError("shop_error", "unexpected answer")
    base = _https(raw.get("base"))
    packs = []
    for p in raw.get("packs") or []:
        if not isinstance(p, dict) or not _ID.match(str(p.get("id") or "")):
            continue
        urls = {k: v for k, v in _texts(p.get("url"), 300).items() if v.startswith("https://")}
        name, price = _texts(p.get("name"), 80), _texts(p.get("price"), 20)
        # "bundle": false marks a pack the shop's bundle does not hold (a newer pack) - the bundle is not offered for it
        packs.append(
            {
                "id": p["id"],
                "name": name,
                "price": price,
                "url": urls,
                "free": bool(p.get("free")),
                "bundle": p.get("bundle") is not False,
            }
        )
    known = {p["id"] for p in packs}
    items = []
    for it in (raw.get("items") or [])[:4000]:
        if not isinstance(it, dict) or it.get("p") not in known or not _ID.match(str(it.get("id") or "")):
            continue
        size = it.get("size")
        sizes = size if isinstance(size, list) and len(size) == 3 else []
        if not sizes or not all(isinstance(v, (int, float)) and 0 < v <= 100 for v in sizes):
            continue
        items.append(
            {
                "p": it["p"],
                "id": it["id"],
                "name": _texts(it.get("name"), 80),
                "size": [float(v) for v in sizes],
                "group": str(it.get("group") or "")[:20] or None,
                "room": _words(it.get("room"), 12, 20),
                "tags": _words(it.get("tags"), 20, 30),
                "family": str(it.get("family") or "")[:40] or None,
                "variant": _texts(it.get("variant"), 40) or None,
                "electric": bool(it.get("electric")),
                "light": bool(it.get("light")),
                "live": bool(it.get("live")),
            }
        )
    found = raw.get("bundle")
    bundle: dict[str, Any] = found if isinstance(found, dict) else {}
    burls = {k: v for k, v in _texts(bundle.get("url"), 300).items() if v.startswith("https://")}
    return {
        "base": base,
        "packs": packs,
        "items": items,
        "bundle": {"name": _texts(bundle.get("name"), 80), "price": _texts(bundle.get("price"), 20), "url": burls}
        if burls
        else None,
    }


async def async_fetch_previews(hass: HomeAssistant) -> dict[str, Any]:
    """The preview list, from the shop at most once a day (kept in memory); an empty one while the shop is away."""
    now = time.time()
    if _previews["data"] is not None and now - _previews["at"] < PREVIEW_MAX_AGE:
        return _previews["data"]
    session = async_get_clientsession(hass)
    try:
        headers = {"User-Agent": await _user_agent_of(hass)}
        async with session.get(PREVIEW_URL, headers=headers, timeout=_TIMEOUT) as res:
            if res.status >= 400:
                raise LicenseError("shop_error", f"HTTP {res.status}")
            data = clean_previews(json.loads(await res.text()))
    except (TimeoutError, aiohttp.ClientError, OSError, ValueError, LicenseError) as err:
        _LOGGER.debug("No furniture previews from the shop: %s", err)
        # an old list stays; without one, try again in an hour
        if _previews["data"] is not None:
            return _previews["data"]
        _previews["at"] = now - PREVIEW_MAX_AGE + 3600
        return {"base": None, "packs": [], "items": [], "bundle": None}
    _previews.update(at=now, data=data)
    return data


async def async_fetch_pack(hass: HomeAssistant, key: str, instance: str, pack_id: str) -> str:
    """A bought pack, signed for this installation."""
    return await _post(hass, "pack", {"key": key, "instance": instance, "pack": pack_id})


def _pending_release(pack: dict[str, Any]) -> int:
    """The release of a module update that waits for the admin's approval, 0 without one."""
    pending = pack.get("pending")
    return int(pending.get("release") or 1) if isinstance(pending, dict) else 0


def _bought_here(data: FloorplanData, pack_id: str) -> bool:
    """Whether a pack is installed here without an end (bought, or imported by hand)."""
    return any(p["id"] == pack_id and valid_until(p) is None for p in data.packs)


def status(data: FloorplanData, instance: str) -> dict[str, Any]:
    """What the frontend shows: the fingerprint, the connection and the catalog with installed releases."""
    lic = data.license
    # a module update that waits for the admin's approval counts as installed (#805, #707): the shop list shows it
    # as waiting, not as an update a click would only fetch again
    installed = {p["id"]: max(int(p.get("release") or 1), _pending_release(p)) for p in data.packs}
    waits = {p["id"] for p in data.packs if _pending_release(p)}
    # a pack installed here without an end (bought) is never offered as an "update" to a trial file of it: that file
    # would end and take the bought pack with it
    for p in lic.get("catalog", []):
        if p.get("trial") and p["id"] in installed and _bought_here(data, p["id"]):
            installed[p["id"]] = max(installed[p["id"]], int(p.get("release") or 1))
    key = lic.get("key")
    trial = lic.get("trial") if key else None
    return {
        "instance": instance,
        "active": bool(key),
        "key_hint": f"…{key[-4:]}" if key else None,
        "licensee": lic.get("licensee"),
        "checked_at": lic.get("checked_at"),
        "error": lic.get("error"),
        "shop_url": SHOP_URL,
        "packs": [
            {**p, "installed": installed.get(p["id"]), "waits": p["id"] in waits} for p in lic.get("catalog", [])
        ],
        "offers": lic.get("offers", []) if key else [],
        "loyalty": lic.get("loyalty") if key else None,
        "supporter": lic.get("supporter") if key else None,
        "newsletter": lic.get("newsletter") if key else None,
        "updates": lic.get("updates", []),
        # the free trial as the shop last told it, and the end of the trial this installation had (kept after it
        # ended, so the extensions page can say once that it is over)
        "trial": {**trial, "had": lic.get("trial_had")} if isinstance(trial, dict) else None,
    }


async def async_activate(hass: HomeAssistant, data: FloorplanData, key: str) -> dict[str, Any]:
    """Store a key after the shop accepted it for this installation; installs nothing yet."""
    key = normalize_key(key)
    instance = await async_instance_fingerprint(hass)
    catalog = await async_fetch_catalog(hass, key, instance)
    data.license = {
        "key": key,
        "licensee": catalog["licensee"],
        "catalog": catalog["packs"],
        "offers": catalog["offers"],
        "loyalty": catalog["loyalty"],
        "supporter": catalog["supporter"],
        "newsletter": catalog["newsletter"],
        "trial": catalog["trial"],
        "trial_had": _trial_had(data.license, catalog["trial"]),
        "checked_at": time.time(),
        "error": None,
    }
    await data.async_save_license()
    return status(data, instance)


def _trial_had(lic: dict[str, Any], trial: dict[str, Any] | None) -> str | None:
    """The end of the trial this installation had: a running trial sets it, it stays once the trial is over."""
    if trial and trial.get("active") and trial.get("until"):
        return trial["until"]
    return lic.get("trial_had")


async def async_remove(hass: HomeAssistant, data: FloorplanData) -> dict[str, Any]:
    """Forget the key; installed packs stay."""
    data.license = {
        "key": None,
        "licensee": None,
        "catalog": [],
        "offers": [],
        "loyalty": None,
        "supporter": None,
        "newsletter": None,
        "trial": None,
        "trial_had": data.license.get("trial_had"),
        "checked_at": None,
        "error": None,
    }
    await data.async_save_license()
    return status(data, await async_instance_fingerprint(hass))


async def async_install(hass: HomeAssistant, data: FloorplanData, pack_id: str) -> dict[str, Any]:
    """Fetch one bought pack from the shop and keep it (also used for updates)."""
    key = data.license.get("key")
    if not key:
        raise LicenseError("no_key")
    instance = await async_instance_fingerprint(hass)
    text = await async_fetch_pack(hass, key, instance, pack_id)
    try:
        payload = verify_pack(text, instance=instance, now=dt_util.utcnow())
    except PackError as err:
        raise LicenseError(err.code, err.detail) from err
    before = next((p for p in data.packs if p["id"] == payload["id"]), None)
    if before is not None and valid_until(before) is None and valid_until(payload) is not None:
        # a bought pack stays: a trial file of it (another key, a shop mistake) would end and take it along
        raise LicenseError("kept_bought", payload["id"])
    waits = await data.async_add_pack(payload, parts_of(text))
    # installed: its "ready" notice goes
    persistent_notification.async_dismiss(hass, _notice_id(payload["id"]))
    persistent_notification.async_dismiss(hass, GROUP_NOTICE)
    if before and int(payload.get("release") or 1) > int(before.get("release") or 1):
        # an update: remember what it brought, the extensions page shows it once
        old = {i.get("id") for i in before.get("items", [])}
        added = sum(1 for i in payload["items"] if i.get("id") not in old)
        updates = [u for u in data.license.get("updates", []) if u.get("id") != payload["id"]]
        updates.append(
            {
                "id": payload["id"],
                "name": payload["name"],
                "release": payload["release"],
                "added": added,
                "at": time.time(),
            }
        )
        data.license["updates"] = updates[-10:]
        await data.async_save_license()
    return {
        "id": payload["id"],
        "name": payload["name"],
        "publisher": payload["publisher"],
        "licensee": payload["licensee"],
        "release": payload["release"],
        "items": len(payload["items"]),
        # module code runs only after an admin approved it (see storage.async_add_pack)
        "approval": waits,
    }


async def async_refresh(
    hass: HomeAssistant, data: FloorplanData, install_updates: bool = True, install_trial: bool = False
) -> dict[str, Any]:
    """Ask the shop for the catalog again and fetch newer releases of installed packs. A trial pack that has been
    bought meanwhile is fetched again (the bought file has no end). `install_trial` also installs every pack the
    free trial brings (right after it started)."""
    key = data.license.get("key")
    instance = await async_instance_fingerprint(hass)
    if not key:
        return status(data, instance)
    try:
        catalog = await async_fetch_catalog(hass, key, instance)
    except LicenseError as err:
        data.license["error"] = err.code
        await data.async_save_license()
        raise
    _announce_new_packs(hass, data, catalog["packs"])
    data.license.update(
        {
            "licensee": catalog["licensee"],
            "catalog": catalog["packs"],
            "offers": catalog["offers"],
            "loyalty": catalog["loyalty"],
            "supporter": catalog["supporter"],
            "newsletter": catalog["newsletter"],
            "trial": catalog["trial"],
            "trial_had": _trial_had(data.license, catalog["trial"]),
            "checked_at": time.time(),
            "error": None,
        }
    )
    if install_updates or install_trial:
        # a module update that waits for the admin's approval counts as fetched
        installed = {p["id"]: max(int(p.get("release") or 1), _pending_release(p)) for p in data.packs}
        # trial packs installed here: once the catalog lists one as bought (no "trial" mark), the bought file follows
        ends = {p["id"] for p in data.packs if valid_until(p) is not None}
        fetched = 0
        for p in catalog["packs"]:
            # a pack installed without an end (bought) is never swapped for a trial file, whatever release the
            # catalog lists: that file would end, and the bought pack would go with it (another key on the same
            # installation, a shop mistake)
            bought_here = p["id"] in installed and p["id"] not in ends
            update = p["id"] in installed and (
                (p["release"] > installed[p["id"]] and not (p.get("trial") and bought_here))
                or (p["id"] in ends and not p.get("trial"))
            )
            fresh = install_trial and p.get("trial") and p["id"] not in installed
            if (install_updates and update) or fresh:
                try:
                    if fetched:
                        await asyncio.sleep(PACK_PAUSE)
                    fetched += 1
                    await async_install(hass, data, p["id"])
                    _LOGGER.info("Installed pack %s release %s", p["id"], p["release"])
                except LicenseError as err:
                    _LOGGER.warning("Installing pack %s failed: %s", p["id"], err)
                    data.license["error"] = err.code
    # a trial that ended takes its packs along (they would not load anyway)
    await data.async_drop_expired(dt_util.utcnow())
    await data.async_save_license()
    return status(data, instance)


async def async_start_trial(hass: HomeAssistant, data: FloorplanData) -> dict[str, Any]:
    """Start the free trial of all extensions (4.1) for this key and this installation, then install what it brings.

    The shop answers with the trial's end; from then on its catalog lists every extension as a trial pack, each signed
    for this installation with that end (payload "valid_until"), after which NeonPlan drops it again. The shop refuses
    with trial_used (this key or installation had one), trial_not_free (the key has bought something) or
    trial_version (this NeonPlan is too old)."""
    key = data.license.get("key")
    if not key:
        raise LicenseError("no_key")
    instance = await async_instance_fingerprint(hass)
    text = await _post(hass, "trial/start", {"key": key, "instance": instance})
    try:
        answer = json.loads(text)
    except ValueError as err:
        raise LicenseError("shop_error", "unexpected answer") from err
    until = _utc_time(answer.get("until")) if isinstance(answer, dict) else None
    if until is None:
        raise LicenseError("shop_error", "unexpected answer")
    data.license["trial_had"] = until
    await data.async_save_license()
    return await async_refresh(hass, data, install_updates=False, install_trial=True)


# several packs that turned up at once share one notice
GROUP_NOTICE = f"{DOMAIN}_packs_new"


def _notice_id(pack_id: str) -> str:
    return f"{DOMAIN}_pack_{pack_id}"


def _announce_new_packs(hass: HomeAssistant, data: FloorplanData, catalog: list[dict[str, Any]]) -> None:
    """Packs that newly belong to the customer (bought, or given like a fun pack) and are not installed here: one
    notice in Home Assistant's notifications (a single one for several at once: four taster packs are one gift, not
    four messages), gone once a pack is installed. Never on the first catalog of a key (the customer is on the
    extensions page then), never for shop offers they do not own."""
    before = {p.get("id") for p in data.license.get("catalog") or []}
    if not before:
        return
    installed = {p["id"] for p in data.packs}
    # the free trial's packs are not the customer's: they come with the trial, without a notice
    fresh = [p for p in catalog if p["id"] not in before and p["id"] not in installed and not p.get("trial")]
    if not fresh:
        return
    german = (hass.config.language or "").startswith("de")
    names = ", ".join(f"**{p.get('name') or p['id']}**" for p in fresh)
    link = f"[NeonPlan 3D](/{PANEL_URL_PATH})"
    if len(fresh) == 1:
        title = "NeonPlan 3D: neues Pack bereit" if german else "NeonPlan 3D: a new pack is ready"
        message = (
            f"{names} gehört jetzt dir. Installieren mit einem Klick: {link} → Erweiterungen."
            if german
            else f"{names} is yours now. Install it with one click: {link} → Extensions."
        )
        notice = _notice_id(fresh[0]["id"])
    else:
        title = (
            f"NeonPlan 3D: {len(fresh)} neue Packs bereit"
            if german
            else f"NeonPlan 3D: {len(fresh)} new packs are ready"
        )
        message = (
            f"{names} gehören jetzt dir. Installieren mit einem Klick: {link} → Erweiterungen."
            if german
            else f"{names} are yours now. Install them with one click: {link} → Extensions."
        )
        notice = GROUP_NOTICE
    persistent_notification.async_create(hass, message, title=title, notification_id=notice)


def needs_catch_up(lic: dict[str, Any]) -> bool:
    """Whether a key's stored shop answer comes from before 4.1: it has no "trial" field yet (every check since
    stores one, None included), so the trial card could not show until the next check."""
    return bool(lic.get("key")) and "trial" not in lic


def first_check_delay(lic: dict[str, Any]) -> float:
    """Seconds until the first check after a start: soon for an answer from before 4.1, else spread wide."""
    return random.uniform(*(CATCH_UP_DELAY if needs_catch_up(lic) else FIRST_CHECK_DELAY))


async def async_refresh_quietly(hass: HomeAssistant, data: FloorplanData) -> None:
    """The daily check: failures are kept in the status, never raised."""
    if not data.license.get("key"):
        return
    # a recent check makes it wait - unless that check's answer predates the trial
    if not needs_catch_up(data.license) and time.time() - (data.license.get("checked_at") or 0) < MIN_CHECK_AGE:
        return
    try:
        await async_refresh(hass, data)
    except LicenseError as err:
        _LOGGER.debug("Shop check failed: %s", err)
