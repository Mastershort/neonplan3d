"""Shop connection: key activation, bound pack installs and the daily update check."""

from __future__ import annotations

import base64
from datetime import datetime
import json
import time
from types import SimpleNamespace

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from homeassistant.core import HomeAssistant
from homeassistant.setup import async_setup_component
import pytest
from pytest_homeassistant_custom_component.common import MockConfigEntry
from pytest_homeassistant_custom_component.test_util.aiohttp import AiohttpClientMockResponse

from custom_components.neonplan3d import license as lic
from custom_components.neonplan3d import packs
from custom_components.neonplan3d.const import DOMAIN
from custom_components.neonplan3d.storage import FloorplanData

PAYLOAD = {
    "format": "fp3dpack",
    "version": 1,
    "id": "shop.living",
    "name": "Wohnzimmer",
    "publisher": "Shop",
    "items": [
        {
            "id": "cube",
            "name": {"de": "Würfel", "en": "Cube"},
            "size": [0.5, 0.5, 0.5],
            "parts": [{"shape": "box", "x": 0, "z": 0, "w": 1, "d": 1, "y": 0, "h": 1, "color": "body"}],
        }
    ],
}


def _key() -> tuple[Ed25519PrivateKey, dict[str, str]]:
    private = Ed25519PrivateKey.generate()
    raw = private.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    return private, {packs.key_id(raw): base64.b64encode(raw).decode()}


def _sign(private: Ed25519PrivateKey, keys: dict[str, str], payload: dict) -> str:
    sig = base64.b64encode(private.sign(packs.canonical(payload))).decode()
    return json.dumps({"payload": payload, "signature": {"key": next(iter(keys)), "sig": sig}})


def test_keys_are_normalised() -> None:
    assert lic.normalize_key("np-abcd-efgh-2345-6789") == "NP-ABCD-EFGH-2345-6789"
    assert lic.normalize_key(" NPABCDEFGH23456789 ") == "NP-ABCD-EFGH-2345-6789"
    with pytest.raises(lic.LicenseError) as err:
        lic.normalize_key("NP-ABCD")
    assert err.value.code == "invalid_key"


def test_bound_packs_are_only_accepted_by_their_installation() -> None:
    private, keys = _key()
    fp = packs.fingerprint("some-instance-id")
    assert len(fp) == 16
    bound = _sign(private, keys, {**PAYLOAD, "instance": fp, "release": 3})
    assert packs.verify_pack(bound, keys, instance=fp)["release"] == 3
    # no binding check without an instance (tools), refused on another installation
    assert packs.verify_pack(bound, keys)["instance"] == fp
    with pytest.raises(packs.PackError) as err:
        packs.verify_pack(bound, keys, instance=packs.fingerprint("other"))
    assert err.value.code == "wrong_instance"
    # an unbound pack is fine anywhere, and defaults to release 1
    free = packs.verify_pack(_sign(private, keys, PAYLOAD), keys, instance=fp)
    assert free["instance"] is None and free["release"] == 1


def test_a_module_update_waiting_for_approval_is_not_offered_again() -> None:
    # #805: the update to release 8 was fetched and waits beside release 7, the shop list must not offer it again
    data = SimpleNamespace(
        license={
            "key": "NP-ABCD-EFGH-2345-6789",
            "catalog": [{"id": "pro_heat", "release": 8}, {"id": "shop.living", "release": 2}],
        },
        packs=[{"id": "pro_heat", "release": 7, "pending": {"release": 8}}, {"id": "shop.living", "release": 1}],
    )
    heat, living = lic.status(data, "x")["packs"]
    assert heat["installed"] == 8 and heat["waits"] is True
    assert living["installed"] == 1 and living["waits"] is False


async def _setup(hass: HomeAssistant) -> None:
    await async_setup_component(hass, "http", {})
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()


