// World map HD (plan world-map-hd, WM2): the large file is picked only when the map is drawn wider, in device pixels
// (map CSS width x devicePixelRatio x the root CSS zoom), than the 1x file.

import { describe, expect, it } from "vitest";

import generated from "../../src/lib/world/map-hd.generated.json";
import { hdMapFor, pickHdMap } from "../../src/lib/world/map-hd";
import { WORLD_MAPS } from "../../src/lib/world/map-state";

/** The root CSS zoom on a mouse screen (globals.css, "Website scale"). */
const MOUSE_ZOOM = 0.8;

/** The map's CSS width at fit on a screen `screenWidth` px wide: the page's CSS width (screen / root zoom) less ~25 % of side panels. */
const fitWidth = (screenWidth: number, zoom = MOUSE_ZOOM) => (screenWidth / zoom) * 0.75;

const pick = (frameId: string, drawnWidth: number, devicePixelRatio: number, rootZoom = MOUSE_ZOOM, custom = false) =>
  pickHdMap({ frameId, custom, baseWidth: WORLD_MAPS[frameId as keyof typeof WORLD_MAPS].width, drawnWidth, devicePixelRatio, rootZoom });

describe("pickHdMap", () => {
  it("lists a large file for every built-in map, wider than its 1x file", () => {
    for (const [frameId, map] of Object.entries(WORLD_MAPS)) {
      const hd = hdMapFor(frameId);
      expect(hd, frameId).not.toBeNull();
      expect(hd!.width, frameId).toBeGreaterThan(map.width);
    }
    expect(hdMapFor("custom")).toBeNull();
  });

  it("keeps the 1x file on a 1440 px laptop at fit (dpr 1, root zoom 0.8), even with the map full width", () => {
    for (const frameId of ["five-banners-burning", "age-of-umbra", "motherboard", "journey-to-horizon"]) {
      expect(pick(frameId, fitWidth(1440), 1), frameId).toBeNull();
      expect(pick(frameId, 1440 / MOUSE_ZOOM, 1), frameId).toBeNull();
    }
    expect(pick("witherwild", fitWidth(1440), 1)).toBeNull();
  });

  it("picks the large Witherwild file on a 4K TV (3840 px, dpr 1) at fit", () => {
    expect(pick("witherwild", fitWidth(3840), 1)).toEqual(generated.witherwild);
    expect(generated.witherwild.width).toBe(6212);
  });

  it("picks the large file once the map is zoomed in past the 1x width", () => {
    // 1x Five Banners is 3169 px: at 1800 CSS px and zoom 0.8 that is 1440 device px; zoomed to 3x, 4320.
    expect(pick("five-banners-burning", 1800, 1)).toBeNull();
    expect(pick("five-banners-burning", 1800 * 3, 1)).toEqual(generated["five-banners-burning"]);
    // Exactly the 1x width is not wider.
    expect(pick("witherwild", 1553, 1, 1)).toBeNull();
    expect(pick("witherwild", 1554, 1, 1)).toEqual(generated.witherwild);
  });

  it("picks the large file on a 2x screen where the same map at dpr 1 keeps the 1x one", () => {
    const width = fitWidth(1440);
    expect(pick("witherwild", width, 1)).toBeNull();
    expect(pick("witherwild", width, 2)).toEqual(generated.witherwild);
  });

  it("follows the root zoom: a touch screen (zoom 1) draws more device pixels than a mouse one (0.8)", () => {
    expect(pick("witherwild", 1800, 1, 0.8)).toBeNull();
    expect(pick("witherwild", 1800, 1, 1)).toEqual(generated.witherwild);
  });

  it("never picks a large file for an uploaded map, an unknown frame or bad inputs", () => {
    expect(pick("witherwild", 8000, 3, 1, true)).toBeNull();
    expect(pickHdMap({ frameId: "custom", custom: false, baseWidth: 1600, drawnWidth: 8000, devicePixelRatio: 2, rootZoom: 1 })).toBeNull();
    expect(pick("witherwild", Number.NaN, 2)).toBeNull();
    expect(pick("witherwild", 8000, 0)).toBeNull();
    expect(pickHdMap({ frameId: "witherwild", custom: false, baseWidth: 0, drawnWidth: 8000, devicePixelRatio: 2, rootZoom: 1 })).toBeNull();
    // A 1x file as large as the large one has nothing to gain.
    expect(pickHdMap({ frameId: "witherwild", custom: false, baseWidth: 6212, drawnWidth: 9000, devicePixelRatio: 2, rootZoom: 1 })).toBeNull();
  });
});
