"""Furniture packs: signed files with furniture models built from boxes and cylinders.

A pack is JSON: the payload (format, id, name, publisher, items) plus a signature. Only packs signed
with a publisher key listed in PACK_PUBLIC_KEYS are accepted. The signature covers the payload in a
canonical form (sorted keys, no whitespace, UTF-8), so any change to the file invalidates it.

This module only depends on voluptuous and cryptography, so tools/fp3dpack.py (which signs packs)
uses the same schema and canonical form.
"""

from __future__ import annotations

from array import array
import base64
import binascii
from datetime import UTC, datetime
import hashlib
import json
import sys
from typing import Any

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
import voluptuous as vol

PACK_FORMAT = "fp3dpack"
PACK_VERSION = 1
# largest pack file accepted (characters of JSON)
MAX_PACK_SIZE = 1_000_000

# Publisher keys whose packs are accepted: key id -> raw Ed25519 public key (base64).
PACK_PUBLIC_KEYS: dict[str, str] = {
    # Mastershort (master key, kept offline)
    "62863e45df5a": "D3sbiEQibaCVm1OWcYUrQc424c2t+pmSQqWg6l6fNSE=",
    # Mastershort shop (signs purchased packs with the buyer's name; revocable by removing it here)
    "867371cc70e6": "uP74xZzFJ2yysjdIZVq5q9G/yn5hVX4HJ6wHv7pqqwo=",
    # Mastershort Möbel-Studio (signs customers' own furniture on api.mastershort.de; limited, see STUDIO_KEYS)
    "bdac241ae58b": "+oU/fcdvK7sfvpmz/aq63Y1QIymqK5+pKYGrGksrco8=",
}
# keys that may only sign furniture of their own: "studio.*" packs without Pro features (a leaked studio key
# cannot unlock anything)
STUDIO_KEYS = {"bdac241ae58b"}

_ID = vol.All(str, vol.Match(r"^[a-z0-9][a-z0-9_.-]{0,39}$"))
_TEXT = vol.All(str, vol.Length(min=1, max=80))
# a colour: "#rrggbb" or a role of the built-in palette (so packs follow the look of the plan); "front" (3.5) marks
# door and drawer fronts, drawn like "white" until a finish tells fronts and carcass apart (#1177)
_COLOR = vol.Any(
    vol.Match(r"^#[0-9a-fA-F]{6}$"),
    vol.In(["body", "fabric", "cushion", "wood", "white", "front", "metal", "dark", "glass", "plant", "pot", "accent"]),
)
_FRACTION = vol.All(vol.Coerce(float), vol.Range(min=-0.5, max=0.5))
_SPAN = vol.All(vol.Coerce(float), vol.Range(min=0.001, max=1))
_LEVEL = vol.All(vol.Coerce(float), vol.Range(min=0, max=1))
_METRES = vol.All(vol.Coerce(float), vol.Range(min=0.01, max=10))

# A free shape (4.3): points and triangles as 16-bit numbers, little-endian, base64. "v": three numbers a point (x, y,
# z as fractions of the part's box, 0..65535), "i": three point numbers a triangle. An item holds at most
# MAX_MESH_TRIANGLES triangles in all its parts.
MAX_MESH_TRIANGLES = 12_000
_MESH_CHARS = MAX_MESH_TRIANGLES * 3 * 6 * 4 // 3


