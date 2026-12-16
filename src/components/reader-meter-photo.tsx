import { useEffect, useRef, useState, type ChangeEvent, type PointerEvent } from "react";
import { Camera, Check, ImageIcon, Maximize2, Minus, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

const unreadable = "Das Bild konnte nicht verarbeitet werden. Bitte ein anderes Foto wählen.";
const tooLarge =
  "Das Foto ist auch nach dem Verkleinern größer als 512 KiB. Bitte ein anderes Foto wählen.";

// Draw the frame synchronously before closing the camera. All compression
// attempts must use the same frame, even when the stream has already stopped.
async function jpeg(source: HTMLImageElement | HTMLVideoElement): Promise<File> {
  const width = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const height = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  if (!width || !height) throw new Error(unreadable);
  let frame: CanvasImageSource = source;
  for (const edge of [1600, 1200]) {
    const ratio = Math.min(1, edge / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    const context = canvas.getContext("2d");
    if (!context) throw new Error(unreadable);
    context.drawImage(frame, 0, 0, canvas.width, canvas.height);
    frame = canvas;
    for (const quality of edge === 1600 ? [0.9, 0.75] : [0.7, 0.55]) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", quality),
      );
      if (!blob?.size || blob.type !== "image/jpeg") throw new Error(unreadable);
      if (blob.size <= 512 * 1024) return new File([blob], "zaehler.jpg", { type: blob.type });
    }
  }
  throw new Error(tooLarge);
}

