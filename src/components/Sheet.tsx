"use client";
import { useEffect, useRef, type ReactNode } from "react";

/** Bottom sheet on phones, centred dialog on larger screens. Closes on Escape or backdrop tap. */
export function Sheet({
  open,
  onClose,
  title,
  children,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  wide?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  // Keep the latest onClose without re-running the focus effect on every render,
  // which would pull focus out of inputs after each keystroke.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeRef.current();
      }
    };
    window.addEventListener("keydown", onKey, true);
    requestAnimationFrame(() => {
      const first = panel.current?.querySelector<HTMLElement>("input,button,select,textarea,[tabindex]");
      (first ?? panel.current)?.focus();
    });
    return () => {
      window.removeEventListener("keydown", onKey, true);
      prev?.focus?.();
    };
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center no-print" role="presentation">
      <div className="absolute inset-0 bg-black/30 backdrop-blur-[2px]" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={`relative w-full ${wide ? "sm:max-w-4xl" : "sm:max-w-md"} max-h-[88dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-[var(--bg)] border border-[var(--line)] shadow-2xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))]`}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--line)] sm:hidden" />
        {title && (
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-medium">{title}</h2>
            <button className="btn-icon" onClick={onClose} aria-label="Close">
              <Icon name="x" />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

const PATHS: Record<string, string> = {
  x: "M6 6l12 12M18 6L6 18",
  plus: "M12 5v14M5 12h14",
  search: "M11 19a8 8 0 100-16 8 8 0 000 16zM21 21l-4.3-4.3",
  menu: "M4 7h16M4 12h16M4 17h16",
  dots: "M5 12h.01M12 12h.01M19 12h.01",
  sidebar: "M4 5h16v14H4zM9 5v14",
  back: "M15 18l-6-6 6-6",
  pin: "M12 17v5M9 3h6l-1 7 4 3H6l4-3-1-7z",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  lock: "M7 11V8a5 5 0 0110 0v3M5 11h14v10H5z",
  unlock: "M7 11V8a5 5 0 019.6-2M5 11h14v10H5z",
  history: "M3 12a9 9 0 109-9 9 9 0 00-6.4 2.6L3 8M3 3v5h5M12 7v5l3 3",
  download: "M12 4v11M7 10l5 5 5-5M5 20h14",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  focus: "M12 9a3 3 0 100 6 3 3 0 000-6zM3 7V3h4M17 3h4v4M21 17v4h-4M7 21H3v-4",
  type: "M4 7V5h16v2M12 5v14M9 19h6",
  settings: "M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z",
  image: "M4 5h16v14H4zM4 15l5-5 5 5 3-3 3 3M15 9h.01",
  instagram: "M4 4h16v16H4zM12 16a4 4 0 100-8 4 4 0 000 8zM17 7h.01",
  restore: "M3 12a9 9 0 109-9M3 4v5h5",
  chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  tag: "M3 12V3h9l9 9-9 9-9-9zM7.5 7.5h.01",
};

export function Icon({ name, size = 18, className }: { name: keyof typeof PATHS | string; size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d={PATHS[name] ?? ""} />
    </svg>
  );
}
