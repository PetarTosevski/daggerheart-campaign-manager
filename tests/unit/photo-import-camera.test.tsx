import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";

// PI2 (user 2026-11-13): "allow the picture importer to work straight from the camera". Touch devices get the camera
// app (capture="environment"); mouse devices a live preview whose frames join the photo list.

vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useMutation: () => async () => null,
  useAction: () => async () => null,
}));

const { TakePhoto } = await import("@/components/party/import/camera-capture");
const { ImportFlow } = await import("@/components/party/import/flow");

function pointer(coarse: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: coarse && query === "(pointer: coarse)", media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
}

function mediaDevices(getUserMedia: () => Promise<MediaStream>) {
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn(getUserMedia) } });
  return navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>;
}

const stop = vi.fn();
const stream = () => ({ getTracks: () => [{ stop }] }) as unknown as MediaStream;

beforeEach(() => {
  // jsdom has no showModal/close, no media playback and no canvas: model what the component needs.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: () => undefined } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => done(new Blob(["frame"], { type: "image/jpeg" })));
  stop.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "mediaDevices");
});

describe("Take photo", () => {
  it("is a file input with capture=environment on a touch device", () => {
    pointer(true);
    const onPhotos = vi.fn();
    render(<TakePhoto remaining={4} disabled={false} onPhotos={onPhotos} />);
    const input = screen.getByLabelText("Take photo");
    expect(input).toHaveAttribute("type", "file");
    expect(input).toHaveAttribute("capture", "environment");
    const shot = new File(["x"], "IMG_0001.jpg", { type: "image/jpeg" });
    fireEvent.change(input, { target: { files: [shot] } });
    expect(onPhotos).toHaveBeenCalledWith([shot]);
  });

  it("opens a live preview on a mouse device; a captured frame joins the photo list, and closing stops the camera", async () => {
    pointer(false);
    const getUserMedia = mediaDevices(async () => stream());
    render(<ImportFlow campaignId={"c1" as Id<"campaigns">} hopeAndFear={false} onClose={() => undefined} />);

    fireEvent.click(screen.getByRole("button", { name: "Take photo" }));
    const dialog = screen.getByRole("dialog", { name: "Take photo" });
    expect(within(dialog).getByLabelText("Camera preview")).toBeInTheDocument();
    expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ video: expect.objectContaining({ facingMode: { ideal: "environment" } }) }));

    const capture = within(dialog).getByRole("button", { name: "Capture" });
    await waitFor(() => expect(capture).toBeEnabled());
    fireEvent.click(capture);
    await waitFor(() => expect(within(dialog).getByRole("status")).toHaveTextContent("1 photo taken; room for 3 more."));

    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(stop).toHaveBeenCalled();
    const list = screen.getByRole("list", { name: "Photos to read" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).getByText(/^Camera photo .*\(1\)\.jpg$/)).toBeInTheDocument();
    expect(screen.getByText("1 photo chosen")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Read photos" })).toBeEnabled();
  });

  it("explains a denied permission and keeps Choose photos", async () => {
    pointer(false);
    mediaDevices(async () => {
      throw new DOMException("denied", "NotAllowedError");
    });
    render(<ImportFlow campaignId={"c1" as Id<"campaigns">} hopeAndFear={false} onClose={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Take photo" }));
    const dialog = screen.getByRole("dialog", { name: "Take photo" });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("The browser wasn't allowed to use the camera. Allow it in the browser's site settings, or use Choose photos.");
    expect(within(dialog).queryByRole("button", { name: "Capture" })).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.getByLabelText("Sheet photos")).toBeEnabled();
  });

  it("is disabled once the photo list is full", () => {
    pointer(false);
    render(<TakePhoto remaining={0} disabled={false} onPhotos={() => undefined} />);
    expect(screen.getByRole("button", { name: "Take photo" })).toBeDisabled();
  });
});