async function fromFile(file: File) {
  if (!file.type.startsWith("image/") || file.type === "image/svg+xml") throw new Error(unreadable);
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return await jpeg(image);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function useFileUrl(file: File | null) {
  const [preview, setPreview] = useState<{ file: File; url: string }>();
  useEffect(() => {
    if (!file) {
      setPreview(undefined);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return preview?.file === file ? preview.url : "";
}

type Point = { x: number; y: number };
const initial = { scale: 1, x: 0, y: 0 };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function ZoomView({ url }: { url: string }) {
  const viewport = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const [view, setView] = useState(initial);

  // The same gesture handles a two-finger pinch and a single finger or mouse drag.
  function move(event: PointerEvent<HTMLDivElement>) {
    const points = pointers.current;
    const before = points.get(event.pointerId);
    if (!before) return;
    const after = { x: event.clientX, y: event.clientY };
    points.set(event.pointerId, after);
    const anchor = [...points.values()].find((point) => point !== after);
    if (anchor) {
      const bounds = event.currentTarget.getBoundingClientRect();
      const factor = distance(anchor, after) / (distance(anchor, before) || 1);
      transform(
        factor,
        0,
        0,
        anchor.x - bounds.left - bounds.width / 2,
        anchor.y - bounds.top - bounds.height / 2,
      );
    } else {
      transform(1, after.x - before.x, after.y - before.y);
    }
  }

  function transform(factor: number, dx = 0, dy = 0, originX = 0, originY = 0) {
    const box = viewport.current;
    const photo = image.current;
    if (!box || !photo) return;
    setView((old) => {
      const scale = Math.min(5, Math.max(1, old.scale * factor));
      if (scale === 1) return initial;
      const clamp = (n: number, range: number) =>
        range > 0 ? Math.min(range, Math.max(-range, n)) : 0;
      const ratio = scale / old.scale;
      return {
        scale,
        x: clamp(
          (old.x - originX) * ratio + originX + dx,
          (photo.clientWidth * scale - box.clientWidth) / 2,
        ),
        y: clamp(
          (old.y - originY) * ratio + originY + dy,
          (photo.clientHeight * scale - box.clientHeight) / 2,
        ),
      };
    });
  }

  return (
    <>
      <div
        ref={viewport}
        className="flex min-h-0 flex-1 touch-none select-none items-center justify-center overflow-hidden rounded-lg bg-foreground"
        onDoubleClick={() => setView(view.scale > 1 ? initial : { ...initial, scale: 2 })}
        onPointerDown={(event) => {
          if (pointers.current.size >= 2) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        }}
        onPointerMove={move}
        onPointerUp={(event) => pointers.current.delete(event.pointerId)}
        onPointerCancel={(event) => pointers.current.delete(event.pointerId)}
        onLostPointerCapture={(event) => pointers.current.delete(event.pointerId)}
      >
        <img
          ref={image}
          alt="Vergrößertes Zählerfoto"
          src={url}
          draggable={false}
          className="max-h-full max-w-full object-contain"
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
        />
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Foto verkleinern"
          disabled={view.scale <= 1}
          onClick={() => transform(1 / 1.5)}
        >
          <Minus />
        </Button>
        <Button type="button" variant="outline" onClick={() => setView(initial)}>
          Zurücksetzen
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Foto vergrößern"
          disabled={view.scale >= 5}
          onClick={() => transform(1.5)}
        >
          <Plus />
        </Button>
        <DialogClose asChild>
          <Button type="button" variant="gold">
            Schließen
          </Button>
        </DialogClose>
      </div>
    </>
  );
}

export function MeterPhotoPreview({ url }: { url: string }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          className="relative block w-full cursor-zoom-in overflow-hidden rounded-xl border bg-muted"
          aria-label="Zählerfoto vergrößern"
        >
          <img src={url} alt="Foto des Zählers" className="max-h-56 w-full object-contain" />
          <span className="absolute right-2 bottom-2 flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground!">
            <Maximize2 size={16} />
            Foto vergrößern
          </span>
        </button>
      </DialogTrigger>
      <DialogContent className="flex h-[90dvh] w-[96vw] max-w-5xl flex-col gap-3 rounded-xl p-3">
        <DialogTitle className="font-heading pr-8">Zählerfoto</DialogTitle>
        <DialogDescription className="[@media(max-height:500px)]:sr-only">
          Mit zwei Fingern vergrößern oder mit einem Finger verschieben.
        </DialogDescription>
        <ZoomView key={url} url={url} />
      </DialogContent>
    </Dialog>
  );
}

function LiveCamera({
  take,
  fallback,
}: {
  take: (video: HTMLVideoElement) => void;
  fallback: React.ReactNode;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const element = video.current;
    if (!element || failed) return;
    let active = true;
    let stream: MediaStream | undefined;
    async function start(element: HTMLVideoElement) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
        });
        if (!active) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        element.srcObject = stream;
        await element.play();
      } catch {
        if (active) setFailed(true);
      }
    }
    void start(element);
    return () => {
      active = false;
      element.srcObject = null;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [failed]);

  if (failed)
    return (
      <>
        <p role="alert">
          Die Kamera konnte nicht geöffnet werden. Bitte Kamerazugriff erlauben oder ein Bild
          wählen.
        </p>
        {fallback}
      </>
    );
  return (
    <>
      <video
        ref={video}
        autoPlay
        muted
        playsInline
        className="min-h-0 w-full flex-1 rounded-lg bg-foreground object-contain"
        onCanPlay={() => setReady(true)}
        onError={() => setFailed(true)}
        onEnded={() => setFailed(true)}
      />
      <Button
        type="button"
        variant="gold"
        className="min-h-11"
        disabled={!ready}
        onClick={() => video.current && take(video.current)}
      >
        <Camera />
        {ready ? "Foto aufnehmen" : "Kamera wird geöffnet …"}
      </Button>
    </>
  );
}

type Stage = "camera" | { pending: true } | { error: string } | { file: File; retry: () => void };

