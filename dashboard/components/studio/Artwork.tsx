"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Film } from "lucide-react";
import { goals, palettes } from "@/lib/studio";
import type { Draft } from "@/lib/studio";
import { Panel, ToolButton, quiet, saveFile } from "@/components/OwnerTools";

// Keep the artwork self contained. This uses only local fonts, geometric
// shapes and the draft. No camera, microphone, clipboard or network access.
function lettering(c: CanvasRenderingContext2D, s: string, width: number, max: number, start: number) {
  for (let px = start; px >= 12; px -= 2) {
    c.font = "bold " + px + "px system-ui, sans-serif";
    const lines: string[] = [];
    let line = "";
    for (const part of s.trim().split(/\s+/)) {
      const joined = (line + " " + part).trim();
      if (c.measureText(joined).width <= width) {
        line = joined;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      for (const char of part) {
        if (c.measureText(line + char).width > width) {
          lines.push(line);
          line = "";
        }
        line += char;
      }
    }
    if (line) lines.push(line);
    if (lines.length <= max) return { px, lines };
  }
  return { px: 12, lines: [s] };
}

function draw(c: CanvasRenderingContext2D, d: Draft, t: number, wide: boolean) {
  const w = c.canvas.width,
    h = c.canvas.height;
  const p = palettes[d.palette];
  c.fillStyle = p.ink;
  c.fillRect(0, 0, w, h);
  c.save();
  c.translate(w * (wide ? 0.82 : 0.8), h * (wide ? 0.39 : 0.23));
  c.rotate((t - 0.25) * 0.85);
  const r = wide ? 180 : 156;
  for (let i = 0; i < 10; i++) {
    c.rotate(Math.PI / 5);
    const size = r * (0.92 + 0.06 * Math.sin(t * 2 * Math.PI + i));
    c.fillStyle = i % 2 ? p.light : p.mist;
    c.beginPath();
    c.moveTo(0, -18);
    c.bezierCurveTo(-100, -size * 0.7, -10, -size * 1.22, 0, -size * 1.3);
    c.bezierCurveTo(32, -size * 1.09, 90, -size * 0.67, 0, -18);
    c.fill();
  }
  c.beginPath();
  c.fillStyle = p.accent;
  c.arc(0, 0, 45, 0, 2 * Math.PI);
  c.fill();
  c.restore();
  c.fillStyle = p.light;
  c.font = "bold 22px system-ui";
  c.fillText(goals[d.kind].label.toUpperCase() + "   /   PREVIEW", 60, 80);
  const brand = lettering(c, d.brand, w * 0.5, 2, 44);
  brand.lines.forEach((s, i) => c.fillText(s, 60, 145 + i * brand.px * 1.1, w * 0.5));
  c.fillStyle = p.mist;
  const title = lettering(c, d.headline, wide ? w * 0.51 : w - 120, wide ? 4 : 5, wide ? 76 : 92);
  const y = h - 168 - (title.lines.length - 1) * title.px * 1.05 - 12 * Math.sin(Math.PI * t);
  title.lines.forEach((s, i) => c.fillText(s, 60, y + i * title.px * 1.05, wide ? w * 0.51 : w - 120));
  c.fillStyle = p.light;
  c.fillRect(60, h - 111, (w - 120) * (0.35 + 0.65 * t), 4);
  c.font = "bold 29px system-ui";
  c.fillText(goals[d.kind].action + "   →", 60, h - 50, w - 120);
}

function typeAvailable() {
  const options = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/mp4", "video/webm"];
  return typeof MediaRecorder === "function" && options.find((type) => MediaRecorder.isTypeSupported(type));
}

export default function Artwork({ draft }: { draft: Draft }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [wide, change] = useState(false);
  const [note, say] = useState("");
  const [busy, setBusy] = useState(false);
  const cancel = useRef<null | (() => void)>(null);
  useEffect(() => {
    const c = canvas.current?.getContext("2d");
    if (c) draw(c, draft, 1, wide);
    return () => cancel.current?.();
  }, [draft, wide]);

  function end() {
    cancel.current?.();
  }
  function movie() {
    const node = canvas.current,
      ctx = node?.getContext("2d");
    const mime = typeAvailable();
    if (!ctx || !node?.captureStream || !mime) {
      say("Video export is unavailable here. Try Chrome or download an image.");
      return;
    }
    if (cancel.current) return;
    let stream: MediaStream | undefined,
      frame = 0,
      timer = 0,
      done = false;
    const parts: Blob[] = [];
    const stop = (message?: string) => {
      if (done) return;
      done = true;
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      document.removeEventListener("visibilitychange", hide);
      cancel.current = null;
      draw(ctx, draft, 1, wide);
      setBusy(false);
      say(message || "Recording stopped. No video was saved.");
    };
    const hide = () => {
      if (document.hidden) stop();
    };
    try {
      stream = node.captureStream(24);
      const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 3200000 });
      recorder.onerror = () => stop("This browser couldn’t record the video. Download a PNG instead.");
      recorder.ondataavailable = (e) => {
        if (!done && e.data.size) parts.push(e.data);
      };
      let complete = false;
      recorder.onstop = () => {
        if (done) return;
        if (!complete || !parts.length) {
          stop();
          return;
        }
        const extension = mime.includes("mp4") ? "mp4" : "webm";
        saveFile("studio-clip." + extension, new Blob(parts, { type: mime }));
        stop("Video ready. Check your downloads.");
      };
      document.addEventListener("visibilitychange", hide);
      cancel.current = () => stop();
      timer = window.setTimeout(() => stop(), 15000);
      recorder.start();
      const start = performance.now();
      const tick = (now: number) => {
        if (done) return;
        const t = Math.max(0, Math.min(1, (now - start) / 5000));
        draw(ctx, draft, t, wide);
        if (t < 1) frame = window.requestAnimationFrame(tick);
        else if (recorder.state === "recording") {
          complete = true;
          recorder.stop();
        }
      };
      setBusy(true);
      say("Making a five-second video. Keep this page in view.");
      frame = window.requestAnimationFrame(tick);
    } catch {
      stop("Recording could not start. You can still download the image.");
    }
  }
  return (
    <Panel title="Social artwork" label="Studio design">
      <p className={quiet}>
        Use the name, headline and colours from your page. The clip is silent. Files stay on this device.
      </p>
      <div className="flex flex-wrap gap-2">
        {["Square", "Wide"].map((s, i) => (
          <ToolButton
            key={s}
            disabled={busy}
            aria-pressed={wide === !!i}
            primary={wide === !!i}
            onClick={() => {
              change(!!i);
              say("");
            }}
          >
            {s}
          </ToolButton>
        ))}
      </div>
      <canvas
        ref={canvas}
        width={wide ? 1280 : 1080}
        height={wide ? 720 : 1080}
        className="w-full max-w-lg rounded-xl mx-auto"
        aria-label={"Preview for " + draft.brand + ". " + draft.headline}
        role="img"
      />
      <div className="flex flex-wrap gap-3">
        <ToolButton
          disabled={busy}
          onClick={() =>
            canvas.current?.toBlob((blob) => {
              if (blob) {
                saveFile("studio-post.png", blob);
                say("PNG ready. Check your downloads.");
              } else say("Image unavailable.");
            }, "image/png")
          }
        >
          <Download aria-hidden size={16} />
          Save PNG
        </ToolButton>
        <ToolButton primary onClick={busy ? end : movie}>
          <Film aria-hidden size={16} />
          {busy ? "Stop recording" : "Make video"}
        </ToolButton>
      </div>
      <p role="status" className={quiet}>
        {note}
      </p>
    </Panel>
  );
}
