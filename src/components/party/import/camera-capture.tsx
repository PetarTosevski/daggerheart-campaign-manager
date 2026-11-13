"use client";

import { Camera, X } from "lucide-react";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { BrandButton, brandButton } from "@/components/brand/buttons";
import { cn } from "@/lib/utils";
import { TOUCH_QUERY } from "@/lib/zoom-media.mjs";

// "Take photo" beside "Choose photos" (PI2, user 2026-11-13: "allow the picture importer to work straight from the
// camera"). Touch devices get a file input with capture="environment", which opens the camera app; mouse devices a
// dialog with a live preview (getUserMedia, rear camera preferred), Capture and Done. Each shot joins the photo list
// like a chosen photo.

/** Frames are taken at this many pixels on the long side at most (the flow shrinks to the same size before upload). */
const MAX_SIDE = 2000;

function subscribePointer(onChange: () => void) {
  if (typeof window.matchMedia !== "function") return () => undefined;
  const query = TOUCH_QUERY;
  const list = window.matchMedia(query);
  list.addEventListener("change", onChange);
  return () => list.removeEventListener("change", onChange);
}

/** True on a device whose main pointer is a finger (phones, tablets): the camera app is the better camera there. */
function useTouchDevice(): boolean {
  return useSyncExternalStore(
    subscribePointer,
    () => {
      const query = TOUCH_QUERY;
      return typeof window.matchMedia === "function" && window.matchMedia(query).matches;
    },
    () => false,
  );
}

type Props = {
  /** How many more photos the list takes (MAX_PHOTOS minus the ones in it). */
  remaining: number;
  disabled: boolean;
  onPhotos: (files: File[]) => void;
};

/** The "Take photo" control: the camera app on touch devices, a live preview dialog elsewhere. */
export function TakePhoto({ remaining, disabled, onPhotos }: Props) {
  const touch = useTouchDevice();
  const [open, setOpen] = useState(false);
  const off = disabled || remaining <= 0;
  const look = brandButton({
    variant: "neutral",
    className: cn("cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2", off && "pointer-events-none opacity-50"),
  });

  if (touch) {
    return (
      // As "Choose photos": the native input is hidden (still focusable, still labelled) behind a glass button.
      <label className={look} aria-disabled={off || undefined}>
        <input
          type="file"
          accept="image/*"
          capture="environment"
          aria-label="Take photo"
          className="sr-only"
          disabled={off}
          onChange={(e) => {
            onPhotos(Array.from(e.target.files ?? []));
            // The same shot can't be "chosen" twice, but a second shot from the camera app must fire again.
            e.target.value = "";
          }}
        />
        <Camera aria-hidden="true" className="size-[18px]" />
        Take photo
      </label>
    );
  }

  return (
    <>
      <BrandButton variant="neutral" disabled={off} onClick={() => setOpen(true)}>
        <Camera aria-hidden="true" className="size-[18px]" />
        Take photo
      </BrandButton>
      {open ? (
        <CameraDialog onClose={() => setOpen(false)}>
          {/* Mounted only while open: the stream starts with the preview and stops when it closes. */}
          <LivePreview remaining={remaining} onPhoto={(file) => onPhotos([file])} onDone={() => setOpen(false)} />
        </CameraDialog>
      ) : null}
    </>
  );
}

/**
 * The camera's modal dialog, styled as the brand Modal, on the native <dialog>: the browser traps focus and Escape
 * closes it. Its own element rather than the brand Modal because it opens inside the import Modal and React bubbles a
 * dialog's `close` event up the component tree: the event stops here, so closing the camera leaves the import open.
 */
function CameraDialog({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={(e) => {
        e.stopPropagation();
        onClose();
      }}
      onCancel={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === ref.current) onClose();
      }}
      className="m-auto w-[calc(100%-32px)] max-w-[720px] rounded-2xl border border-line-2 bg-[#15131d] p-7 text-parchment shadow-[0_24px_70px_rgba(0,0,0,0.6)]"
    >
      <div className="flex flex-col gap-[22px]">
        <div className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="m-0 font-display text-[30px] font-bold tracking-[0.06em]">
            Take photo
          </h2>
          <BrandButton variant="cancel" icon round onClick={onClose} aria-label="Close the camera" className="flex-none">
            <X aria-hidden="true" />
          </BrandButton>
        </div>
        {children}
      </div>
    </dialog>
  );
}

