"use client";

import { useMutation, useQuery } from "convex/react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useId, useState } from "react";

import { useCampaign } from "@/app/(gm)/campaigns/[campaignId]/campaign-shell";
import { BrandButton } from "@/components/brand/buttons";
import { SlotBoundary } from "@/components/party/session/boundary";
import { errorMessage } from "@/lib/convex-errors";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { setSoundDockOpen, useSoundDockState } from "./dock-store";
import { SOUND } from "./labels";
import { setListening, useListening } from "./listening";
import type { HeardSpot } from "./table-player";
import { useTableAudio, type NowPlaying } from "./use-table-audio";

import "./sound-dock.css";

/* The GM's playlists are their own chunk, fetched the first time a GM opens the dock (PF5: small page bundles). */
const GmLibrary = dynamic(() => import("./gm-library").then((module) => module.GmLibrary), { ssr: false });

/**
 * The music and sound player on every campaign page (plan audio-player AU2; docs/tasks/TASK-AU2-AUDIO-WEB.md): a pill
 * bottom-left that plays what the table hears on this device. Members see the track and set their own volume; the GM
 * also gets pause, skip, stop and the playlists. Mounted by the campaign layout inside the campaign shell. Its queries
 * sit in an error boundary (rule 11): a broken player must not take a page with it.
 */
export function SoundDock() {
  return (
    <SlotBoundary fallback={null}>
      <Dock />
    </SlotBoundary>
  );
}

