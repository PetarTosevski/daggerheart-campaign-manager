"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useRef, useState } from "react";

import { BrandButton, brandButton } from "@/components/brand/buttons";
import { UploadNotice } from "@/components/uploads/upload-notice";
import { errorMessage } from "@/lib/convex-errors";
import { AUDIO_TYPES, audioSize, MAX_AUDIO_FILE_BYTES, nameFromSource, PLAYLIST_MODES, type PlaylistMode } from "@/lib/domain/audio";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { SOUND } from "./labels";

type Library = FunctionReturnType<typeof api.audio.library>;
type Playlist = Library["playlists"][number];
type Track = Playlist["tracks"][number];

const ACCEPT = [...AUDIO_TYPES, ".mp3", ".ogg", ".oga", ".wav", ".flac", ".m4a", ".webm"].join(",");

/**
 * The GM's playlists inside the sound dock (plan audio-player AU2): make and delete playlists, add tracks by upload or
 * link, set each track's volume and repeat, reorder, and play. Every control sends one intent (rule 12). Loaded as its
 * own chunk the first time a GM opens the dock; the dock wraps it in an error boundary (rule 11).
 */
export function GmLibrary({ campaignId, playingIds }: { campaignId: Id<"campaigns">; playingIds: readonly string[] }) {
  const library = useQuery(api.audio.library, { campaignId });
  const create = useMutation(api.audio.createPlaylist);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (library === undefined) return <p className="snd-dim">Loading playlists…</p>;

  const add = () => {
    setError(null);
    create({ campaignId, name }).then(
      () => setName(""),
      (e: unknown) => setError(errorMessage(e)),
    );
  };

  return (
    <div className="snd-lib">
      <h3>{SOUND.library}</h3>
      <UploadNotice kind="audio" scope={campaignId} />
      <form
        className="snd-row"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input className="snd-input" aria-label={SOUND.newPlaylistName} placeholder={SOUND.newPlaylist} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        <BrandButton size="sm" variant="confirm" type="submit">
          {SOUND.add}
        </BrandButton>
      </form>
      {error === null ? null : (
        <p className="snd-warn" role="alert">
          {error}
        </p>
      )}
      {library.playlists.length === 0 ? <p className="snd-dim">{SOUND.empty}</p> : null}
      {library.playlists.map((playlist) => (
        <PlaylistBox key={playlist._id} campaignId={campaignId} playlist={playlist} playingIds={playingIds} />
      ))}
      <p className="snd-dim">
        {audioSize(library.bytesUsed)} of {audioSize(library.bytesMax)} of uploads used. {SOUND.limits}
      </p>
    </div>
  );
}

