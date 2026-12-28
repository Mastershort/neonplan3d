import assert from "node:assert/strict";
import { test } from "node:test";
import { areaEntities, mediaScreenLit, unassignedEntities } from "./devices.ts";
import { doorbellCamera } from "./director.ts";
import { furnitureEntityFilter, isCameraModel, linkCameraModel } from "./furniture-links.ts";
import { newFloor, type Furniture } from "./model.ts";
import { isRadiator, packType, setPacks, type FurniturePack } from "./packs.ts";
import type { HassEntity, HomeAssistant } from "./types.ts";

// the smart home pack's outdoor camera as a user's backup has it (#1395, #1325)
const pack: FurniturePack = {
  id: "mastershort.smarthome",
  name: "Smart-Home & Technik",
  publisher: "mastershort",
  licensee: null,
  items: [
    {
      id: "camera_outdoor",
      name: { de: "Außenkamera (Wand)", en: "Outdoor camera (wall)" },
      family: "camera",
      group: "tech",
      mount: "wall",
      electric: true,
      size: [0.1, 0.25, 0.12],
      wall_y: 2.4,
      parts: [{ shape: "box", x: 0, z: 0, w: 1, d: 1, y: 0, h: 1, color: "dark" }],
    },
    {
      id: "video_doorbell",
      name: { de: "Video-Türklingel", en: "Video doorbell" },
      group: "tech",
      mount: "wall",
      electric: true,
      size: [0.06, 0.03, 0.15],
      wall_y: 1.25,
      parts: [{ shape: "box", x: 0, z: 0, w: 1, d: 1, y: 0, h: 1, color: "dark" }],
    },
  ],
} as FurniturePack;

const st = (entity_id: string, state: string, attributes: Record<string, unknown> = {}): HassEntity => ({ entity_id, state, attributes }) as HassEntity;

// Reolink cameras through ONVIF (two streams of one device) and the doorbell's person sensor
const hass = {
  language: "de",
  areas: { carport: { area_id: "carport", name: "Carport" } },
  devices: { onvif_c510w: { id: "onvif_c510w", area_id: "carport", name: "C510W" } },
  entities: {
    "camera.c510w_mainstream": { entity_id: "camera.c510w_mainstream", device_id: "onvif_c510w", area_id: null, platform: "onvif" },
    "camera.c510w_minorstream": { entity_id: "camera.c510w_minorstream", device_id: "onvif_c510w", area_id: null, platform: "onvif" },
    "binary_sensor.carport_c510w_person_detection": { entity_id: "binary_sensor.carport_c510w_person_detection", device_id: "onvif_c510w", area_id: null, platform: "reolink" },
    "light.flur": { entity_id: "light.flur", area_id: "carport" },
  },
  states: {
    "camera.c510w_mainstream": st("camera.c510w_mainstream", "idle", { friendly_name: "C510W Mainstream", supported_features: 2 }),
    "camera.c510w_minorstream": st("camera.c510w_minorstream", "streaming", { friendly_name: "C510W Minorstream", supported_features: 2 }),
    "binary_sensor.carport_c510w_person_detection": st("binary_sensor.carport_c510w_person_detection", "off", { device_class: "occupancy" }),
    "light.flur": st("light.flur", "on"),
    "switch.steckdose": st("switch.steckdose", "off"),
  },
} as unknown as HomeAssistant;

const model = (type: string, extra: Partial<Furniture> = {}): Furniture =>
  ({ id: "cam1", type, x: 2, z: 3, rotation: 90, w: 0.1, d: 0.25, h: 0.12, variant: null, entity: null, ...extra }) as Furniture;

const offered = (f: Furniture) => Object.keys(hass.states).filter(furnitureEntityFilter(hass, f));

