// How close a name read off paper is to one in the rules data (D5 T7). Pure; no imports.

/** Lower case, accents and punctuation removed: "Elf / Half-Orc" → "elfhalforc". */
export function normalise(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min((row[j] ?? 0) + 1, (next[j - 1] ?? 0) + 1, (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length] ?? 0;
}

/** How close two names are, 0 to 1 (1 = the same once normalised). */
export function similarity(a: string, b: string): number {
  const x = normalise(a);
  const y = normalise(b);
  if (x === "" || y === "") return 0;
  if (x === y) return 1;
  const score = 1 - editDistance(x, y) / Math.max(x.length, y.length);
  // A name written without its last word ("Gambeson" for "Gambeson Armor") still counts.
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  return short.length >= 4 && long.startsWith(short) ? Math.max(score, 0.9) : score;
}

/** Names this close or closer count as a match (one typo in a short word, a few in a long one). */
export const MATCH_THRESHOLD = 0.75;