type CameraState = { kind: "starting" } | { kind: "live" } | { kind: "failed"; message: string };

/** Why the camera didn't open, in the words the GM reads. */
function cameraMessage(error: unknown): string {
  const name = error instanceof DOMException || error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "The browser wasn't allowed to use the camera. Allow it in the browser's site settings, or use Choose photos.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No camera was found. Use Choose photos instead.";
  if (name === "NotReadableError") return "The camera is busy in another app. Close it there, or use Choose photos.";
  return "The camera couldn't be opened. Use Choose photos instead.";
}

/** The live camera preview with Capture and Done; the stream stops when it unmounts (Done, Escape, ✕). */
function LivePreview({ remaining, onPhoto, onDone }: { remaining: number; onPhoto: (file: File) => void; onDone: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<CameraState>(() =>
    typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function"
      ? { kind: "starting" }
      : { kind: "failed", message: "This browser can't open the camera here. Use Choose photos instead." },
  );
  const [taken, setTaken] = useState(0);
  const [busy, setBusy] = useState(false);
  const failed = state.kind === "failed";

  useEffect(() => {
    if (failed) return;
    const element = video.current;
    let stream: MediaStream | null = null;
    let stopped = false;
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then((s) => {
        if (stopped) {
          for (const track of s.getTracks()) track.stop();
          return;
        }
        stream = s;
        if (element) {
          element.srcObject = s;
          void element.play().catch(() => undefined);
        }
        setState({ kind: "live" });
      })
      .catch((error: unknown) => {
        if (!stopped) setState({ kind: "failed", message: cameraMessage(error) });
      });
    return () => {
      stopped = true;
      for (const track of stream?.getTracks() ?? []) track.stop();
      if (element) element.srcObject = null;
    };
    // `failed` is decided once at mount; the stream lives as long as the preview.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function capture() {
    const v = video.current;
    if (!v || state.kind !== "live" || remaining <= 0 || busy) return;
    setBusy(true);
    try {
      const width = v.videoWidth || 1280;
      const height = v.videoHeight || 720;
      const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("This browser can't take a frame from the camera.");
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't encode the photo."))), "image/jpeg", 0.9),
      );
      const n = taken + 1;
      onPhoto(new File([blob], `Camera photo ${new Date().toLocaleTimeString()} (${n}).jpg`, { type: "image/jpeg", lastModified: Date.now() }));
      setTaken(n);
    } catch (error) {
      setState({ kind: "failed", message: error instanceof Error ? error.message : "Couldn't take the photo." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {failed ? (
        <p role="alert" className="m-0 rounded-lg border border-danger bg-danger-bg px-3 py-2 text-[15px] text-danger">
          {state.message}
        </p>
      ) : (
        <>
          <p className="m-0 text-[15px] text-[#c9d2cf]">Hold the sheet or card flat and fill the frame, then Capture. Each photo joins the list.</p>
          {/* Muted, no captions to offer: a live camera preview has no audio or text track. */}
          <video ref={video} aria-label="Camera preview" autoPlay playsInline muted className="aspect-video w-full rounded-xl bg-black object-contain" />
        </>
      )}
      <p role="status" aria-live="polite" className="m-0 text-[14px] text-[#9aa5a1]">
        {state.kind === "starting"
          ? "Opening the camera…"
          : remaining <= 0
            ? "The photo list is full."
            : taken === 0
              ? `Room for ${remaining === 1 ? "1 more photo" : `${remaining} more photos`}.`
              : `${taken === 1 ? "1 photo" : `${taken} photos`} taken; room for ${remaining === 1 ? "1 more" : `${remaining} more`}.`}
      </p>
      <div className="flex gap-3">
        {failed ? null : (
          <BrandButton variant="confirm" size="lg" disabled={state.kind !== "live" || remaining <= 0 || busy} onClick={() => void capture()}>
            <Camera aria-hidden="true" className="size-[18px]" />
            Capture
          </BrandButton>
        )}
        <BrandButton variant="cancel" size="lg" onClick={onDone}>
          Done
        </BrandButton>
      </div>
    </div>
  );
}