function PlaylistBox({ campaignId, playlist, playingIds }: { campaignId: Id<"campaigns">; playlist: Playlist; playingIds: readonly string[] }) {
  const update = useMutation(api.audio.updatePlaylist);
  const remove = useMutation(api.audio.removePlaylist);
  const playAll = useMutation(api.audio.playPlaylist);
  const [confirming, setConfirming] = useState(false);
  const [pendingLayered, setPendingLayered] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = (call: Promise<unknown>) => {
    setError(null);
    call.catch((e: unknown) => setError(errorMessage(e)));
  };
  const playlistId = playlist._id;

  return (
    <section className="snd-list" aria-label={playlist.name} data-testid="sound-playlist">
      <div className="snd-row">
        <strong className="snd-track-name">{playlist.name}</strong>
        <select
          className="snd-select"
          aria-label={`How ${playlist.name} plays`}
          value={playlist.mode}
          onChange={(e) => run(update({ campaignId, playlistId, change: { mode: e.target.value as PlaylistMode } }))}
        >
          {PLAYLIST_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {SOUND.modes[mode]}
            </option>
          ))}
        </select>
        {playlist.mode === "soundboard" ? null : (
          <BrandButton size="sm" variant="confirm" disabled={playlist.tracks.length === 0} onClick={() => run(playAll({ campaignId, playlistId }))}>
            ▶ Play
          </BrandButton>
        )}
      </div>
      {playlist.mode === "soundboard" ? null : (
        <label className="snd-check">
          {/* A layer (ambience: rain, a crowd) plays on its own channel beside the music; changing this stops it. */}
          <input
            type="checkbox"
            checked={pendingLayered ?? playlist.layered}
            onChange={(e) => {
              const layered = e.target.checked;
              // Shown at once (rule 12); the server's answer, or its refusal, takes over when it arrives.
              setPendingLayered(layered);
              setError(null);
              update({ campaignId, playlistId, change: { layered } }).then(
                () => setPendingLayered(null),
                (reason: unknown) => {
                  setPendingLayered(null);
                  setError(errorMessage(reason));
                },
              );
            }}
          />
          {SOUND.layered}
        </label>
      )}
      {playlist.tracks.length === 0 ? (
        <p className="snd-dim">{SOUND.noTracks}</p>
      ) : (
        <ul className="snd-tracks">
          {playlist.tracks.map((track, index) => (
            <TrackRow
              key={track._id}
              campaignId={campaignId}
              track={track}
              soundboard={playlist.mode === "soundboard"}
              playing={playingIds.includes(track._id)}
              first={index === 0}
              last={index === playlist.tracks.length - 1}
              onError={setError}
            />
          ))}
        </ul>
      )}
      <AddTracks campaignId={campaignId} playlistId={playlistId} />
      {error === null ? null : (
        <p className="snd-warn" role="alert">
          {error}
        </p>
      )}
      <div className="snd-row">
        {confirming ? (
          <>
            <BrandButton size="sm" variant="danger" onClick={() => run(remove({ campaignId, playlistId }))}>
              {SOUND.confirmDelete}
            </BrandButton>
            <BrandButton size="sm" variant="cancel" onClick={() => setConfirming(false)}>
              {SOUND.keep}
            </BrandButton>
          </>
        ) : (
          <BrandButton size="sm" variant="neutral" onClick={() => setConfirming(true)}>
            {SOUND.deleteList}
          </BrandButton>
        )}
      </div>
    </section>
  );
}

function TrackRow({
  campaignId,
  track,
  soundboard,
  playing,
  first,
  last,
  onError,
}: {
  campaignId: Id<"campaigns">;
  track: Track;
  soundboard: boolean;
  playing: boolean;
  first: boolean;
  last: boolean;
  onError: (message: string | null) => void;
}) {
  const play = useMutation(api.audio.play);
  const shot = useMutation(api.audio.shot);
  const update = useMutation(api.audio.updateTrack);
  const move = useMutation(api.audio.moveTrack);
  const remove = useMutation(api.audio.removeTrack);
  // The slider moves freely while dragged; the new volume is sent once, when it is let go.
  const [dragVolume, setDragVolume] = useState<number | null>(null);
  const trackId = track._id;
  const run = (call: Promise<unknown>) => {
    onError(null);
    call.catch((e: unknown) => onError(errorMessage(e)));
  };
  const commitVolume = () => {
    if (dragVolume === null) return;
    const volume = dragVolume / 100;
    update({ campaignId, trackId, change: { volume } }).then(
      () => setDragVolume(null),
      (e: unknown) => {
        setDragVolume(null);
        onError(errorMessage(e));
      },
    );
  };

  return (
    <li className="snd-track" data-playing={playing} data-testid="sound-track">
      <div className="snd-row">
        {soundboard ? (
          <BrandButton size="sm" variant="confirm" aria-label={`Play ${track.name} once`} onClick={() => run(shot({ campaignId, trackId }))}>
            🔔
          </BrandButton>
        ) : (
          <BrandButton size="sm" variant={playing ? "neutral" : "confirm"} aria-label={`Play ${track.name}`} onClick={() => run(play({ campaignId, trackId }))}>
            ▶
          </BrandButton>
        )}
        <span className="snd-track-name" title={track.name}>
          {track.name}
          {track.url === null ? <span className="snd-warn"> ({SOUND.gone})</span> : null}
        </span>
        <BrandButton size="sm" variant="tool" aria-label={`Remove ${track.name}`} onClick={() => run(remove({ campaignId, trackId }))}>
          ✕
        </BrandButton>
      </div>
      <div className="snd-row">
        <input
          type="range"
          className="snd-range"
          min={0}
          max={100}
          step={1}
          aria-label={`Volume of ${track.name}`}
          value={dragVolume ?? Math.round(track.volume * 100)}
          onChange={(e) => setDragVolume(Number(e.target.value))}
          onPointerUp={commitVolume}
          onKeyUp={commitVolume}
          onBlur={commitVolume}
        />
        <BrandButton size="sm" variant="neutral" aria-pressed={track.repeat} aria-label={`Repeat ${track.name}`} onClick={() => run(update({ campaignId, trackId, change: { repeat: !track.repeat } }))}>
          🔁
        </BrandButton>
        <BrandButton size="sm" variant="tool" disabled={first} aria-label={`Move ${track.name} up`} onClick={() => run(move({ campaignId, trackId, direction: "up" }))}>
          ↑
        </BrandButton>
        <BrandButton size="sm" variant="tool" disabled={last} aria-label={`Move ${track.name} down`} onClick={() => run(move({ campaignId, trackId, direction: "down" }))}>
          ↓
        </BrandButton>
      </div>
    </li>
  );
}

