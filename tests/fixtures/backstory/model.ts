import { vi } from "vitest";

import { CHECKER_OPENING, TALKER_OPENING, type BackstoryRequest } from "../../../src/lib/backstory/prompt";
import { sseResponse } from "../lorekeeper/sse";

/** A stubbed Messages API for the backstory assistant (BS1): tells the two calls apart and keeps every request body. */

type SseEvent = { type: string; [field: string]: unknown };

const sse = (events: SseEvent[]) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");

export const REPLY_USAGE = { input: 1000, output: 50 };

/** A plain text reply as the API streams it. */
export function textReply(text: string, stopReason = "end_turn"): string {
  const deltas = text.match(/[\s\S]{1,9}/g) ?? [];
  return sse([
    { type: "message_start", message: { id: "msg_t", type: "message", role: "assistant", model: "claude-sonnet-5-5", content: [], usage: { input_tokens: REPLY_USAGE.input, output_tokens: 1 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    ...deltas.map((d) => ({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: d } })),
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: REPLY_USAGE.output } },
    { type: "message_stop" },
  ]);
}

/** Streams a `textReply` up to the end of its words, then waits until the request is aborted, which cuts the connection. */
export function hangingResponse(text: string, signal: AbortSignal | null | undefined): Response {
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(new TextEncoder().encode(text.slice(0, text.indexOf("event: content_block_stop"))));
      await new Promise<void>((resolve) => (signal?.aborted ? resolve() : signal?.addEventListener("abort", () => resolve())));
      controller.error(new DOMException("aborted", "AbortError"));
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

export type Call = { kind: "talker" | "checker"; raw: string; body: BackstoryRequest };

type Answer = (init: RequestInit | undefined) => Response;

export function stubModel() {
  const calls: Call[] = [];
  const answers: Record<Call["kind"], Answer> = {
    talker: () => sseResponse(textReply("Who raised them?")),
    checker: () => sseResponse(textReply('{"steer":"none","flag":null}')),
  };
  const fetchStub: typeof fetch = async (_url, init) => {
    const raw = String(init?.body);
    const body = JSON.parse(raw) as BackstoryRequest;
    const system = body.system[0]!.text;
    const kind = system.startsWith(TALKER_OPENING) ? "talker" : system.startsWith(CHECKER_OPENING) ? "checker" : null;
    if (kind === null) throw new Error("an unexpected model call");
    calls.push({ kind, raw, body });
    return answers[kind](init);
  };
  return {
    fetch: fetchStub,
    calls,
    of: (kind: Call["kind"]) => calls.filter((c) => c.kind === kind),
    says: (kind: Call["kind"], text: string) => void (answers[kind] = () => sseResponse(textReply(text))),
    answer: (kind: Call["kind"], answer: Answer) => void (answers[kind] = answer),
  };
}

/** What the tests fake of the clock: `setImmediate` stays real, so streams and scheduled functions can move. */
export const FAKED = { toFake: ["setTimeout", "clearTimeout", "Date"] as ("setTimeout" | "clearTimeout" | "Date")[] };

/**
 * Steps the fake clock 100 ms at a time until `done` says so. Not `finishAllScheduledFunctions(vi.runAllTimers)`: that
 * jumps to the watchdog, three minutes on, before the run has read a byte.
 */
export async function stepUntil(done: () => Promise<boolean>, { atLeast = 3, steps = 600 } = {}): Promise<void> {
  for (let i = 0; i < steps; i++) {
    if (i >= atLeast && (await done())) return;
    await vi.advanceTimersByTimeAsync(100);
    for (let j = 0; j < 5; j++) await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error("stepUntil gave up");
}
