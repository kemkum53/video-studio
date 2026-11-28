// Product mark: a frame with a playhead, drawn on a 20 px grid.
export const PRODUCT_NAME = "Video Studio";

export function Logo({ size = 20 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <rect x="1" y="3" width="18" height="14" rx="3.5" fill="#2f5fd6" />
      <path d="M8 7.2v5.6a.6.6 0 0 0 .9.5l4.6-2.8a.6.6 0 0 0 0-1L8.9 6.7a.6.6 0 0 0-.9.5z" fill="#fff" />
      <rect x="4" y="5.5" width="1.4" height="9" rx="0.7" fill="#ff4d5e" />
    </svg>
  );
}