async def test_activate_install_and_update(hass: HomeAssistant, hass_ws_client, aioclient_mock, monkeypatch) -> None:
    private, keys = _key()
    monkeypatch.setattr(packs, "PACK_PUBLIC_KEYS", keys)
    await _setup(hass)
    client = await hass_ws_client(hass)
    fp = await lic.async_instance_fingerprint(hass)

    catalog = {
        "licensee": "Anna",
        "packs": [{"id": "shop.living", "name": "Wohnzimmer", "release": 1, "url": "https://shop/x"}],
    }
    aioclient_mock.post(f"{lic.SHOP_API}/catalog", json=catalog)
    aioclient_mock.post(
        f"{lic.SHOP_API}/pack", text=_sign(private, keys, {**PAYLOAD, "instance": fp, "licensee": "Anna"})
    )

    await client.send_json_auto_id({"type": "neonplan3d/license/get"})
    before = (await client.receive_json())["result"]
    assert before["instance"] == fp and not before["active"] and before["packs"] == []

    await client.send_json_auto_id({"type": "neonplan3d/license/activate", "key": "np-abcd-efgh-2345-6789"})
    result = await client.receive_json()
    assert result["success"], result
    status = result["result"]
    assert status["active"] and status["licensee"] == "Anna" and status["key_hint"] == "…6789"
    assert status["packs"] == [
        {
            "id": "shop.living",
            "name": "Wohnzimmer",
            "release": 1,
            "url": "https://shop/x",
            "installed": None,
            "waits": False,
        }
    ]
    # an older shop sends no offers and no loyalty code
    assert status["offers"] == [] and status["loyalty"] is None and status["supporter"] is None
    sent = aioclient_mock.mock_calls[-1][2]
    # the version goes along, so the shop can ask an old installation to update first
    assert {k: v for k, v in sent.items() if k != "version"} == {
        "key": "NP-ABCD-EFGH-2345-6789",
        "instance": fp,
        "lang": "en",
    }
    assert isinstance(sent["version"], str) and sent["version"]

    await client.send_json_auto_id({"type": "neonplan3d/packs/install", "pack_id": "shop.living"})
    result = await client.receive_json()
    assert result["success"], result
    assert result["result"]["licensee"] == "Anna" and result["result"]["release"] == 1
    assert [p["id"] for p in hass.data[DOMAIN].packs] == ["shop.living"]

    # the daily check finds release 2 and installs it; the shop now also announces offers and a code
    aioclient_mock.clear_requests()
    catalog["packs"][0]["release"] = 2
    catalog["offers"] = [
        {
            "id": "kino",
            "name": "Heimkino",
            "teaser": "Lautsprecher",
            "url": "https://shop/kino",
            "kind": "pack",
            "new": True,
        },
        {"id": "fun_pets", "name": "Haustiere", "url": "https://shop/fun", "kind": "fun", "price": "0,00 €"},
        {"id": "pass", "name": "Supporter-Pass", "url": "https://shop/pass", "kind": "bundle", "supporter_pass": True},
        {
            "id": "pro_kitchen",
            "name_en": "Kitchen kit",
            "url": "https://shop/kitchen",
            "kind": "pro",
            "price": None,
            "pass_only": True,
            "pass_url": "https://shop/pass",
        },
        {"id": "bad", "name": "No link", "url": "http://insecure"},
    ]
    catalog["loyalty"] = {"code": "NP-TREUE-AB12CD", "percent": 10}
    catalog["supporter"] = {"code": "NPS-7KQ4-X2M9", "until": "2027-12-31"}
    catalog["newsletter"] = {"url": "https://shop/newsletter"}
    aioclient_mock.post(f"{lic.SHOP_API}/catalog", json=catalog)
    aioclient_mock.post(
        f"{lic.SHOP_API}/pack", text=_sign(private, keys, {**PAYLOAD, "instance": fp, "licensee": "Anna", "release": 2})
    )
    # a check from the last 20 hours makes the daily check wait: pretend the last one is old
    hass.data[DOMAIN].license["checked_at"] = 0
    await lic.async_refresh_quietly(hass, hass.data[DOMAIN])
    assert hass.data[DOMAIN].packs[0]["release"] == 2
    await client.send_json_auto_id({"type": "neonplan3d/license/get"})
    status = (await client.receive_json())["result"]
    assert status["packs"][0]["installed"] == 2 and status["error"] is None
    assert [o["id"] for o in status["offers"]] == ["kino", "fun_pets", "pass", "pro_kitchen"]
    assert status["offers"][0]["new"]
    assert [o["supporter_pass"] for o in status["offers"]] == [False, False, True, False]
    # a furniture workshop kit: only with the pass, no price, linked to the pass
    kit = status["offers"][3]
    assert kit["pass_only"] and kit["pass_url"] == "https://shop/pass"
    assert kit["price"] == "" and kit["name"] == "Kitchen kit"
    assert not status["offers"][0]["pass_only"] and status["offers"][0]["pass_url"] is None
    assert status["offers"][1]["kind"] == "fun"
    # the update is remembered for the extensions page
    assert [(u["id"], u["release"]) for u in status["updates"]] == [("shop.living", 2)]
    assert status["offers"][0]["image"] is None and status["offers"][0]["kind"] == "pack"
    assert status["loyalty"] == {"code": "NP-TREUE-AB12CD", "percent": 10}
    assert status["supporter"] == {"code": "NPS-7KQ4-X2M9", "until": "2027-12-31"}
    assert status["newsletter"] == {"url": "https://shop/newsletter"}

    # the request carries our own User-Agent (the host blocks aiohttp's default one)
    assert aioclient_mock.mock_calls[-1][3]["User-Agent"].startswith("NeonPlan3D/")

    # the host throttles with a bare 429: the request is repeated after a pause and then goes through
    monkeypatch.setattr(lic, "RETRY_WAITS", (0.0, 0.0))
    aioclient_mock.clear_requests()
    answers = iter([(429, "<html>Too Many Requests</html>"), (200, json.dumps(catalog))])

    async def throttled(method, url, data):
        status, text = next(answers)
        return AiohttpClientMockResponse(method, url, status=status, text=text)

    aioclient_mock.post(f"{lic.SHOP_API}/catalog", side_effect=throttled)
    await client.send_json_auto_id({"type": "neonplan3d/license/refresh"})
    result = await client.receive_json()
    assert result["success"] and result["result"]["licensee"] == "Anna"
    assert aioclient_mock.call_count == 2

    # the shop refuses a key: the error comes through with the shop's code
    aioclient_mock.clear_requests()
    refusal = {"code": "ms_np_activation_limit", "message": "no"}
    aioclient_mock.post(f"{lic.SHOP_API}/catalog", status=403, json=refusal)
    await client.send_json_auto_id({"type": "neonplan3d/license/activate", "key": "NP-ABCD-EFGH-2345-6789"})
    result = await client.receive_json()
    assert not result["success"] and result["error"]["code"] == "activation_limit"

    # forgetting the key keeps the packs and drops offers and code
    await client.send_json_auto_id({"type": "neonplan3d/license/remove"})
    status = (await client.receive_json())["result"]
    assert not status["active"] and len(hass.data[DOMAIN].packs) == 1
    assert status["offers"] == [] and status["loyalty"] is None and status["supporter"] is None
    assert status["newsletter"] is None


