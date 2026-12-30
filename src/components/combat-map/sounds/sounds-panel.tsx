"use client";

import "./sounds.css";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { errorMessage } from "@/lib/convex-errors";
import { MAX_SPOTS_PER_MAP } from "@/lib/domain/audio";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { CombatMapSummary } from "../slots";

/** GM, left column in Play: puts a track from the music library on the map on screen. Its marker then sets the rest. */
export function SoundsPanel({ campaignId, map }: { campaignId: Id<"campaigns">; map: CombatMapSummary }) {
  const library = useQuery(api.audio.library, { campaignId });
  const spots = useQuery(api.audioSpots.list, { campaignId, mapId: map._id });
  const add = useMutation(api.audioSpots.add);
  const [picked, setPicked] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lists = library?.playlists.filter((playlist) => playlist.tracks.length > 0);
  // A picked track that was deleted since is no longer picked.
  const trackId = lists?.some((playlist) => playlist.tracks.some((track) => track._id === picked)) ? picked : "";
  const full = spots !== undefined && spots.length >= MAX_SPOTS_PER_MAP;

  function place() {
    setError(null);
    setAdding(true);
    add({ campaignId, mapId: map._id, trackId })
      .catch((e: unknown) => setError(errorMessage(e)))
      .finally(() => setAdding(false));
  }

  return (
    <section className="cm-card" aria-label="Map sounds">
      <div className="cm-row cm-between">
        <h2 className="cm-h">Map sounds</h2>
        {spots === undefined ? null : (
          <span className="cm-muted">
            {spots.length} of {MAX_SPOTS_PER_MAP}
          </span>
        )}
      </div>
      {lists === undefined ? (
        <p role="status" className="cm-muted cm-m0">
          Loading the tracks…
        </p>
      ) : lists.length === 0 ? (
        <p className="cm-muted cm-m0">Add a track to a playlist first (the sound button), then place it here.</p>
      ) : (
        <>
          <p className="cm-muted cm-m0">
            {map.live
              ? "Each player hears a sound by how close their character stands to it. It appears in the middle of the map: drag its marker into place, or select it to change it."
              : "This map is not live, so nobody hears its sounds yet."}
          </p>
          <div className="cm-row">
            <select className="cm-in cm-snd-pick" aria-label="Track to place" value={trackId} onChange={(e) => setPicked(e.target.value)}>
              <option value="">Choose a track</option>
              {lists.map((playlist) => (
                <optgroup key={playlist._id} label={playlist.name}>
                  {playlist.tracks.map((track) => (
                    <option key={track._id} value={track._id}>
                      {track.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <BrandButton type="button" variant="neutral" disabled={trackId === "" || full || adding} onClick={place}>
              Add sound
            </BrandButton>
          </div>
          {full ? <p className="cm-muted cm-m0">This map is full. Remove a sound to add another.</p> : null}
        </>
      )}
      {error === null ? null : (
        <p role="alert" className="cm-alert cm-m0">
          {error}
        </p>
      )}
    </section>
  );
}