function Dock() {
  const campaign = useCampaign();
  const campaignId = campaign._id;
  const isGm = campaign.role === "gm" && !campaign.ownerView;
  const now = useQuery(api.audio.nowPlaying, { campaignId });
  const spots = useQuery(api.audioSpots.heard, { campaignId });
  const listening = useListening();
  const next = useMutation(api.audio.next);
  const setDuration = useMutation(api.audio.setDuration);
  // Both run from an audio element's own event on the GM's device, never from an effect (rule 13). The server moves
  // on by itself when it knows a track's length; this call covers a track whose length it does not know yet.
  const { host, blocked, enable, failed } = useTableAudio(now, spots, listening, {
    onEnded: (ended) => {
      if (isGm) void next({ campaignId, fromTrackId: ended.trackId, fromStartedAt: ended.startedAt }).catch(() => undefined);
    },
    onDuration: (loaded, durationMs) => {
      if (isGm && loaded.durationMs === undefined) void setDuration({ campaignId, trackId: loaded.trackId, durationMs }).catch(() => undefined);
    },
  });
  // Open or closed lives in a small store, shared with the Combat Map's app bar button (./bar-button.tsx).
  const { open, inBar } = useSoundDockState();
  const setOpen = setSoundDockOpen;
  const panelId = useId();
  // On the Combat Map the dock opens from the app bar's sound button and has no floating pill, which covered a control
  // there (AV2). Where the map has no bar (a phone, or the bar hidden for full screen) the pill is a round icon.
  const compact = usePathname() === `/campaigns/${campaignId}/combat-map`;

  const track = now?.track ?? null;
  const layers = now?.layers ?? [];
  const placed = spots ?? [];
  // What the pill names: the music, else the first layer, else the first sound heard from the map.
  const heard = track ?? layers[0] ?? placed[0] ?? null;
  // A player with nothing to hear has nothing to set: no pill until something plays (or a one-shot was held back).
  const shown = isGm || heard !== null || blocked || (inBar && open);
  // With the bar's button on screen the pill shows only to say the browser is holding the sound back.
  const pill = !inBar || blocked;

  return (
    <>
      {/* Always mounted so the sound survives the panel closing: the player keeps its audio elements in here. */}
      <div ref={host} hidden data-testid="table-audio-host" />
      {shown ? (
        <div className="snd-dock" data-open={open} data-compact={compact && !open && !blocked} data-place={inBar ? "bar" : "corner"}>
          {open ? (
            <section id={panelId} className="snd-panel" aria-label={SOUND.dock}>
              <NowLine track={track} failed={failed} quiet={layers.length + placed.length > 0} />
              <LayerList campaignId={campaignId} layers={layers} isGm={isGm} />
              <PlacedList spots={placed} />
              {blocked ? (
                <p className="snd-note" role="status">
                  {SOUND.blocked}{" "}
                  <BrandButton size="sm" variant="confirm" onClick={enable}>
                    {SOUND.enable}
                  </BrandButton>
                </p>
              ) : null}
              <VolumeRow />
              {isGm ? <Transport campaignId={campaignId} track={track} layered={layers.length > 0} /> : null}
              {isGm ? (
                <SlotBoundary fallback={<p className="snd-note">Couldn’t load the playlists.</p>}>
                  <GmLibrary campaignId={campaignId} playingIds={[...(track === null ? [] : [track.trackId]), ...layers.map((layer) => layer.trackId)]} />
                </SlotBoundary>
              ) : null}
            </section>
          ) : null}
          {pill ? (
            <button
              type="button"
              className="snd-pill"
              data-testid="sound-pill"
              data-alert={blocked}
              aria-expanded={open}
              aria-controls={open ? panelId : undefined}
              aria-label={compact && !blocked ? `${SOUND.dock}${heard === null ? "" : `: ${heard.name}`}` : undefined}
              onClick={() => {
                // The first click on the page also lets the browser start the sound it held back.
                if (blocked) enable();
                setOpen(!open);
              }}
            >
              <span aria-hidden="true">{blocked || listening.muted ? "🔇" : "♪"}</span>
              <span className="snd-pill-text">{blocked ? SOUND.enable : heard === null ? SOUND.dock : heard.name}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function NowLine({ track, failed, quiet }: { track: NowPlaying["track"]; failed: boolean; quiet: boolean }) {
  if (track === null) return <p className="snd-now">{quiet ? SOUND.noMusicNow : SOUND.nothing}</p>;
  return (
    <div className="snd-now" role="status" data-testid="sound-now">
      <strong>{track.name}</strong>
      <span className="snd-dim">
        {track.playlist}
        {track.pausedAt === undefined ? "" : ` · ${SOUND.paused}`}
      </span>
      {track.url === null ? <span className="snd-warn">{SOUND.gone}</span> : failed ? <span className="snd-warn">{SOUND.failed}</span> : null}
    </div>
  );
}

/** The layers playing beside the music (ambience); the GM can stop each. */
function LayerList({ campaignId, layers, isGm }: { campaignId: Id<"campaigns">; layers: NowPlaying["layers"]; isGm: boolean }) {
  const stop = useMutation(api.audio.stop);
  const [error, setError] = useState<string | null>(null);
  if (layers.length === 0) return null;
  return (
    <div>
      <span className="snd-dim">{SOUND.layers}</span>
      <ul className="snd-layers" data-testid="sound-layers">
        {layers.map((layer) => (
          <li key={layer.playlistId} className="snd-row">
            <span className="snd-track-name">
              {layer.name} <span className="snd-dim">{layer.playlist}</span>
              {layer.url === null ? <span className="snd-warn"> ({SOUND.gone})</span> : null}
            </span>
            {isGm ? (
              <BrandButton
                size="sm"
                variant="neutral"
                aria-label={`Stop ${layer.playlist}`}
                onClick={() => {
                  setError(null);
                  stop({ campaignId, playlistId: layer.playlistId }).catch((e: unknown) => setError(errorMessage(e)));
                }}
              >
                ⏹
              </BrandButton>
            ) : null}
          </li>
        ))}
      </ul>
      {error === null ? null : (
        <p className="snd-warn" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** The sounds placed on the live combat map that this person's token hears (AV4). */
function PlacedList({ spots }: { spots: readonly HeardSpot[] }) {
  if (spots.length === 0) return null;
  return (
    <div>
      <span className="snd-dim">{SOUND.placed}</span>
      <ul className="snd-layers" data-testid="sound-placed">
        {spots.map((spot) => (
          <li key={spot.spotId} className="snd-row">
            <span className="snd-track-name">{spot.name}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** This device's own volume and mute. */
function VolumeRow() {
  const listening = useListening();
  return (
    <div className="snd-row">
      <label className="snd-grow">
        <span className="snd-dim">{SOUND.myVolume}</span>
        <input
          type="range"
          className="snd-range"
          min={0}
          max={100}
          step={1}
          value={Math.round(listening.volume * 100)}
          onChange={(e) => setListening({ volume: Number(e.target.value) / 100 })}
        />
      </label>
      <BrandButton size="sm" variant="neutral" aria-pressed={listening.muted} onClick={() => setListening({ muted: !listening.muted })}>
        {listening.muted ? SOUND.unmute : SOUND.mute}
      </BrandButton>
    </div>
  );
}

/** GM: pause or resume, skip and stop the table's music; with layers playing, also stop everything. */
function Transport({ campaignId, track, layered }: { campaignId: Id<"campaigns">; track: NowPlaying["track"]; layered: boolean }) {
  const pause = useMutation(api.audio.pause);
  const resume = useMutation(api.audio.resume);
  const stop = useMutation(api.audio.stop);
  const next = useMutation(api.audio.next);
  const [error, setError] = useState<string | null>(null);
  if (track === null && !layered) return null;
  const run = (call: Promise<unknown>) => {
    setError(null);
    call.catch((e: unknown) => setError(errorMessage(e)));
  };
  return (
    <div className="snd-row" role="group" aria-label="Table music">
      {track === null ? null : track.pausedAt === undefined ? (
        <BrandButton size="sm" variant="neutral" onClick={() => run(pause({ campaignId }))}>
          ⏸ {SOUND.pause}
        </BrandButton>
      ) : (
        <BrandButton size="sm" variant="confirm" onClick={() => run(resume({ campaignId }))}>
          ▶ {SOUND.resume}
        </BrandButton>
      )}
      {track === null ? null : (
        <BrandButton size="sm" variant="neutral" onClick={() => run(next({ campaignId, fromTrackId: track.trackId, fromStartedAt: track.startedAt }))}>
          ⏭ {SOUND.skip}
        </BrandButton>
      )}
      {track === null ? null : (
        <BrandButton size="sm" variant="danger" onClick={() => run(stop({ campaignId, playlistId: track.playlistId }))}>
          ⏹ {layered ? SOUND.stopMusic : SOUND.stop}
        </BrandButton>
      )}
      {layered ? (
        <BrandButton size="sm" variant="danger" onClick={() => run(stop({ campaignId }))}>
          ⏹ {SOUND.stopAll}
        </BrandButton>
      ) : null}
      {error === null ? null : (
        <p className="snd-warn" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