async def test_a_pack_that_newly_belongs_to_the_customer_is_announced_once(
    hass: HomeAssistant, hass_ws_client, aioclient_mock, monkeypatch
) -> None:
    private, keys = _key()
    monkeypatch.setattr(packs, "PACK_PUBLIC_KEYS", keys)
    await _setup(hass)
    client = await hass_ws_client(hass)
    notices: list[tuple[str, str]] = []
    dismissed: list[str] = []
    monkeypatch.setattr(
        lic.persistent_notification,
        "async_create",
        lambda hass, message, title=None, notification_id=None: notices.append((notification_id, title)),
    )
    monkeypatch.setattr(
        lic.persistent_notification, "async_dismiss", lambda hass, notification_id: dismissed.append(notification_id)
    )
    living = {"id": "shop.living", "name": "Wohnzimmer", "release": 1, "url": "https://shop/x"}
    aioclient_mock.post(f"{lic.SHOP_API}/catalog", json={"licensee": "Anna", "packs": [living]})
    await client.send_json_auto_id({"type": "neonplan3d/license/activate", "key": "NP-ABCD-EFGH-2345-6789"})
    assert (await client.receive_json())["success"]
    # the first catalog of a key: no notice (the customer is on the extensions page)
    assert notices == []

    # a gift turns up in the catalog: one notice, not again on the next check
    gift = {"id": "mastershort.fun_halloween", "name": "Fun-Pack: Halloween", "release": 1, "url": "https://shop/h"}
    aioclient_mock.clear_requests()
    aioclient_mock.post(f"{lic.SHOP_API}/catalog", json={"licensee": "Anna", "packs": [living, gift]})
    await lic.async_refresh(hass, hass.data[DOMAIN])
    await lic.async_refresh(hass, hass.data[DOMAIN])
    assert [n[0] for n in notices] == ["neonplan3d_pack_mastershort.fun_halloween"]

    # installed: the notice goes
    fp = await lic.async_instance_fingerprint(hass)
    aioclient_mock.post(
        f"{lic.SHOP_API}/pack",
        text=_sign(
            private, keys, {**PAYLOAD, "id": gift["id"], "name": gift["name"], "instance": fp, "licensee": "Anna"}
        ),
    )
    await lic.async_install(hass, hass.data[DOMAIN], gift["id"])
    assert "neonplan3d_pack_mastershort.fun_halloween" in dismissed

    # four taster packs at once: one notice for all of them, gone once one is installed
    samples = [
        {"id": f"mastershort.{n}_sample", "name": n, "release": 1, "url": "https://shop/s"}
        for n in ("living", "kitchen", "bedroom", "bath")
    ]
    notices.clear()
    aioclient_mock.clear_requests()
    aioclient_mock.post(f"{lic.SHOP_API}/catalog", json={"licensee": "Anna", "packs": [living, gift, *samples]})
    await lic.async_refresh(hass, hass.data[DOMAIN], install_updates=False)
    assert notices == [("neonplan3d_packs_new", "NeonPlan 3D: 4 new packs are ready")]


