"use client";

import { useRef, useState, type MouseEvent } from "react";

import { BrandButton } from "@/components/brand/buttons";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { EditorTarget } from "./editor";

/**
 * The editor, `src/lib/adversaries/custom.ts` and the SRD table it reads (`src/lib/srd/adversaries.ts`, about 320 KB):
 * loaded on the click that opens the editor (RD4c). Plain `import()`s, not `next/dynamic`: React.lazy keeps a rejected
 * import for good, so a retry could never succeed; a new `import()` asks for the chunk again.
 */
async function loadParts() {
  const [{ CustomEditor }, { blank, fromSrd, validateCustom }, { ADVERSARIES }] = await Promise.all([
    import("./editor"),
    import("@/lib/adversaries/custom"),
    import("@/lib/srd/adversaries"),
  ]);
  return { CustomEditor, blank, fromSrd, validateCustom, ADVERSARIES };
}
export type EditorParts = Awaited<ReturnType<typeof loadParts>>;

/** What to open, made from the loaded parts; null opens nothing. */
type MakeTarget = (parts: EditorParts) => EditorTarget | null;

type LoadState = { status: "idle" } | { status: "retrying" } | { status: "failed"; make: MakeTarget };

/** The error can land below the fold, or outside a stat block's own scroll box. */
function bringIntoView(el: HTMLElement | null) {
  el?.scrollIntoView({ block: "nearest" });
}

/**
 * Opens the lazy custom adversary editor. `open(event, make)` is for a button's click; `notice` shows a failed load
 * with a retry (as the catalogue does for its stat blocks); `editor` is the dialog itself, once it has loaded.
 */
export function useEditorOpener({ campaignId, onSaved }: { campaignId: Id<"campaigns">; onSaved?: (customId: Id<"customAdversaries">) => void }) {
  const [Editor, setEditor] = useState<{ Component: EditorParts["CustomEditor"] } | null>(null);
  const [target, setTarget] = useState<EditorTarget | null>(null);
  const [load, setLoad] = useState<LoadState>({ status: "idle" });
  const opener = useRef<HTMLElement | null>(null);

  async function start(make: MakeTarget) {
    let parts: EditorParts;
    try {
      parts = await loadParts();
    } catch {
      setLoad({ status: "failed", make });
      return;
    }
    setLoad({ status: "idle" });
    setEditor({ Component: parts.CustomEditor });
    setTarget(make(parts));
  }

  function open(event: MouseEvent<HTMLElement>, make: MakeTarget) {
    opener.current = event.currentTarget;
    setLoad({ status: "idle" });
    void start(make);
  }

  function retry(make: MakeTarget) {
    // "Try again" goes away: focus returns to the button that opens the editor, where closing the dialog also lands.
    opener.current?.focus();
    setLoad({ status: "retrying" });
    void start(make);
  }

  const notice =
    load.status === "failed" ? (
      <div role="alert" className="adx-error" ref={bringIntoView}>
        <p className="m-0">The adversary editor failed to load.</p>
        <BrandButton variant="neutral" size="sm" className="mt-2" onClick={() => retry(load.make)}>
          Try again
        </BrandButton>
      </div>
    ) : load.status === "retrying" ? (
      <p role="status" className="adx-error">
        Loading the adversary editor…
      </p>
    ) : null;

  const editor = Editor ? <Editor.Component campaignId={campaignId} target={target} onClose={() => setTarget(null)} onSaved={onSaved} /> : null;

  return { open, notice, editor };
}
