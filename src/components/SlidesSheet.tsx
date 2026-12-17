"use client";
import { useMemo, useRef, useState } from "react";
import { splitSlides } from "@/lib/text";
import { downloadBlob, safeFileName } from "@/lib/export";
import { Sheet } from "./Sheet";

const W = 1080;
const H = 1350;

const TEMPLATES = {
  light: { name: "Light", bg: "#ffffff", fg: "#1c1c1a", sub: "#8b8a85" },
  dark: { name: "Dark", bg: "#141413", fg: "#ecebe6", sub: "#8f8d86" },
  paper: { name: "Paper", bg: "#f3ead6", fg: "#3a2e21", sub: "#8c7a62" },
  ink: { name: "Ink", bg: "#1f3a34", fg: "#f2efe6", sub: "#a7c2ba" },
} as const;
type TemplateKey = keyof typeof TEMPLATES;

const FONTS = {
  serif: '"Literata Variable", Literata, Georgia, serif',
  sans: '"Inter Variable", Inter, system-ui, sans-serif',
  mono: '"IBM Plex Mono", ui-monospace, monospace',
};

function fontSizeFor(text: string) {
  const len = text.length;
  if (len < 60) return 76;
  if (len < 140) return 60;
  if (len < 240) return 50;
  if (len < 360) return 42;
  return 36;
}

function Slide({
  text,
  tpl,
  font,
  align,
  signature,
  index,
  total,
}: {
  text: string;
  tpl: TemplateKey;
  font: keyof typeof FONTS;
  align: "left" | "center";
  signature: string;
  index: number;
  total: number;
}) {
  const t = TEMPLATES[tpl];
  return (
    <div
      style={{
        width: W,
        height: H,
        background: t.bg,
        color: t.fg,
        fontFamily: FONTS[font],
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        padding: "120px 110px",
        boxSizing: "border-box",
        position: "relative",
        textAlign: align,
      }}
    >
      <div style={{ fontSize: fontSizeFor(text), lineHeight: 1.45, whiteSpace: "pre-wrap", overflowWrap: "break-word" }}>{text}</div>
      <div
        style={{
          position: "absolute",
          left: 110,
          right: 110,
          bottom: 70,
          display: "flex",
          justifyContent: signature ? "space-between" : "flex-end",
          fontSize: 26,
          color: t.sub,
          fontFamily: FONTS.sans,
        }}
      >
        {signature && <span>{signature}</span>}
        {total > 1 && (
          <span>
            {index + 1}/{total}
          </span>
        )}
      </div>
    </div>
  );
}

export function SlidesSheet({
  open,
  onClose,
  text,
  title,
  defaultSignature,
}: {
  open: boolean;
  onClose: () => void;
  text: string;
  title: string;
  defaultSignature: string;
}) {
  const [tpl, setTpl] = useState<TemplateKey>("light");
  const [font, setFont] = useState<keyof typeof FONTS>("serif");
  const [align, setAlign] = useState<"left" | "center">("left");
  const [signature, setSignature] = useState(defaultSignature);
  const [packing, setPacking] = useState<"fit" | "paragraph">("fit");
  const [busy, setBusy] = useState<string | null>(null);
  const exportHost = useRef<HTMLDivElement>(null);

  const slides = useMemo(() => splitSlides(text, packing === "paragraph" ? 0 : 360), [text, packing]);
  const scale = 0.22;

  async function renderPng(i: number): Promise<Blob> {
    const { toBlob } = await import("html-to-image");
    const node = exportHost.current?.children[i] as HTMLElement | undefined;
    if (!node) throw new Error("Slide not ready");
    await document.fonts.ready;
    const blob = await toBlob(node, { width: W, height: H, pixelRatio: 1, cacheBust: true });
    if (!blob) throw new Error("Could not render slide");
    return blob;
  }

  const base = safeFileName(title);

  async function downloadOne(i: number) {
    setBusy(`Rendering slide ${i + 1}…`);
    try {
      downloadBlob(await renderPng(i), `${base}-${String(i + 1).padStart(2, "0")}.png`);
    } finally {
      setBusy(null);
    }
  }

  async function downloadZip() {
    const { default: JSZip } = await import("jszip");
    const zip = new JSZip();
    try {
      for (let i = 0; i < slides.length; i++) {
        setBusy(`Rendering slide ${i + 1} of ${slides.length}…`);
        zip.file(`${base}-${String(i + 1).padStart(2, "0")}.png`, await renderPng(i));
      }
      setBusy("Zipping…");
      downloadBlob(await zip.generateAsync({ type: "blob" }), `${base}-slides.zip`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Make slides" wide>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
          <label className="space-y-1">
            <span className="label">Template</span>
            <select className="input !py-1.5" value={tpl} onChange={(e) => setTpl(e.target.value as TemplateKey)}>
              {Object.entries(TEMPLATES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="label">Font</span>
            <select className="input !py-1.5" value={font} onChange={(e) => setFont(e.target.value as keyof typeof FONTS)}>
              <option value="serif">Serif</option>
              <option value="sans">Sans</option>
              <option value="mono">Mono</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="label">Align</span>
            <select className="input !py-1.5" value={align} onChange={(e) => setAlign(e.target.value as "left" | "center")}>
              <option value="left">Left</option>
              <option value="center">Centre</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="label">Split</span>
            <select className="input !py-1.5" value={packing} onChange={(e) => setPacking(e.target.value as "fit" | "paragraph")}>
              <option value="fit">Fit paragraphs</option>
              <option value="paragraph">One per paragraph</option>
            </select>
          </label>
          <label className="space-y-1 col-span-2 sm:col-span-1">
            <span className="label">Signature</span>
            <input className="input !py-1.5" value={signature} onChange={(e) => setSignature(e.target.value)} placeholder="@yourhandle" />
          </label>
        </div>
        <p className="text-xs text-[var(--muted)]">
          Tip: a line with only <code>---</code> always starts a new slide.
        </p>

        {slides.length === 0 ? (
          <p className="py-8 text-center text-sm text-[var(--muted)]">Write something first.</p>
        ) : (
          <ul className="flex gap-3 overflow-x-auto pb-2" aria-label="Slide previews">
            {slides.map((s, i) => (
              <li key={i} className="shrink-0 space-y-1.5">
                <div className="overflow-hidden rounded-lg border border-[var(--line)]" style={{ width: W * scale, height: H * scale }}>
                  <div style={{ transform: `scale(${scale})`, transformOrigin: "top left" }}>
                    <Slide text={s} tpl={tpl} font={font} align={align} signature={signature} index={i} total={slides.length} />
                  </div>
                </div>
                <button className="btn !py-1 text-xs w-full justify-center" onClick={() => downloadOne(i)} disabled={!!busy}>
                  PNG {i + 1}
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="flex items-center justify-between gap-3">
          <span className="text-sm text-[var(--muted)]" aria-live="polite">
            {busy ?? `${slides.length} slide${slides.length === 1 ? "" : "s"} · 1080 × 1350`}
          </span>
          <button className="btn btn-primary" onClick={downloadZip} disabled={!!busy || slides.length === 0}>
            Download all (.zip)
          </button>
        </div>
      </div>

      {/* Full-size copies used for rendering, kept off screen. */}
      <div aria-hidden="true" style={{ position: "fixed", left: -100000, top: 0, pointerEvents: "none" }} ref={exportHost}>
        {slides.map((s, i) => (
          <Slide key={i} text={s} tpl={tpl} font={font} align={align} signature={signature} index={i} total={slides.length} />
        ))}
      </div>
    </Sheet>
  );
}
