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
import { SOUND } from "./labels";
import { setListening, useListening } from "./listening";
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
  const listening = useListening();
  const { element, blocked, enable, failed, markFailed } = useTableAudio(now, listening);
  const next = useMutation(api.audio.next);
  const [open, setOpen] = useState(false);
  const panelId = useId();
  // On the Combat Map the pill is a round icon (the track's name is one click away, in the panel).
  const compact = usePathname() === `/campaigns/${campaignId}/combat-map`;

  const track = now?.track ?? null;
  // A player with nothing to hear has nothing to set: no pill until music plays (or a one-shot was held back).
  const shown = isGm || track !== null || blocked;

  return (
    <>
      {/* Always mounted so the sound survives the panel closing. The GM's device moves the table on when a track ends. */}
      <audio
        ref={element}
        data-testid="table-audio"
        preload="auto"
        onError={markFailed}
        onEnded={() => {
          if (isGm && track !== null && !track.repeat) void next({ campaignId, fromTrackId: track.trackId }).catch(() => undefined);
        }}
      />
      {shown ? (
        <div className="snd-dock" data-open={open} data-compact={compact && !open && !blocked}>
          {open ? (
            <section id={panelId} className="snd-panel" aria-label={SOUND.dock}>
              <NowLine track={track} failed={failed} />
              {blocked ? (
                <p className="snd-note" role="status">
                  {SOUND.blocked}{" "}
                  <BrandButton size="sm" variant="confirm" onClick={enable}>
                    {SOUND.enable}
                  </BrandButton>
                </p>
              ) : null}
              <VolumeRow />
              {isGm ? <Transport campaignId={campaignId} track={track} /> : null}
              {isGm ? (
                <SlotBoundary fallback={<p className="snd-note">Couldn’t load the playlists.</p>}>
                  <GmLibrary campaignId={campaignId} playingId={track?.trackId ?? null} />
                </SlotBoundary>
              ) : null}
            </section>
          ) : null}
          <button
            type="button"
            className="snd-pill"
            data-testid="sound-pill"
            data-alert={blocked}
            aria-expanded={open}
            aria-controls={open ? panelId : undefined}
            aria-label={compact && !blocked ? `${SOUND.dock}${track === null ? "" : `: ${track.name}`}` : undefined}
            onClick={() => {
              // The first click on the page also lets the browser start the sound it held back.
              if (blocked) enable();
              setOpen(!open);
            }}
          >
            <span aria-hidden="true">{blocked || listening.muted ? "🔇" : "♪"}</span>
            <span className="snd-pill-text">{blocked ? SOUND.enable : track === null ? SOUND.dock : track.name}</span>
          </button>
        </div>
      ) : null}
    </>
  );
}

function NowLine({ track, failed }: { track: NowPlaying["track"]; failed: boolean }) {
  if (track === null) return <p className="snd-now">{SOUND.nothing}</p>;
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

/** GM: pause or resume, skip and stop the table's music. */
function Transport({ campaignId, track }: { campaignId: Id<"campaigns">; track: NowPlaying["track"] }) {
  const pause = useMutation(api.audio.pause);
  const resume = useMutation(api.audio.resume);
  const stop = useMutation(api.audio.stop);
  const next = useMutation(api.audio.next);
  const [error, setError] = useState<string | null>(null);
  if (track === null) return null;
  const run = (call: Promise<unknown>) => {
    setError(null);
    call.catch((e: unknown) => setError(errorMessage(e)));
  };
  return (
    <div className="snd-row" role="group" aria-label="Table music">
      {track.pausedAt === undefined ? (
        <BrandButton size="sm" variant="neutral" onClick={() => run(pause({ campaignId }))}>
          ⏸ {SOUND.pause}
        </BrandButton>
      ) : (
        <BrandButton size="sm" variant="confirm" onClick={() => run(resume({ campaignId }))}>
          ▶ {SOUND.resume}
        </BrandButton>
      )}
      <BrandButton size="sm" variant="neutral" onClick={() => run(next({ campaignId, fromTrackId: track.trackId }))}>
        ⏭ {SOUND.skip}
      </BrandButton>
      <BrandButton size="sm" variant="danger" onClick={() => run(stop({ campaignId }))}>
        ⏹ {SOUND.stop}
      </BrandButton>
      {error === null ? null : (
        <p className="snd-warn" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
