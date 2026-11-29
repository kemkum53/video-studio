// A large preview next to a card while the pointer rests on it: the video when there is one,
// else the poster. Drawn on top of everything, never in the way of the pointer.
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const DELAY_MS = 250;
const GAP = 12;
const MARGIN = 8;
// Longer side of the preview, in pixels; smaller windows get less.
const SIZE = 480;

export interface PeekContent {
  title: string;
  meta?: string;
  poster: string | null;
  video: string | null;
  width: number | null;
  height: number | null;
}

// Handlers for the card, and the element to render (null while hidden).
export function useHoverPeek(content: PeekContent) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const timer = useRef<number | null>(null);
  const clear = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clear, []);
  const onMouseEnter = useCallback((e: React.MouseEvent<HTMLElement>) => {
    const el = e.currentTarget;
    clear();
    timer.current = window.setTimeout(() => setRect(el.getBoundingClientRect()), DELAY_MS);
  }, []);
  const onMouseLeave = useCallback(() => {
    clear();
    setRect(null);
  }, []);
  const peek = rect && (content.poster || content.video) ? <Peek rect={rect} content={content} /> : null;
  return { handlers: { onMouseEnter, onMouseLeave }, peek, shown: rect !== null };
}

function Peek({ rect, content }: { rect: DOMRect; content: PeekContent }) {
  const aspect = content.width && content.height ? content.width / content.height : 16 / 9;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  // The side of the card with more room.
  const room = Math.max(rect.left, vw - rect.right) - GAP - MARGIN;
  const longest = Math.min(SIZE, vh - 2 * MARGIN - 40);
  let w = aspect >= 1 ? longest : longest * aspect;
  let h = aspect >= 1 ? longest / aspect : longest;
  if (w > room) {
    w = Math.max(160, room);
    h = w / aspect;
  }
  const right = vw - rect.right >= rect.left;
  const left = right ? rect.right + GAP : rect.left - GAP - w;
  const top = Math.min(Math.max(MARGIN, rect.top + rect.height / 2 - (h + 40) / 2), vh - h - 40 - MARGIN);
  return createPortal(
    <div className="peek" style={{ left, top, width: w }} aria-hidden="true">
      <div className="peek-media" style={{ height: h }}>
        {content.poster && <img src={content.poster} alt="" />}
        {content.video && <video src={content.video} poster={content.poster ?? undefined} autoPlay muted loop playsInline />}
      </div>
      <div className="peek-caption">
        <span className="peek-title">{content.title}</span>
        {content.meta && <span className="peek-meta">{content.meta}</span>}
      </div>
    </div>,
    document.body,
  );
}
