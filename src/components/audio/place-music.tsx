"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { SlotBoundary } from "@/components/party/session/boundary";
import { errorMessage } from "@/lib/convex-errors";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { SOUND } from "./labels";

import "./sound-dock.css";

type Props = {
  campaignId: Id<"campaigns">;
  /** "world" (the world map) or a combat map's id. */
  target: string;
  /** What the place is called, for the picker's label ("the world map", a map's name). */
  label: string;
  /** Show a Play button next to the picker (the world map: nothing in the app "switches" to it). */
  play?: boolean;
  className?: string;
};

/**
 * GM: the playlist attached to a place (plan audio-player AU3; docs/tasks/TASK-AU3-AUDIO-LINKS.md). A combat map's
 * playlist starts when the map is set live (`combatMaps.setLive`); the world map's has a Play button. Shows nothing
 * until the campaign has a playlist, and nothing if the playlists fail to load (its own error boundary, rule 11).
 */
export function PlaceMusic(props: Props) {
  return (
    <SlotBoundary fallback={null}>
      <Picker {...props} />
    </SlotBoundary>
  );
}

function Picker({ campaignId, target, label, play = false, className }: Props) {
  const library = useQuery(api.audio.library, { campaignId });
  const setLink = useMutation(api.audio.setLink).withOptimisticUpdate((store, args) => {
    const current = store.getQuery(api.audio.library, { campaignId: args.campaignId });
    if (current === undefined) return;
    const links = current.links.filter((link) => link.target !== args.target);
    const playlist = current.playlists.find((p) => p._id === args.playlistId);
    store.setQuery(api.audio.library, { campaignId: args.campaignId }, { ...current, links: playlist === undefined ? links : [...links, { target: args.target, playlistId: playlist._id }] });
  });
  const playPlaylist = useMutation(api.audio.playPlaylist);
  const [error, setError] = useState<string | null>(null);

  if (library === undefined || library.playlists.length === 0) return null;
  const linked = library.links.find((link) => link.target === target)?.playlistId ?? null;
  // A soundboard never plays as a whole, so it cannot be a place's music (one already attached stays listed).
  const options = library.playlists.filter((p) => p.mode !== "soundboard" || p._id === linked);
  const run = (call: Promise<unknown>) => {
    setError(null);
    call.catch((e: unknown) => setError(errorMessage(e)));
  };

  return (
    <span className={`snd-place${className === undefined ? "" : ` ${className}`}`} data-testid="place-music">
      <select
        className="snd-select"
        aria-label={`Music for ${label}`}
        value={linked ?? ""}
        onChange={(e) => run(setLink({ campaignId, target, playlistId: e.target.value === "" ? null : e.target.value }))}
      >
        <option value="">♪ {SOUND.noMusic}</option>
        {options.map((playlist) => (
          <option key={playlist._id} value={playlist._id}>
            ♪ {playlist.name}
          </option>
        ))}
      </select>
      {play && linked !== null ? (
        <BrandButton size="sm" variant="neutral" aria-label={`Play the music for ${label}`} onClick={() => run(playPlaylist({ campaignId, playlistId: linked }))}>
          ▶ {SOUND.playHere}
        </BrandButton>
      ) : null}
      {error === null ? null : (
        <span className="snd-warn" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