async def test_a_pack_bound_elsewhere_is_refused_on_import(hass: HomeAssistant, hass_ws_client, monkeypatch) -> None:
    private, keys = _key()
    monkeypatch.setattr(packs, "PACK_PUBLIC_KEYS", keys)
    await _setup(hass)
    client = await hass_ws_client(hass)
    await client.send_json_auto_id(
        {
            "type": "neonplan3d/packs/import",
            "pack": _sign(private, keys, {**PAYLOAD, "instance": packs.fingerprint("x")}),
        }
    )
    result = await client.receive_json()
    assert not result["success"] and result["error"]["code"] == "wrong_instance"


def test_previews_are_checked() -> None:
    """The shop's preview list: only https links, known packs, plain ids and sizes that make sense."""
    raw = {
        "base": "https://mastershort.de/np-previews/",
        "packs": [
            {
                "id": "mastershort.living",
                "name": {"de": "Wohnzimmer"},
                "price": {"de": "5,90 €"},
                "url": {"de": "https://mastershort.de/?p=1273", "en": "http://x"},
            },
            {"id": "bad id!", "name": {"de": "x"}},
        ],
        "items": [
            {
                "p": "mastershort.living",
                "id": "sofa_3",
                "name": {"de": "Sofa", "en": "Sofa"},
                "size": [2.1, 0.9, 0.8],
                "room": ["living"],
                "electric": 1,
            },
            {"p": "mastershort.living", "id": "huge", "name": {"de": "x"}, "size": [500, 1, 1]},
            {"p": "other", "id": "x", "name": {"de": "x"}, "size": [1, 1, 1]},
        ],
        "bundle": {"name": {"de": "Alles-Bundle"}, "price": {"de": "54,90 €"}, "url": {"de": "javascript:alert(1)"}},
    }
    out = lic.clean_previews(raw)
    assert [p["id"] for p in out["packs"]] == ["mastershort.living"]
    assert out["packs"][0]["url"] == {"de": "https://mastershort.de/?p=1273"}
    assert [i["id"] for i in out["items"]] == ["sofa_3"]
    assert out["items"][0]["electric"] is True
    assert out["bundle"] is None
    # a pack the shop's bundle does not hold is marked; an older list without the mark means "in the bundle"
    assert out["packs"][0]["bundle"] is True
    newer = lic.clean_previews({"packs": [{"id": "mastershort.homelab", "name": {"de": "Homelab"}, "bundle": False}]})
    assert newer["packs"][0]["bundle"] is False
    with pytest.raises(lic.LicenseError):
        lic.clean_previews([])