def _mesh(value: Any) -> dict[str, str]:
    """A mesh part's shape: readable, whole points and triangles, and no triangle naming a point that is not there."""
    if not isinstance(value, dict) or set(value) != {"v", "i"}:
        raise vol.Invalid("expected a mesh with v and i")
    words: dict[str, array] = {}
    for key in ("v", "i"):
        text = value[key]
        if not isinstance(text, str) or not text or len(text) > _MESH_CHARS:
            raise vol.Invalid(f"mesh {key}: expected base64 of at most {_MESH_CHARS} characters")
        try:
            raw = base64.b64decode(text, validate=True)
        except (binascii.Error, ValueError) as err:
            raise vol.Invalid(f"mesh {key}: not base64") from err
        if not raw or len(raw) % 6:
            raise vol.Invalid(f"mesh {key}: expected whole triples of 16-bit numbers")
        numbers = array("H")
        numbers.frombytes(raw)
        if sys.byteorder == "big":
            numbers.byteswap()
        words[key] = numbers
    if len(words["i"]) // 3 > MAX_MESH_TRIANGLES:
        raise vol.Invalid(f"mesh: more than {MAX_MESH_TRIANGLES} triangles")
    if max(words["i"]) >= len(words["v"]) // 3:
        raise vol.Invalid("mesh: a triangle names a point that is not there")
    return {"v": value["v"], "i": value["i"]}


def mesh_budget(item: dict[str, Any]) -> dict[str, Any]:
    """An item's mesh parts together stay within MAX_MESH_TRIANGLES; a mesh part has its mesh."""
    total = 0
    for part in item.get("parts", []):
        if part.get("shape") != "mesh":
            continue
        if "mesh" not in part:
            raise vol.Invalid("a mesh part needs its mesh")
        # 8 base64 characters a triangle (three 16-bit numbers)
        total += len(part["mesh"]["i"]) // 8
    if total > MAX_MESH_TRIANGLES:
        raise vol.Invalid(f"more than {MAX_MESH_TRIANGLES} triangles in one item")
    return item


# Parts in fractions of the item's size: x/z centre (-0.5..0.5, front at +z), w/d extent, y/h bottom
# and height of the item height. A cylinder's diameter is the smaller of w and d.
PART_SCHEMA = vol.Schema(
    {
        vol.Required("shape"): vol.In(["box", "cyl", "loft", "poly", "mesh"]),
        vol.Required("x"): _FRACTION,
        vol.Required("z"): _FRACTION,
        vol.Required("w"): _SPAN,
        vol.Required("d"): _SPAN,
        vol.Required("y"): _LEVEL,
        vol.Required("h"): _SPAN,
        vol.Required("color"): _COLOR,
        vol.Optional("top"): _COLOR,
        # the finish a part in a colour of its own follows (3.5, #1175): it keeps its colour until a placed item gets
        # that finish (a chair's red cover takes the fabric colour, a table's oak top the wood colour)
        vol.Optional("finish"): vol.In(["wood", "fabric", "front", "body"]),
        # outline: True (soft blue), "glow" (cyan like the walls) or "faint"
        vol.Optional("edges", default=False): vol.Any(bool, vol.In(["glow", "faint"])),
        # lamps: the part shines in the colour and brightness of the linked light
        vol.Optional("glow", default=False): bool,
        # a screen (TV, monitor): shows the linked media player's app colour and picture on its front (+z)
        vol.Optional("screen", default=False): bool,
        # loft: centre and extent of the top rectangle (default: the same as the bottom)
        vol.Optional("tx"): _FRACTION,
        vol.Optional("tz"): _FRACTION,
        vol.Optional("tw"): _SPAN,
        vol.Optional("td"): _SPAN,
        # cylinder axis: upright (default) or lying along x or z (wheels, rollers); a poly is pushed along it
        vol.Optional("axis"): vol.In(["x", "y", "z"]),
        # poly (4.0.7): its outline in the part's own box, 3 to 24 points in fractions of it (a winder's wedge, a
        # stringer's side view); an older NeonPlan draws the box
        vol.Optional("pts"): vol.All(
            [vol.All(vol.ExactSequence([_FRACTION, _FRACTION]), vol.Coerce(list))], vol.Length(min=3, max=24)
        ),
        # mesh (4.3): a free shape in the part's own box, see _mesh; an older NeonPlan draws the box
        vol.Optional("mesh"): _mesh,
        # turn of the part around its own centre (degrees around the vertical axis): spiral steps, diagonals
        vol.Optional("rot"): vol.All(vol.Coerce(float), vol.Range(min=-360, max=360)),
        # free sizes (1.23): the measures that stay when the item is resized ("w", "d", "h" or several): legs,
        # arms and plates keep their size and their distance from the edge, the parts between them stretch
        vol.Optional("fix"): vol.All(str, vol.Match(r"^[wdh]{1,3}$")),
        # an Advent candle's flame (2.3): drawn only from the n-th Sunday of Advent until 6 January
        vol.Optional("advent"): vol.All(vol.Coerce(int), vol.Range(min=1, max=4)),
        # fan blades (3.2.1, #1084): turn while the item's fan runs, about the upright ("y") or the front axis ("z")
        vol.Optional("spin"): vol.In(["y", "z"]),
        # a live part (3.4): moves or lights with the entity of one of the item's slots - a door opens ("open",
        # turning about an edge by `amount` degrees), a drawer slides out ("slide", a share of the depth), a drum
        # turns ("spin"), a tank fills ("level"), a status light shows ok / off / a fault ("blink"), a part glows
        vol.Optional("bind"): vol.Schema(
            {
                vol.Required("slot"): vol.All(str, vol.Match(r"^[a-z0-9_]{1,24}$")),
                vol.Required("kind"): vol.In(["open", "slide", "spin", "level", "blink", "glow"]),
                vol.Optional("hinge"): vol.In(["left", "right", "top", "bottom"]),
                vol.Optional("axis"): vol.In(["x", "y", "z"]),
                vol.Optional("amount"): vol.All(vol.Coerce(float), vol.Range(min=0, max=180)),
            }
        ),
    }
)

