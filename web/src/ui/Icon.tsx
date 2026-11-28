// Small toolbar icons on a 14 px grid, drawn centred so they line up with text.
import type { ReactNode } from "react";

type Name = "rows-lower" | "rows-higher" | "zoom-out" | "zoom-in";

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
};

export function Icon({ name }: { name: Name }) {
  return (
    <svg className="icon" width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}
