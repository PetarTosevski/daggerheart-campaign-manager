"use client";

import { useMutation } from "convex/react";
import { useRef, useState } from "react";

import { brandButton } from "@/components/brand/buttons";
import { errorMessage } from "@/lib/convex-errors";
import { parseUvtt, UVTT_MAX_LIGHTS, UVTT_MAX_TEXT, type UvttMap } from "@/lib/domain/combat-map/uvtt";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

// A map from a Universal VTT file (.dd2vtt, .df2vtt, .uvtt; plan .omc/plans/uvtt-import.yaml, tracer UV1): the file is
// read in the browser, its image goes through the map image upload (`imageUploadUrl`, `attachImage`), the grid is lined
// up from the file's pixels per square (`setGrid`) and its walls, doors and lights (as wall torches) are added in one call
// (`importRuns`).

/** The server's image limit (MAX_COMBAT_IMAGE_BYTES). A larger image is re-encoded here first. */
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const ACCEPT = ".dd2vtt,.df2vtt,.uvtt,.json,application/json";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What the GM is told after an import. `torches`: how many of the file's lights the server added as wall torches. */
function importSummary(map: UvttMap, torches: number): string {
  const walls = count(map.walls, "wall", "walls");
  const doors = count(map.doors, "door", "doors");
  const parts = [torches > 0 ? `Imported ${walls}, ${doors} and ${count(torches, "wall torch", "wall torches")}.` : `Imported ${walls} and ${doors}.`];
  if (map.skipped > 0) parts.push(`${count(map.skipped, "short wall was", "short walls were")} left out: a map holds at most 400.`);
  const over = map.lights.length - torches + map.lightsOverCap;
  if (over > 0) parts.push(`${count(over, "light was", "lights were")} left out: a map holds at most ${UVTT_MAX_LIGHTS} objects.`);
  if (map.lightsUnread > 0) parts.push(`${count(map.lightsUnread, "light", "lights")} in the file had no usable position.`);
  return parts.join(" ");
}

/** The file's image as a blob the server accepts: as it is when it fits, otherwise re-encoded (WebP, then JPEG). */
async function imageBlob(map: UvttMap): Promise<{ blob: Blob; width: number; height: number }> {
  const original = await (await fetch(`data:${map.imageType};base64,${map.image}`)).blob();
  const bitmap = await createImageBitmap(original).catch(() => null);
  if (bitmap === null) throw new Error("Couldn’t read the image in that map file.");
  const { width, height } = bitmap;
  if (original.size <= MAX_IMAGE_BYTES) {
    bitmap.close();
    return { blob: original, width, height };
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  bitmap.close();
  for (const [type, quality] of [["image/webp", 0.9], ["image/jpeg", 0.85], ["image/jpeg", 0.7]] as const) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
    if (blob !== null && blob.type === type && blob.size <= MAX_IMAGE_BYTES) return { blob, width, height };
  }
  throw new Error("The image in that map file is too large (over 8 MB even after compressing).");
}

/**
 * A button that picks a Universal VTT map file and makes a new map from it. Reports the new map and a summary line
 * through `onDone`; an error shows under the button.
 */
export function UvttImportButton({
  campaignId,
  label,
  className = brandButton({ variant: "neutral" }),
  onDone,
}: {
  campaignId: Id<"campaigns">;
  label: string;
  className?: string;
  onDone: (mapId: Id<"combatMaps">, summary: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const uploadUrl = useMutation(api.combatMaps.imageUploadUrl);
  const attach = useMutation(api.combatMaps.attachImage);
  const setGrid = useMutation(api.combatMaps.setGrid);
  const importRuns = useMutation(api.combatMapWalls.importRuns);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(file: File) {
    setError(null);
    if (file.size > UVTT_MAX_TEXT) return setError("That map file is too large to read.");
    setBusy(true);
    try {
      const parsed = parseUvtt(await file.text());
      if (!parsed.ok) return setError(parsed.message);
      const map = parsed.map;
      const { blob, width, height } = await imageBlob(map);
      const url = await uploadUrl({ campaignId });
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": blob.type }, body: blob });
      if (!res.ok) throw new Error("The upload failed. Try again.");
      const { storageId } = (await res.json()) as { storageId: Id<"_storage"> };
      const name = file.name.replace(/\.[^.]+$/, "").slice(0, 80);
      const attached = await attach({ campaignId, storageId, width, height, name });
      if (!attached.ok) return setError(attached.message);
      const mapId = attached.mapId;
      // From here on the map exists: a failure below still leaves a usable image map, so it is opened either way.
      try {
        await setGrid({ campaignId, mapId, grid: { cell: map.pixelsPerGrid, offsetX: 0, offsetY: 0 }, imageWidth: width, imageHeight: height });
        const { torches } = await importRuns({ campaignId, mapId, runs: map.runs, lights: map.lights.map(({ x, y, range }) => ({ x, y, ...(range === null ? {} : { range }) })) });
        onDone(mapId, importSummary(map, torches));
      } catch (e) {
        onDone(mapId, `The map image was imported, but its walls, doors and lights were not: ${errorMessage(e)}`);
      }
    } catch (e) {
      setError(e instanceof Error && !("data" in e) ? e.message : errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="cm-upload">
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        className="cm-sr"
        tabIndex={-1}
        aria-hidden="true"
        data-testid="map-uvtt-input"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void run(file);
        }}
      />
      <button type="button" className={className} disabled={busy} onClick={() => input.current?.click()}>
        {busy ? "Importing…" : label}
      </button>
      {error ? (
        <span role="alert" className="cm-upload-err">
          {error}
        </span>
      ) : null}
    </span>
  );
}