# Plan symbol in the same fractions (optional: without it the parts are drawn from above).
SYMBOL_SCHEMA = vol.Any(
    vol.Schema(
        {
            vol.Required("shape"): "rect",
            "x": _FRACTION,
            "z": _FRACTION,
            "w": _SPAN,
            "d": _SPAN,
            vol.Optional("fill", default=False): bool,
        }
    ),
    vol.Schema({vol.Required("shape"): "circle", "x": _FRACTION, "z": _FRACTION, "r": _SPAN}),
    # strong: drawn like the arrow of a built-in stair (a walking line)
    vol.Schema(
        {
            vol.Required("shape"): "line",
            "x1": _FRACTION,
            "z1": _FRACTION,
            "x2": _FRACTION,
            "z2": _FRACTION,
            vol.Optional("strong"): bool,
        }
    ),
)

ITEM_SCHEMA = vol.Schema(
    {
        vol.Required("id"): _ID,
        # names by language ("de", "en", …); "en" or the first one is the fallback
        vol.Required("name"): vol.All({vol.All(str, vol.Length(min=2, max=5)): _TEXT}, vol.Length(min=1, max=10)),
        vol.Required("size"): vol.All([_METRES], vol.Length(min=3, max=3)),
        vol.Optional("electric", default=False): bool,
        # where it stands: on the floor, on the furniture below it, on a wall (bottom at wall_y) or
        # hanging from the ceiling
        vol.Optional("mount", default="floor"): vol.In(["floor", "surface", "wall", "ceiling"]),
        vol.Optional("wall_y", default=1.0): vol.All(vol.Coerce(float), vol.Range(min=0, max=3)),
        # its top carries other items (like a table or a worktop)
        vol.Optional("surface", default=False): bool,
        # a vehicle: offered for parking spots
        vol.Optional("vehicle", default=False): bool,
        # stairs: when it reaches the floor above, it cuts a stairwell opening into that floor
        vol.Optional("hole", default=False): bool,
        # a lamp: how its light spreads (like the built-in lamp of that kind)
        vol.Optional("light"): vol.In(
            [
                "ceiling",
                "downlight",
                "spot",
                "panel",
                "pendant",
                "floor",
                "uplight",
                "table",
                "wall",
                "strip",
                "bollard",
                "garden",
            ]
        ),
        vol.Required("parts"): vol.All([PART_SCHEMA], vol.Length(min=1, max=60)),
        vol.Optional("symbol"): vol.All([SYMBOL_SCHEMA], vol.Length(max=40)),
        # the library (since 1.23): what the item is, the rooms it is made for, words that find it, and
        # variants of one thing (a table in three lengths) as a family with the variant's name by language
        vol.Optional("group"): _ID,
        vol.Optional("room"): vol.All([_ID], vol.Length(max=12)),
        vol.Optional("tags"): vol.All([vol.All(str, vol.Length(min=1, max=30))], vol.Length(max=12)),
        vol.Optional("family"): _ID,
        vol.Optional("variant"): vol.All({vol.All(str, vol.Length(min=2, max=5)): _TEXT}, vol.Length(min=1, max=10)),
        # slots of the live parts (3.4): the editor links an entity to each (names by language, fitting domains)
        vol.Optional("slots"): vol.All(
            [
                vol.Schema(
                    {
                        vol.Required("id"): vol.All(str, vol.Match(r"^[a-z0-9_]{1,24}$")),
                        vol.Required("name"): vol.All(
                            {vol.All(str, vol.Length(min=2, max=5)): _TEXT}, vol.Length(min=1, max=24)
                        ),
                        vol.Optional("domains"): vol.All(
                            [vol.All(str, vol.Match(r"^[a-z_]{2,30}$"))], vol.Length(max=8)
                        ),
                    }
                )
            ],
            vol.Length(max=8),
        ),
    }
)

