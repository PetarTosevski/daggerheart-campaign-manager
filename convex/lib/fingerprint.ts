/**
 * A short, deterministic fingerprint of a JSON-like value (dcm-bxp.31 part 1): the value as JSON with object keys in
 * sorted order (`undefined` fields dropped, as JSON and Convex drop them), hashed with cyrb53 (53 bits, base 36). Not
 * cryptographic: it tells "same value" from "changed", in the Convex runtime without node crypto.
 */
export function fingerprint(value: unknown): string {
  return cyrb53(stableJson(value)).toString(36);
}

/** JSON with every object's keys sorted, so two equal values give the same text whatever their key order. */
export function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((item) => (item === undefined ? "null" : stableJson(item))).join(",")}]`;
  const record = value as Record<string, unknown>;
  const fields = Object.keys(record)
    .filter((k) => record[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableJson(record[k])}`);
  return `{${fields.join(",")}}`;
}

/** cyrb53 (public domain, bryc): a fast 53-bit string hash. */
function cyrb53(text: string): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}
