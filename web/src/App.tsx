import { useEffect, useState } from "react";
import { Editor, type Focus } from "./editor/Editor";
import { useLang } from "./i18n";
import { Projects } from "./pages/Projects";

type Route = { name: "projects" } | { name: "editor"; id: string; focus: Focus | null };

// #/p/<id>, optionally ?render=<id>&t=<seconds> to open a version at a moment.
function parseHash(): Route {
  const m = /^#\/p\/([^/?]+)(?:\?(.*))?$/.exec(window.location.hash);
  if (!m) return { name: "projects" };
  const q = new URLSearchParams(m[2] ?? "");
  const t = Number(q.get("t"));
  const focus: Focus | null =
    q.has("render") || q.has("t")
      ? { render: q.get("render") ?? undefined, t: q.has("t") && Number.isFinite(t) ? t : undefined, key: m[2]! }
      : null;
  return { name: "editor", id: decodeURIComponent(m[1]), focus };
}

export function navigate(hash: string): void {
  window.location.hash = hash;
}

interface ShowEvent {
  type: "show";
  projectId: string;
  render?: string;
  t?: number;
  n: number;
}

// Claude in another app can ask the studio to show a project (MCP tool "show").
function useShowRequests(): void {
  useEffect(() => {
    const source = new EventSource("/api/events");
    source.onmessage = (m) => {
      const e = JSON.parse(m.data as string) as ShowEvent;
      if (e.type !== "show") return;
      const q = new URLSearchParams();
      if (e.render) q.set("render", e.render);
      if (e.t !== undefined) q.set("t", String(e.t));
      q.set("n", String(e.n)); // the same request twice still moves the view
      navigate(`#/p/${encodeURIComponent(e.projectId)}?${q}`);
      window.focus();
    };
    return () => source.close();
  }, []);
}

export function App() {
  // Subscribing here re-renders the whole tree when the language changes.
  useLang();
  useShowRequests();
  const [route, setRoute] = useState<Route>(parseHash);
  useEffect(() => {
    const onHash = () => setRoute(parseHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return route.name === "editor" ? <Editor key={route.id} projectId={route.id} focus={route.focus} /> : <Projects />;
}