# Items a plan carries itself (made by a module, kept in the plan's settings and drawn like pack items on every
# device): the same format with limits of their own - such an item may be made of more parts - and with the openings
# it cuts into the floor above (convex polygons, metres from the item's centre) instead of its parts' footprints
MAX_PLAN_ITEMS = 80
_HOLE_POINT = vol.All([vol.All(vol.Coerce(float), vol.Range(min=-25, max=25))], vol.Length(min=2, max=2))
PLAN_ITEM_SCHEMA = ITEM_SCHEMA.extend(
    {
        vol.Required("parts"): vol.All([PART_SCHEMA], vol.Length(min=1, max=400)),
        vol.Optional("symbol"): vol.All([SYMBOL_SCHEMA], vol.Length(max=160)),
        vol.Optional("holes"): vol.All([vol.All([_HOLE_POINT], vol.Length(min=3, max=16))], vol.Length(max=32)),
        # its size is set by the module that made it: the editor does not let it be resized
        vol.Optional("fixed_size"): bool,
    }
)

# Pro features this version knows; a pack with a newer one needs a newer NeonPlan 3D
KNOWN_FEATURES = [
    "camera_cockpit",
    "weather",
    "screens",
    "fridge_smart",
    "energy_pro",
    "sound",
    "auto_pro",
    "time_travel",
    "pool",
    "household",
    # digital picture frames (a pack with furniture and the "frames" feature)
    "frames",
    # fun packs: free extras one picks up in the shop (pets, later seasonal ones)
    "fun_pets",
    "fun_halloween",
    "fun_winter",
]

# A module: code the shop delivers (not part of the public repository), run by NeonPlan's module loader.
# `api` is the loader interface it was written for, `kind` where it plugs in. Signed and bound like any pack.
# voice: answers spoken questions; stage: draws in the house (water, cards, warnings, editor fields)
MODULE_KINDS = ["voice", "stage"]
MODULE_SCHEMA = vol.Schema(
    {
        vol.Required("api"): 1,
        vol.Required("kind"): vol.In(MODULE_KINDS),
        # the module's JavaScript (an ES module with a default export)
        vol.Required("code"): vol.All(str, vol.Length(min=1, max=400_000)),
    }
)


def _iso_time(value: Any) -> str:
    """An ISO 8601 date-time (the end of a trial pack); kept as written, read as UTC when it names no zone."""
    if not isinstance(value, str) or len(value) > 40:
        raise vol.Invalid("expected an ISO date-time")
    try:
        datetime.fromisoformat(value)
    except ValueError as err:
        raise vol.Invalid("expected an ISO date-time") from err
    return value


