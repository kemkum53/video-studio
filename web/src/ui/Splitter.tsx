import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";

interface Props {
  axis: "x" | "y";
  style: CSSProperties;
  // Called with the pointer movement since the drag started, in pixels.
  onDrag: (delta: number) => void;
  onDragStart: () => void;
  onReset: () => void;
  label: string;
}

// Thin hit area over a panel border. Drag to resize, double-click to reset.
export function Splitter({ axis, style, onDrag, onDragStart, onReset, label }: Props) {
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Window listeners below keep the drag going without capture.
    }
    const origin = axis === "x" ? e.clientX : e.clientY;
    onDragStart();
    document.body.classList.add(axis === "x" ? "resizing-x" : "resizing-y");
    const move = (ev: PointerEvent) => onDrag((axis === "x" ? ev.clientX : ev.clientY) - origin);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.body.classList.remove("resizing-x", "resizing-y");
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  return (
    <div
      className={`splitter splitter-${axis}`}
      style={style}
      role="separator"
      aria-orientation={axis === "x" ? "vertical" : "horizontal"}
      aria-label={label}
      onPointerDown={onPointerDown}
      onDoubleClick={onReset}
    />
  );
}