def test_the_trial_is_read_strictly() -> None:
    offer = {"available": True, "active": False, "until": None, "used": False, "days": 7}
    assert lic._trial(offer) == offer
    running = lic._trial(
        {**offer, "available": False, "active": True, "until": "2026-12-11T22:00:00+01:00", "used": True}
    )
    assert running is not None and running["until"] == "2026-12-11T21:00:00Z"
    for bad in (
        None,
        [],
        {**offer, "available": "yes"},
        {k: v for k, v in offer.items() if k != "used"},
        {**offer, "days": 0},
        {**offer, "days": 40},
        {**offer, "days": True},
        {**offer, "until": "tomorrow"},
        # running without an end
        {**offer, "active": True},
    ):
        assert lic._trial(bad) is None, bad


def test_a_shop_answer_from_before_the_trial_is_caught_up_soon() -> None:
    """Stored by 4.0.x (no "trial" field): the first check after the start comes within minutes, not hours."""
    old = {"key": "NP-ABCD-EFGH-2345-6789", "licensee": "Anna", "catalog": [], "checked_at": 1.0, "error": None}
    assert lic.needs_catch_up(old)
    # every check since 4.1 stores the field, None included; without a key there is nothing to ask
    assert not lic.needs_catch_up({**old, "trial": None})
    assert not lic.needs_catch_up({**old, "key": None})
    for _ in range(50):
        assert lic.CATCH_UP_DELAY[0] <= lic.first_check_delay(old) <= lic.CATCH_UP_DELAY[1]
        assert lic.FIRST_CHECK_DELAY[0] <= lic.first_check_delay({**old, "trial": None}) <= lic.FIRST_CHECK_DELAY[1]


async def test_a_recent_check_from_before_the_trial_does_not_make_it_wait(hass: HomeAssistant, aioclient_mock) -> None:
    """The daily check skips the shop after a check under 20 hours ago - not when that answer predates the trial,
    so the trial card shows right after the update."""
    await _setup(hass)
    data = hass.data[DOMAIN]
    offer = {"available": True, "active": False, "until": None, "used": False, "days": 7}
    aioclient_mock.post(f"{lic.SHOP_API}/catalog", json={"licensee": "Anna", "packs": [], "trial": offer})
    # checked by 4.0.x a minute ago
    data.license = {
        "key": "NP-ABCD-EFGH-2345-6789",
        "licensee": "Anna",
        "catalog": [],
        "checked_at": time.time() - 60,
        "error": None,
    }
    await lic.async_refresh_quietly(hass, data)
    assert aioclient_mock.call_count == 1
    status = lic.status(data, await lic.async_instance_fingerprint(hass))
    assert status["trial"] == {**offer, "had": None}
    # the answer has its trial field now: a check this recent waits again
    await lic.async_refresh_quietly(hass, data)
    assert aioclient_mock.call_count == 1


