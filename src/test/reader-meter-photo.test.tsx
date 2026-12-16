import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MeterPhotoPreview, ReaderMeterPhoto } from "@/components/reader-meter-photo";

const small = new Blob(["jpeg"], { type: "image/jpeg" });
const large = new Blob([new Uint8Array(512 * 1024 + 1)], { type: "image/jpeg" });
const source = new File(["photo"], "handy.png", { type: "image/png" });
const camera = vi.fn();
const stop = vi.fn();
const revoke = vi.fn();
const jpeg = vi.fn<() => Blob>();
const onChange = vi.fn();
const submit = vi.fn();
const stream = { getTracks: () => [{ stop }] };
let sizes: [number, number, number | undefined][] = [];

beforeEach(() => {
  vi.clearAllMocks();
  sizes = [];
  jpeg.mockReset().mockReturnValue(small);
  camera.mockReset().mockResolvedValue(stream);
  vi.stubGlobal(
    "navigator",
    Object.create(window.navigator, { mediaDevices: { value: { getUserMedia: camera } } }),
  );
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override createObjectURL() {
        return "blob:test";
      }
      static override revokeObjectURL = revoke;
    },
  );
  vi.spyOn(HTMLVideoElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(1920);
  vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(1080);
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 2000;
      naturalHeight = 4000;
      decode() {
        return Promise.resolve();
      }
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
    this: HTMLCanvasElement,
    done,
    mime,
    quality,
  ) {
    sizes.push([this.width, this.height, quality]);
    done(jpeg());
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mount(value: File | null = null) {
  return render(
    <form onSubmit={submit}>
      <ReaderMeterPhoto disabled={false} value={value} onChange={onChange} />
    </form>,
  );
}

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const upload = (file: File) =>
  fireEvent.change(screen.getByLabelText("Bild auswählen"), { target: { files: [file] } });

it("uses the rear camera if available, stops on capture, blocks form submits and allows a retake before committing", async () => {
  const { container } = mount();
  click("Foto aufnehmen");
  await waitFor(() => expect(HTMLVideoElement.prototype.play).toHaveBeenCalledOnce());
  expect(camera).toHaveBeenCalledWith({
    audio: false,
    video: expect.objectContaining({ facingMode: { ideal: "environment" } }),
  });
  fireEvent.submit(container.querySelector("form")!);
  expect(submit).not.toHaveBeenCalled();
  fireEvent.canPlay(document.querySelector("video")!);
  click("Foto aufnehmen");
  await screen.findByText("Foto verwenden");
  expect(stop).toHaveBeenCalledOnce();
  expect(sizes).toEqual([[1600, 900, 0.9]]);
  expect(onChange).not.toHaveBeenCalled();
  click("Wiederholen");
  expect(revoke).toHaveBeenCalledOnce();
  await waitFor(() => expect(camera).toHaveBeenCalledTimes(2));
  fireEvent.canPlay(document.querySelector("video")!);
  click("Foto aufnehmen");
  await waitFor(() => expect(screen.getByText("Foto verwenden")).toBeEnabled());
  click("Foto verwenden");
  expect(onChange).toHaveBeenCalledOnce();
  expect(onChange.mock.calls[0]?.[0]).toMatchObject({ name: "zaehler.jpg", type: "image/jpeg" });
  fireEvent.submit(container.querySelector("form")!);
  expect(submit).toHaveBeenCalledOnce();
});

it("releases the stream even if camera permission arrives after cancellation", async () => {
  let allow!: (stream: unknown) => void;
  camera.mockReturnValue(
    new Promise((resolve) => {
      allow = resolve;
    }),
  );
  mount();
  click("Foto aufnehmen");
  click("Abbrechen");
  await act(async () => allow(stream));
  expect(stop).toHaveBeenCalledOnce();
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("offers the device's own camera or file picker if camera access fails", async () => {
  camera.mockRejectedValue(new Error("denied"));
  mount();
  click("Foto aufnehmen");
  await screen.findByRole("alert");
  const input = screen.getByLabelText("Gerätekamera");
  expect(input).toHaveAttribute("capture", "environment");
  const native = vi.spyOn(input, "click").mockImplementation(() => {});
  click("Gerätekamera öffnen");
  expect(native).toHaveBeenCalledOnce();
  expect(within(screen.getByRole("dialog")).getByText("Bild hochladen")).toBeInTheDocument();
});

it("recompresses a tall image at 1200px if quality reduction alone is insufficient", async () => {
  jpeg.mockReturnValueOnce(large).mockReturnValueOnce(large);
  mount();
  upload(source);
  await waitFor(() => expect(screen.getByText("Foto verwenden")).toBeEnabled());
  click("Foto verwenden");
  expect(sizes).toEqual([
    [800, 1600, 0.9],
    [800, 1600, 0.75],
    [600, 1200, 0.7],
  ]);
  expect(onChange).toHaveBeenCalledWith(
    expect.objectContaining({ type: "image/jpeg", size: small.size }),
  );
  expect(revoke).toHaveBeenCalledTimes(2);
});

it("keeps the existing image on an oversized replacement and allows removal", async () => {
  jpeg.mockReturnValue(large);
  const { unmount } = mount(source);
  upload(source);
  expect(await screen.findByRole("alert")).toHaveTextContent("512 KiB");
  click("Abbrechen");
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.getByAltText("Foto des Zählers")).toBeVisible();
  click("Foto entfernen");
  expect(onChange).toHaveBeenCalledWith(null);
  unmount();
  expect(revoke).toHaveBeenCalledTimes(2);
});

it("enlarges and resets a history photo, and closes without changing the original", () => {
  render(<MeterPhotoPreview url="blob:existing" />);
  click("Zählerfoto vergrößern");
  const photo = screen.getByAltText("Vergrößertes Zählerfoto");
  click("Foto vergrößern");
  expect(photo.style.transform).toContain("scale(1.5)");
  click("Zurücksetzen");
  expect(photo.style.transform).toContain("scale(1)");
  click("Schließen");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(revoke).not.toHaveBeenCalled();
});

it("pinches with two fingers and continues panning with one until the photo edge", () => {
  render(<MeterPhotoPreview url="blob:history" />);
  click("Zählerfoto vergrößern");
  const photo = screen.getByAltText("Vergrößertes Zählerfoto");
  const viewport = photo.parentElement!;
  Object.defineProperty(viewport, "setPointerCapture", { value: vi.fn() });
  Object.defineProperty(viewport, "clientWidth", { value: 140 });
  Object.defineProperty(photo, "clientWidth", { value: 140 });
  function finger(type: string, id: number, x: number) {
    const event = new MouseEvent(type, { bubbles: true, clientX: x });
    Object.defineProperty(event, "pointerId", { value: id });
    fireEvent(viewport, event);
  }
  finger("pointerdown", 1, 0);
  finger("pointerdown", 2, 50);
  finger("pointermove", 2, 100);
  expect(photo.style.transform).toContain("scale(2)");
  finger("pointerup", 2, 100);
  finger("pointermove", 1, 200);
  expect(photo.style.transform).toBe("translate(70px, 0px) scale(2)");
});

it("uses capture=environment on devices without the web camera API", () => {
  vi.stubGlobal(
    "navigator",
    Object.create(window.navigator, { mediaDevices: { value: undefined } }),
  );
  mount();
  const native = vi
    .spyOn(screen.getByLabelText("Gerätekamera"), "click")
    .mockImplementation(() => {});
  click("Foto aufnehmen");
  expect(native).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("does not revive a discarded preview when decoding finishes late", async () => {
  let finish!: () => void;
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 100;
      naturalHeight = 120;
      decode() {
        return new Promise<void>((resolve) => {
          finish = resolve;
        });
      }
    },
  );
  mount();
  upload(source);
  click("Abbrechen");
  await act(async () => finish());
  expect(revoke).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
});
