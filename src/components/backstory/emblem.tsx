import { Feather } from "lucide-react";

/** The page's emblem: a quill in the Lorekeeper's gold ring (decorative; the heading names the page). */
export function Emblem() {
  return (
    <span className="lk-sigil">
      <Feather size={26} strokeWidth={1.6} color="#e3b45a" aria-hidden="true" />
    </span>
  );
}

/** The small emblem beside a reply. */
export function MiniEmblem() {
  return (
    <span className="lk-mini">
      <Feather size={17} strokeWidth={1.6} color="#e3b45a" aria-hidden="true" />
    </span>
  );
}