async def test_a_bought_pack_is_never_swapped_for_a_trial_file(
    hass: HomeAssistant, hass_ws_client, aioclient_mock, monkeypatch
) -> None:
    """Time travel bought (installed without an end), then a key whose trial lists it with a newer release: the bought
    file stays, nothing is fetched, and it is not removed when the trial ends."""
    _private, keys = _key()
    monkeypatch.setattr(packs, "PACK_PUBLIC_KEYS", keys)
    monkeypatch.setattr(lic, "PACK_PAUSE", 0.0)
    await _setup(hass)
    client = await hass_ws_client(hass)
    data = hass.data[DOMAIN]
    await data.async_add_pack({**PAYLOAD, "id": "mastershort.pro_timetravel", "release": 1})
    until = "2099-12-11T21:00:00Z"
    running = {"available": False, "active": True, "until": until, "used": True, "days": 7}
    entry = {"id": "mastershort.pro_timetravel", "name": "Zeitreise", "release": 5, "url": "https://shop/tt"}
    entry["trial"] = True
    aioclient_mock.post(f"{lic.SHOP_API}/catalog", json={"licensee": "Anna", "packs": [entry], "trial": running})
    await client.send_json_auto_id({"type": "neonplan3d/license/activate", "key": "NP-ABCD-EFGH-2345-6789"})
    assert (await client.receive_json())["success"]
    aioclient_mock.clear_requests()
    aioclient_mock.post(f"{lic.SHOP_API}/catalog", json={"licensee": "Anna", "packs": [entry], "trial": running})
    await lic.async_refresh(hass, data)
    assert not any(str(c[1]).endswith("/pack") for c in aioclient_mock.mock_calls)
    (kept,) = data.packs
    assert kept["id"] == "mastershort.pro_timetravel" and "valid_until" not in kept
    assert await data.async_drop_expired(datetime.fromisoformat("2100-01-01T00:00:00+00:00")) == []
    assert [p["id"] for p in data.packs] == ["mastershort.pro_timetravel"]
    # the shop list shows it as installed, not as an update to fetch
    status = lic.status(data, await lic.async_instance_fingerprint(hass))
    assert status["packs"][0]["installed"] == 5
    # and fetching the trial file by hand is refused, the bought pack stays
    fp = await lic.async_instance_fingerprint(hass)
    trial_file = {**PAYLOAD, "id": "mastershort.pro_timetravel", "release": 5, "instance": fp}
    trial_file["valid_until"] = "2099-12-11T21:00:00Z"
    aioclient_mock.post(f"{lic.SHOP_API}/pack", text=_sign(_private, keys, trial_file))
    with pytest.raises(lic.LicenseError) as err:
        await lic.async_install(hass, data, "mastershort.pro_timetravel")
    assert err.value.code == "kept_bought"
    assert "valid_until" not in data.packs[0] and data.packs[0]["release"] == 1