export function ReaderMeterPhoto({
  value,
  onChange,
  disabled,
}: {
  value: File | null;
  onChange: (file: File | null) => void;
  disabled: boolean;
}) {
  const native = useRef<HTMLInputElement>(null);
  const upload = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const open = !!stage && !disabled;
  const candidate = stage && stage !== "camera" && "file" in stage ? stage : null;
  const preview = useFileUrl(value);
  const pendingPreview = useFileUrl(candidate?.file ?? null);

  useEffect(() => {
    if (disabled) setStage(null);
    const form = upload.current?.form;
    if (!open || !form) return;
    // The modal traps focus. Also suppress implicit or programmatic submissions
    // of the surrounding form until the user accepts or discards the frame.
    function block(event: Event) {
      event.preventDefault();
      event.stopPropagation();
    }
    form.addEventListener("submit", block, true);
    return () => form.removeEventListener("submit", block, true);
  }, [open, disabled]);

  async function prepare(result: Promise<File>, retry: () => void) {
    const pending = { pending: true } as const;
    setStage(pending);
    try {
      const file = await result;
      setStage((current) => (current === pending ? { file, retry } : current));
    } catch (reason) {
      const error = reason instanceof Error && reason.message === tooLarge ? tooLarge : unreadable;
      setStage((current) => (current === pending ? { error } : current));
    }
  }

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (file && !disabled) void prepare(fromFile(file), () => input.click());
  }
  const start = () =>
    typeof navigator.mediaDevices?.getUserMedia === "function"
      ? setStage("camera")
      : native.current?.click();
  const alternatives = (
    <>
      <Button type="button" variant="outline" onClick={() => native.current?.click()}>
        <Camera />
        Gerätekamera öffnen
      </Button>
      <Button type="button" variant="outline" onClick={() => upload.current?.click()}>
        <ImageIcon />
        Bild hochladen
      </Button>
    </>
  );

  return (
    <div className="grid min-w-0 gap-3">
      <input
        hidden
        ref={native}
        type="file"
        capture="environment"
        accept="image/*"
        aria-label="Gerätekamera"
        disabled={disabled}
        onChange={choose}
      />
      <input
        hidden
        ref={upload}
        type="file"
        accept="image/*"
        aria-label="Bild auswählen"
        disabled={disabled}
        onChange={choose}
      />
      {preview && <MeterPhotoPreview url={preview} />}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="gold"
          className="min-h-11 flex-1"
          disabled={disabled}
          onClick={start}
        >
          <Camera />
          {value ? "Foto wiederholen" : "Foto aufnehmen"}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="min-h-11 flex-1"
          disabled={disabled}
          onClick={() => upload.current?.click()}
        >
          <ImageIcon />
          Bild hochladen
        </Button>
        {value && (
          <Button
            type="button"
            className="min-h-11"
            variant="outline"
            disabled={disabled}
            onClick={() => onChange(null)}
          >
            <Trash2 />
            Foto entfernen
          </Button>
        )}
      </div>
      <Dialog open={open} onOpenChange={(next) => !next && setStage(null)}>
        <DialogContent className="flex h-[min(85dvh,620px)] w-[94vw] max-w-[380px] flex-col gap-3 overflow-y-auto rounded-xl p-3 [@media(max-height:500px)]:gap-1">
          <DialogTitle className="font-heading pr-8">
            {candidate ? "Foto prüfen" : "Zählerfoto"}
          </DialogTitle>
          <DialogDescription className="[@media(max-height:500px)]:sr-only">
            {candidate
              ? "Sind Nummer und Zählerstand gut lesbar?"
              : "Zählernummer und Zählerstand vollständig ins Bild nehmen."}
          </DialogDescription>
          {stage === "camera" ? (
            <LiveCamera
              take={(video) => void prepare(jpeg(video), start)}
              fallback={alternatives}
            />
          ) : candidate ? (
            <>
              <img
                className="min-h-0 w-full flex-1 rounded-lg bg-foreground object-contain"
                src={pendingPreview || undefined}
                alt="Aufgenommenes Zählerfoto"
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 flex-1 px-2"
                  onClick={candidate.retry}
                >
                  <RotateCcw />
                  Wiederholen
                </Button>
                <Button
                  type="button"
                  variant="gold"
                  className="min-h-11 flex-1 px-2"
                  disabled={!pendingPreview}
                  onClick={() => {
                    setStage(null);
                    onChange(candidate.file);
                  }}
                >
                  <Check />
                  Foto verwenden
                </Button>
              </div>
            </>
          ) : stage && "error" in stage ? (
            <>
              <p role="alert">{stage.error}</p>
              {alternatives}
            </>
          ) : (
            <p role="status">Foto wird vorbereitet …</p>
          )}
          <DialogClose asChild>
            <Button type="button" variant="outline" className="mt-auto min-h-10">
              Abbrechen
            </Button>
          </DialogClose>
        </DialogContent>
      </Dialog>
    </div>
  );
}