/** Add tracks to a playlist: a link, or files from this device (each checked here, then by the server). */
function AddTracks({ campaignId, playlistId }: { campaignId: Id<"campaigns">; playlistId: Id<"audioPlaylists"> }) {
  const addUrl = useMutation(api.audio.addUrlTrack);
  const uploadUrl = useMutation(api.audio.uploadUrl);
  const addFile = useMutation(api.audio.addFileTrack);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);

  const link = () => {
    setProblems([]);
    addUrl({ campaignId, playlistId, url }).then(
      () => setUrl(""),
      (e: unknown) => setProblems([errorMessage(e)]),
    );
  };

  async function upload(files: File[]) {
    setBusy(true);
    const found: string[] = [];
    for (const file of files) {
      try {
        if (file.size > MAX_AUDIO_FILE_BYTES) {
          found.push(`${file.name} ${SOUND.tooBig}`);
          continue;
        }
        if (!(AUDIO_TYPES as readonly string[]).includes(file.type)) {
          found.push(`${file.name} ${SOUND.wrongType}`);
          continue;
        }
        const target = await uploadUrl({ campaignId });
        const sent = await fetch(target, { method: "POST", headers: { "Content-Type": file.type }, body: file });
        if (!sent.ok) throw new Error("upload failed");
        const { storageId } = (await sent.json()) as { storageId: Id<"_storage"> };
        const added = await addFile({ campaignId, playlistId, storageId, name: nameFromSource(file.name) });
        if (!added.ok) found.push(`${file.name}: ${added.message}`);
      } catch (e) {
        found.push(`${file.name}: ${errorMessage(e)}`);
      }
    }
    setProblems(found);
    setBusy(false);
    if (input.current) input.current.value = "";
  }

  return (
    <>
      <form
        className="snd-row"
        onSubmit={(e) => {
          e.preventDefault();
          link();
        }}
      >
        <input className="snd-input" type="url" aria-label={SOUND.linkLabel} placeholder="https://…" maxLength={500} value={url} onChange={(e) => setUrl(e.target.value)} />
        <BrandButton size="sm" variant="neutral" type="submit" disabled={url.trim() === ""}>
          {SOUND.addLink}
        </BrandButton>
        <label className={brandButton({ size: "sm", variant: "neutral" })} aria-disabled={busy}>
          {busy ? SOUND.uploading : SOUND.upload}
          <input
            ref={input}
            className="snd-file"
            type="file"
            accept={ACCEPT}
            multiple
            disabled={busy}
            data-testid="sound-upload"
            onChange={(e) => void upload([...(e.target.files ?? [])])}
          />
        </label>
      </form>
      {problems.length === 0 ? null : (
        <ul className="snd-warn" role="alert">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
    </>
  );
}
