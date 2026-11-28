// Small toolbar icons on a 14 px grid, drawn centred so they line up with text.
import type { ReactNode } from "react";

type Name = "rows-lower" | "rows-higher" | "zoom-out" | "zoom-in" | "volume" | "volume-low" | "volume-off";

const PATHS: Record<Name, ReactNode> = {
  "rows-lower": (
    <>
      <rect x="2" y="4" width="10" height="2.5" rx="0.6" />
      <rect x="2" y="7.5" width="10" height="2.5" rx="0.6" />
    </>
  ),
  "rows-higher": (
    <>
      <rect x="2" y="1.5" width="10" height="5" rx="0.8" />
      <rect x="2" y="7.5" width="10" height="5" rx="0.8" />
    </>
  ),
  "zoom-out": <rect x="2" y="6.25" width="10" height="1.5" rx="0.5" />,
  "zoom-in": (
    <>
      <rect x="2" y="6.25" width="10" height="1.5" rx="0.5" />
      <rect x="6.25" y="2" width="1.5" height="10" rx="0.5" />
    </>
  ),
  volume: (
    <>
      <path d="M1.5 5h2.5l3.5-3v10l-3.5-3H1.5z" />
      <path d="M9.2 4.6a3.4 3.4 0 0 1 0 4.8M10.9 2.9a5.8 5.8 0 0 1 0 8.2" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </>
  ),
  "volume-low": (
    <>
      <path d="M1.5 5h2.5l3.5-3v10l-3.5-3H1.5z" />
      <path d="M9.2 4.6a3.4 3.4 0 0 1 0 4.8" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </>
  ),
  "volume-off": (
    <>
      <path d="M1.5 5h2.5l3.5-3v10l-3.5-3H1.5z" />
      <path d="M9 5l3.5 4M12.5 5L9 9" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </>
  ),
};

export function Icon({ name }: { name: Name }) {
  return (
    <svg className="icon" width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}
