import { useEffect, useState } from "react";
import { Editor } from "./editor/Editor";
import { useLang } from "./i18n";
import { Projects } from "./pages/Projects";

type Route = { name: "projects" } | { name: "editor"; id: string };

function parseHash(): Route {
  const m = /^#\/p\/([^/?]+)/.exec(window.location.hash);
  return m ? { name: "editor", id: decodeURIComponent(m[1]) } : { name: "projects" };
}

export function navigate(hash: string): void {
  window.location.hash = hash;
}

export function App() {
  // Subscribing here re-renders the whole tree when the language changes.
  useLang();
  const [route, setRoute] = useState<Route>(parseHash);
  useEffect(() => {
    const onHash = () => setRoute(parseHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return route.name === "editor" ? <Editor key={route.id} projectId={route.id} /> : <Projects />;
}
