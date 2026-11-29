import { useEffect, useState } from "react";
import { api } from "../api";
import { t } from "../i18n";

// Commands for using the studio from Claude Code or Claude Desktop over MCP.
export function ConnectClaude() {
  const [bridge, setBridge] = useState<string | null>(null);
  useEffect(() => {
    api
      .connectInfo()
      .then((c) => setBridge(c.bridge))
      .catch(() => undefined);
  }, []);
  const url = `${window.location.origin}/mcp`;
  const rows = [
    { id: "code", label: "Claude Code", text: `claude mcp add --transport http video-studio ${url}` },
    ...(bridge
      ? [
          {
            id: "desktop",
            label: "Claude Desktop",
            text: JSON.stringify({ mcpServers: { "video-studio": { command: "node", args: [bridge, url] } } }, null, 2),
          },
        ]
      : []),
  ];
  return (
    <>
      <div className="settings-head">
        <h3>{t("settings.connect")}</h3>
      </div>
      {rows.map((r) => (
        <CopyRow key={r.id} label={r.label} text={r.text} />
      ))}
    </>
  );
}

function CopyRow({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="connect-row">
      <div className="connect-label">
        <span className="small">{label}</span>
        <button className="btn ghost sm" onClick={() => void copy()}>
          {copied ? t("settings.copied") : t("settings.copy")}
        </button>
      </div>
      <pre className="connect-code" aria-label={label}>
        {text}
      </pre>
    </div>
  );
}
