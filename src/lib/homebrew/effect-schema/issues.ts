// What the effect validator reports (plan homebrew, tracer HB2): a path into the entry and a plain message. Pure: no imports.

/** One refusal: where (`uses[0].steps[2].dice.count`, "" for the whole entry) and why, in words for the GM. */
export interface EffectIssue {
  path: string;
  message: string;
}

export type Path = readonly (string | number)[];

/** `["uses", 0, "steps", 2, "kind"]` -> `uses[0].steps[2].kind`; `[0, "uses"]` -> `[0].uses`. */
export function formatPath(path: Path): string {
  let out = "";
  for (const part of path) out += typeof part === "number" ? `[${part}]` : out === "" ? part : `.${part}`;
  return out;
}