PAYLOAD_SCHEMA = vol.Schema(
    {
        vol.Required("format"): PACK_FORMAT,
        vol.Required("version"): PACK_VERSION,
        vol.Required("id"): _ID,
        vol.Required("name"): _TEXT,
        vol.Required("publisher"): _TEXT,
        # buyer the pack was signed for (shown on import)
        vol.Optional("licensee", default=None): vol.Any(None, _TEXT),
        # release number of the pack (a newer release of the same id replaces an installed one)
        vol.Optional("release", default=1): vol.All(int, vol.Range(min=1, max=100000)),
        # fingerprint of the installation the pack is bound to (None = any installation)
        vol.Optional("instance", default=None): vol.Any(None, vol.Match(r"^[0-9a-f]{16}$")),
        vol.Optional("description", default=""): vol.All(str, vol.Length(max=400)),
        # Pro features the pack unlocks (a feature pack may carry no furniture at all)
        vol.Optional("features", default=[]): vol.All(
            [vol.In(KNOWN_FEATURES)],
            vol.Length(max=10),
        ),
        vol.Required("items"): vol.All([vol.All(ITEM_SCHEMA, mesh_budget)], vol.Length(min=0, max=200)),
        # a module (see MODULE_SCHEMA); such a pack usually carries no furniture
        vol.Optional("module"): MODULE_SCHEMA,
        # a trial pack (4.1, the free trial of all extensions): not loaded after this moment and then removed; a
        # bought pack has none (an older NeonPlan refuses such a pack as "needs update", so it never runs for ever)
        vol.Optional("valid_until"): vol.Any(None, _iso_time),
        # a preview (4.1, a furniture workshop kit in the trial): the module shows what it builds but keeps nothing -
        # it learns this through its host (ModuleHost.preview in the frontend's modules.ts)
        vol.Optional("preview"): bool,
    }
)


class PackError(Exception):
    """A pack that cannot be imported; `code` says why."""

    def __init__(self, code: str, detail: str = "") -> None:
        """Keep the reason."""
        super().__init__(f"{code}: {detail}" if detail else code)
        self.code = code
        self.detail = detail


def canonical(payload: dict[str, Any]) -> bytes:
    """Bytes the signature covers."""
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def key_id(public_raw: bytes) -> str:
    """Short name of a public key."""
    return hashlib.sha256(public_raw).hexdigest()[:12]


def fingerprint(instance_id: str) -> str:
    """An installation's fingerprint, as bound packs carry it: a hash, so the file does not reveal the id."""
    return hashlib.sha256(f"neonplan3d:{instance_id}".encode()).hexdigest()[:16]


def parts_of(text: str) -> tuple[dict[str, Any], dict[str, str]]:
    """The payload exactly as signed and the signature of a pack file that verify_pack accepted; both are
    kept with the pack so a backup can carry it and a restore can check it again (the validated payload
    has defaults filled in, so its bytes no longer match the signature)."""
    data = json.loads(text)
    sig = data["signature"]
    return data["payload"], {"key": sig["key"], "sig": sig["sig"]}


def _unknown_value(err: vol.Invalid) -> bool:
    """Whether a value outside a known list failed: voluptuous says so in its message; Probatio, which checks
    schemas since Home Assistant 2026.9, gives it the code "not_in_list" (pointed out by hohoanganh)."""
    found = getattr(err, "errors", None) or [err]
    # a field this version does not know yet (a part property of a newer pack release) counts the same
    return any(
        getattr(e, "code", None) in ("not_in_list", "extra_key", "extra_keys_not_allowed")
        or "value must be one of" in str(e)
        or "extra keys not allowed" in str(e)
        for e in found
    )