async def test_the_free_trial_installs_its_packs_and_they_end(
    hass: HomeAssistant, hass_ws_client, aioclient_mock, monkeypatch
) -> None:
    private, keys = _key()
    monkeypatch.setattr(packs, "PACK_PUBLIC_KEYS", keys)
    monkeypatch.setattr(lic, "PACK_PAUSE", 0.0)
    await _setup(hass)
    client = await hass_ws_client(hass)
    fp = await lic.async_instance_fingerprint(hass)
    data = hass.data[DOMAIN]

    # a free account: the trial may start
    offer = {"available": True, "active": False, "until": None, "used": False, "days": 7}
    aioclient_mock.post(f"{lic.SHOP_API}/catalog", json={"licensee": "Anna", "packs": [], "trial": offer})
    await client.send_json_auto_id({"type": "neonplan3d/license/activate", "key": "NP-ABCD-EFGH-2345-6789"})
    status = (await client.receive_json())["result"]
    assert status["trial"] == {**offer, "had": None}

    # started: the shop answers with the end, its catalog lists the extensions as trial packs, signed with that end
    until = "2099-12-11T21:00:00Z"
    heat = {
        **PAYLOAD,
        "id": "mastershort.pro_heat",
        "name": "Wärme Pro",
        "items": [],
        "features": ["energy_pro"],
        "instance": fp,
        "licensee": "Anna",
        "valid_until": until,
    }
    entry = {"id": heat["id"], "name": heat["name"], "release": 1, "url": "https://shop/heat"}
    running = {"available": False, "active": True, "until": until, "used": True, "days": 7}
    aioclient_mock.clear_requests()
    aioclient_mock.post(f"{lic.SHOP_API}/trial/start", json={"until": until})
    aioclient_mock.post(
        f"{lic.SHOP_API}/catalog", json={"licensee": "Anna", "packs": [{**entry, "trial": True}], "trial": running}
    )
    aioclient_mock.post(f"{lic.SHOP_API}/pack", text=_sign(private, keys, heat))
    await client.send_json_auto_id({"type": "neonplan3d/license/trial_start"})
    result = await client.receive_json()
    assert result["success"], result
    status = result["result"]
    assert status["trial"] == {**running, "had": until}
    assert status["packs"][0]["trial"] is True and status["packs"][0]["installed"] == 1
    started = next(c for c in aioclient_mock.mock_calls if str(c[1]).endswith("/trial/start"))
    assert started[2]["key"] == "NP-ABCD-EFGH-2345-6789" and started[2]["instance"] == fp
    assert started[2]["version"]
    (stored,) = data.packs
    assert stored["valid_until"] == until and stored["features"] == ["energy_pro"]

    # a second start: the shop's code comes through
    aioclient_mock.clear_requests()
    aioclient_mock.post(f"{lic.SHOP_API}/trial/start", status=403, json={"code": "ms_np_trial_used", "message": "used"})
    await client.send_json_auto_id({"type": "neonplan3d/license/trial_start"})
    result = await client.receive_json()
    assert not result["success"] and result["error"]["code"] == "trial_used"

    # a preview pack (a kit in the trial) keeps its flag in the list every screen loads
    await data.async_add_pack({**PAYLOAD, "id": "mastershort.pro_stairs", "preview": True, "valid_until": until})
    await client.send_json_auto_id({"type": "neonplan3d/packs/list"})
    listed = {p["id"]: p for p in (await client.receive_json())["result"]["packs"]}
    assert listed["mastershort.pro_stairs"]["preview"] is True and "preview" not in listed["mastershort.pro_heat"]
    await data.async_remove_pack("mastershort.pro_stairs")

    # bought during the trial: the catalog lists it without the mark, the bought file (no end) replaces the trial one
    aioclient_mock.clear_requests()
    aioclient_mock.post(f"{lic.SHOP_API}/catalog", json={"licensee": "Anna", "packs": [entry], "trial": running})
    bought = {k: v for k, v in heat.items() if k != "valid_until"}
    aioclient_mock.post(f"{lic.SHOP_API}/pack", text=_sign(private, keys, bought))
    await lic.async_refresh(hass, data)
    assert [p["id"] for p in data.packs] == ["mastershort.pro_heat"] and "valid_until" not in data.packs[0]

    # a trial pack whose time ran out: left out of the list at once and removed; bought packs stay
    revision = data.revision
    ended = {**PAYLOAD, "id": "mastershort.pro_sound", "valid_until": "2020-01-01T00:00:00Z"}
    await data.async_add_pack(ended)
    await client.send_json_auto_id({"type": "neonplan3d/packs/list"})
    listed = (await client.receive_json())["result"]["packs"]
    assert [p["id"] for p in listed] == ["mastershort.pro_heat"]
    await hass.async_block_till_done()
    assert [p["id"] for p in data.packs] == ["mastershort.pro_heat"]

    # ... on license/get and on the shop check as well
    await data.async_add_pack(ended)
    await client.send_json_auto_id({"type": "neonplan3d/license/get"})
    assert (await client.receive_json())["success"]
    assert [p["id"] for p in data.packs] == ["mastershort.pro_heat"]
    await data.async_add_pack(ended)
    over = {"available": False, "active": False, "until": None, "used": True, "days": 7}
    aioclient_mock.clear_requests()
    aioclient_mock.post(f"{lic.SHOP_API}/catalog", json={"licensee": "Anna", "packs": [entry], "trial": over})
    status = await lic.async_refresh(hass, data)
    assert [p["id"] for p in data.packs] == ["mastershort.pro_heat"]
    # the trial is over: the end it had stays known (the extensions page says so once)
    assert status["trial"] == {**over, "had": until}

    # ... and when Home Assistant starts again
    await data.async_add_pack(ended)
    again = FloorplanData(hass)
    await again.async_load()
    assert [p["id"] for p in again.packs] == ["mastershort.pro_heat"]
    # the plan is never touched
    assert data.revision == revision

    # an ended trial pack is refused when it is fetched again
    aioclient_mock.clear_requests()
    aioclient_mock.post(f"{lic.SHOP_API}/pack", text=_sign(private, keys, {**ended, "instance": fp}))
    with pytest.raises(lic.LicenseError) as err:
        await lic.async_install(hass, data, "mastershort.pro_sound")
    assert err.value.code == "expired"
