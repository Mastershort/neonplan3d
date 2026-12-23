// Which Home Assistant entities a furniture item's "Device" field offers: a lamp its lights and switches, a TV its
// media players, a radiator its thermostat … Kept apart from the editor so it can be tested without a browser.

import { isMediaFurniture, isStatusSensor } from "./devices.ts";
import { isLamp, type Floor, type Furniture } from "./model.ts";
import { isPackHeater, isPackSensor, isPackType, isRadiator, isRobotVacuum, packDisplay, packMotion } from "./packs.ts";
import type { HomeAssistant } from "./types.ts";

const ALARM_CLASSES = new Set(["smoke", "gas", "carbon_monoxide", "heat", "moisture", "safety", "sound", "problem"]);

/**
 * A camera or doorbell model from the library (not one that is already a placed camera's look): it takes a Home
 * Assistant camera in its Device field and then becomes that camera's look (#1395).
 */
export function isCameraModel(f: Pick<Furniture, "type" | "look_of">): boolean {
  return !f.look_of && /camera|doorbell/.test(f.type);
}

/**
 * A camera model gets a Home Assistant camera (#1395): the camera's pin goes where the model stands (taken from any
 * other floor), and the model becomes its look, replacing a look the camera had – as if the camera had been placed
 * first and then given this model. Changes `floors` in place.
 */
export function linkCameraModel(floors: Floor[], floor: Floor, itemId: string, cameraId: string): void {
  for (const fl of floors) {
    if (fl !== floor) fl.placements = fl.placements.filter((p) => p.entity_id !== cameraId);
    fl.furniture = fl.furniture.filter((m) => m.id === itemId || m.look_of !== cameraId);
  }
  const item = floor.furniture.find((m) => m.id === itemId);
  if (!item) return;
  Object.assign(item, { entity: "none", look_of: cameraId });
  const pl = floor.placements.find((p) => p.entity_id === cameraId);
  if (pl) Object.assign(pl, { x: item.x, z: item.z, rotation: item.rotation });
  else floor.placements.push({ entity_id: cameraId, x: item.x, z: item.z, y: null, rotation: item.rotation });
}

/** The filter for the entities a furniture item's Device field offers. */
export function furnitureEntityFilter(hass: HomeAssistant, f: Pick<Furniture, "type" | "look_of">): (id: string) => boolean {
  const media = isMediaFurniture(f.type);
  // a pack item with only a status light (a 3D printer's panel, a wallbox's LED) links like any device:
  // "Device", with media players, switches and status sensors to choose from
  const tvLike = media && (!isPackType(f.type) || packDisplay(f.type));
  const lamp = isLamp(f.type);
  const cameraModel = isCameraModel(f);
  return (id) =>
    // a camera model also takes a camera (#1395) – checked on its own: inside the chain below "camera || lamp ? …"
    // would have tested the camera against the lamp's domains and dropped every camera (#1325)
    (cameraModel && id.startsWith("camera.")) ||
    (lamp
      ? // a lamp can follow a light or a plain switch (e.g. a relay that switches the ceiling light)
        /^(light|switch|input_boolean)\./.test(id)
      : tvLike
        ? // a media player, or the smart plug an older TV is switched with; a roll-down screen also its motor's cover (#511)
          /^(media_player|switch|input_boolean|light)\./.test(id) || (packMotion(f.type) === "screen" && id.startsWith("cover."))
        : f.type === "awning"
          ? id.startsWith("cover.")
          : packMotion(f.type) === "curtain"
            ? // a motorised curtain: its motor's cover (or a switch that drives it, #511)
              /^(cover|switch|input_boolean)\./.test(id)
            : isRadiator(f.type) || f.type === "ac_unit"
              ? id.startsWith("climate.")
              : isRobotVacuum(f.type)
                ? id.startsWith("vacuum.")
                : // or a status sensor (a 3D printer's print status: running, idle, finish …)
                  // (a robot vacuum from a pack, e.g. the one with its dock, follows its vacuum entity; a motorised
                  // curtain its cover, #286)
                  /^(switch|media_player|fan|input_boolean|climate|vacuum|cover)\./.test(id) ||
                  // a pack's heat pump indoor unit, boiler or buffer tank: its water_heater entity (#645)
                  (isPackHeater(f.type) && id.startsWith("water_heater.")) ||
                  // a pack's sensor model (motion, presence, contact, leak …): any sensor, with or without a class (#810)
                  (isPackSensor(f.type) && /^(binary_sensor|sensor)\./.test(id)) ||
                  isStatusSensor(hass.states[id]) ||
                  // alarms that report as binary sensors (binary_sensor.…_smoke, #490); a smoke detector takes any
                  (id.startsWith("binary_sensor.") && (f.type.endsWith("smoke_detector") || ALARM_CLASSES.has(String(hass.states[id]?.attributes.device_class ?? "")))));
}