def validate_payload(payload: Any) -> dict[str, Any]:
    """Check the content of a pack (without its signature); raises PackError."""
    features = payload.get("features") if isinstance(payload, dict) else None
    if isinstance(features, list):
        unknown = [f for f in features if isinstance(f, str) and f not in KNOWN_FEATURES]
        if unknown:
            # a Pro add-on newer than this installation (#218): ask for an update, not a cryptic error
            raise PackError("needs_update", ", ".join(unknown))
    # a module written for a newer loader: an update, not a broken pack
    module = payload.get("module") if isinstance(payload, dict) else None
    if isinstance(module, dict) and isinstance(module.get("api"), int) and module["api"] > 1:
        raise PackError("needs_update", f"module api {module['api']}")
    try:
        clean = PAYLOAD_SCHEMA(payload)
    except vol.Invalid as err:
        # a value this version does not know yet (a new item kind of a newer pack release)
        if _unknown_value(err):
            raise PackError("needs_update", str(err)) from err
        raise PackError("invalid_content", str(err)) from err
    ids = [item["id"] for item in clean["items"]]
    if len(ids) != len(set(ids)):
        raise PackError("invalid_content", "item ids must be unique")
    if not ids and not clean["features"] and not clean.get("module"):
        raise PackError("invalid_content", "a pack needs items, features or a module")
    return clean


def valid_until(pack: dict[str, Any] | None) -> datetime | None:
    """The end of a trial pack (UTC), None for a pack without one (every bought pack)."""
    raw = (pack or {}).get("valid_until")
    if not isinstance(raw, str):
        return None
    try:
        end = datetime.fromisoformat(raw)
    except ValueError:
        return None
    return end if end.tzinfo else end.replace(tzinfo=UTC)


def expired(pack: dict[str, Any] | None, now: datetime) -> bool:
    """Whether a trial pack's time has run out at `now` (an aware datetime); never for a pack without an end."""
    end = valid_until(pack)
    return end is not None and end <= now


def verify_pack(
    text: str, keys: dict[str, str] | None = None, instance: str | None = None, now: datetime | None = None
) -> dict[str, Any]:
    """Parse a pack file, check its signature against the publisher keys and return its payload.

    A pack bound to an installation (payload "instance") is only accepted when `instance` is that
    fingerprint; with instance=None the binding is not checked (tools). With `now`, a trial pack whose
    end (payload "valid_until") has passed is refused as well."""
    keys = PACK_PUBLIC_KEYS if keys is None else keys
    if len(text) > MAX_PACK_SIZE:
        raise PackError("too_large")
    try:
        data = json.loads(text)
    except ValueError as err:
        raise PackError("not_a_pack", "not JSON") from err
    if (
        not isinstance(data, dict)
        or not isinstance(data.get("payload"), dict)
        or data["payload"].get("format") != PACK_FORMAT
    ):
        raise PackError("not_a_pack")
    signature = data.get("signature")
    if (
        not isinstance(signature, dict)
        or not isinstance(signature.get("key"), str)
        or not isinstance(signature.get("sig"), str)
    ):
        raise PackError("unsigned")
    public = keys.get(signature["key"])
    if public is None:
        raise PackError("unknown_publisher")
    try:
        Ed25519PublicKey.from_public_bytes(base64.b64decode(public)).verify(
            base64.b64decode(signature["sig"], validate=True), canonical(data["payload"])
        )
    except (InvalidSignature, ValueError) as err:
        raise PackError("bad_signature") from err
    payload = validate_payload(data["payload"])
    if signature["key"] in STUDIO_KEYS and (
        not str(payload["id"]).startswith("studio.") or payload["features"] or payload.get("module")
    ):
        raise PackError("bad_signature", "the studio key signs studio furniture only")
    if instance is not None and payload["instance"] is not None and payload["instance"] != instance:
        raise PackError("wrong_instance", "the pack is bound to another installation")
    if now is not None and expired(payload, now):
        raise PackError("expired", "the trial of this pack has ended")
    return payload


def module_sha(pack: dict[str, Any] | None) -> str | None:
    """Fingerprint of a pack's module code (what an admin approves), None for a pack without code."""
    module = (pack or {}).get("module")
    if not isinstance(module, dict) or not isinstance(module.get("code"), str):
        return None
    return hashlib.sha256(module["code"].encode("utf-8")).hexdigest()