test("a camera model from a pack offers the Home Assistant cameras in its Device field (#1395, #1325)", () => {
  setPacks([pack]);
  const outdoor = model(packType("mastershort.smarthome", "camera_outdoor"));
  assert.equal(isCameraModel(outdoor), true);
  const ids = offered(outdoor);
  assert.ok(ids.includes("camera.c510w_mainstream"), ids.join());
  assert.ok(ids.includes("camera.c510w_minorstream"), ids.join());
  // the other devices it took before stay offered
  assert.ok(ids.includes("switch.steckdose"));
  assert.ok(!ids.includes("light.flur"));
  // the doorbell model too
  assert.ok(offered(model(packType("mastershort.smarthome", "video_doorbell"))).includes("camera.c510w_minorstream"));
  // a model that already is a placed camera's look, a lamp or a TV: no cameras
  assert.equal(isCameraModel(model(outdoor.type, { look_of: "camera.c510w_mainstream" })), false);
  assert.ok(!offered(model(outdoor.type, { look_of: "camera.c510w_mainstream" })).some((id) => id.startsWith("camera.")));
  assert.ok(!offered(model("lamp_ceiling")).some((id) => id.startsWith("camera.")));
  assert.deepEqual(offered(model("lamp_ceiling")).sort(), ["light.flur", "switch.steckdose"]);
  setPacks([]);
});

test("Reolink cameras are offered for placing: through their device's area or without one", () => {
  assert.ok(areaEntities(hass, "carport").includes("camera.c510w_minorstream"));
  assert.ok(areaEntities(hass, "carport").includes("camera.c510w_mainstream"));
  const loose = { ...hass, devices: {}, entities: { ...hass.entities } } as unknown as HomeAssistant;
  assert.ok(unassignedEntities(loose).includes("camera.c510w_minorstream"));
});

test("a camera set on a camera model is placed where the model stands; the live director then finds it", () => {
  const floor = newFloor("eg", "EG", 0);
  const other = newFloor("og", "OG", 3);
  other.placements.push({ entity_id: "camera.c510w_mainstream", x: 9, z: 9, y: null });
  other.furniture.push(model("camera_dome", { id: "oldlook", entity: "none", look_of: "camera.c510w_mainstream" }));
  floor.furniture.push(model("pack:mastershort.smarthome:camera_outdoor"));
  const floors = [floor, other];
  const placedIds = () => floors.flatMap((f) => f.placements.map((p) => p.entity_id));
  // the director lists only placed cameras: the minor stream is none
  assert.equal(doorbellCamera(hass, "binary_sensor.carport_c510w_person_detection", placedIds().filter((id) => id !== "camera.c510w_mainstream")), null);
  linkCameraModel(floors, floor, "cam1", "camera.c510w_mainstream");
  assert.deepEqual(floor.placements, [{ entity_id: "camera.c510w_mainstream", x: 2, z: 3, y: null, rotation: 90 }]);
  assert.equal(other.placements.length, 0);
  assert.equal(other.furniture.length, 0);
  assert.equal(floor.furniture[0].look_of, "camera.c510w_mainstream");
  assert.equal(floor.furniture[0].entity, "none");
  assert.ok(placedIds().filter((id) => id.startsWith("camera.")).includes("camera.c510w_mainstream"));
  assert.equal(doorbellCamera(hass, "binary_sensor.carport_c510w_person_detection", placedIds()), "camera.c510w_mainstream");
});

test("a smart display's screen glows while its media player plays, not while it is idle (#1417)", () => {
  for (const s of ["playing", "paused", "buffering", "on"]) assert.equal(mediaScreenLit(st("media_player.ma_kueche", s)), true, s);
  for (const s of ["idle", "off", "standby", "unavailable", "unknown"]) assert.equal(mediaScreenLit(st("media_player.ma_kueche", s)), false, s);
  assert.equal(mediaScreenLit(undefined), false);
  // a TV's home screen: Android TV and Fire TV say "idle" while the picture is on
  assert.equal(mediaScreenLit({ entity_id: "media_player.tv", state: "idle", attributes: { device_class: "tv" } } as never), true);
});

test("a pack's tall designer radiator takes a thermostat like the built-in radiator; a towel radiator and a radiator thermostat do not (#1481)", () => {
  assert.equal(isRadiator("radiator"), true);
  assert.equal(isRadiator(packType("mastershort.utility", "radiator_tall")), true);
  assert.equal(isRadiator(packType("mastershort.bath", "towel_radiator_50_120")), false);
  assert.equal(isRadiator(packType("mastershort.smarthome", "radiator_thermostat")), false);
  assert.equal(isRadiator("radiator_tall"), false);
  const filter = furnitureEntityFilter({ states: {}, entities: {}, devices: {} } as unknown as HomeAssistant, model(packType("mastershort.utility", "radiator_tall")));
  assert.equal(filter("climate.wohnzimmer"), true);
  assert.equal(filter("switch.steckdose"), false);
});
