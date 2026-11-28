import { t, type MessageKey } from "../i18n";
import { Modal } from "./Modal";

type Row = [string[], MessageKey];

const GROUPS: [MessageKey, Row[]][] = [
  [
    "shortcuts.playback",
    [
      [["Space"], "key.playPause"],
      [["K"], "key.pause"],
      [["J"], "key.back"],
      [["L"], "key.faster"],
      [["←", "→"], "key.frame"],
      [["↑", "↓"], "key.scene"],
      [["Home", "End"], "key.ends"],
      [["Shift", "M"], "key.mute"],
    ],
  ],
  [
    "shortcuts.marks",
    [
      [["I", "O"], "key.inOut"],
      [["M"], "key.marker"],
      [["C"], "key.cut"],
      [["X"], "key.trim"],
      [["N"], "key.note"],
      [["Del"], "key.delete"],
      [["Esc"], "key.esc"],
    ],
  ],
  [
    "shortcuts.view",
    [
      [["+", "−"], "key.zoom"],
      [["Z"], "key.fit"],
      [["?"], "key.help"],
    ],
  ],
];

const MOUSE: [MessageKey, MessageKey][] = [
  ["key.drag", "key.dragMark"],
  ["key.drag", "key.dragClip"],
  ["key.rightClick", "key.menu"],
];

export function ShortcutsModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal title={t("shortcuts.title")} dirty={false} onClose={onClose}>
      <div className="shortcuts">
        {GROUPS.map(([title, rows]) => (
          <section key={title}>
            <h3>{t(title)}</h3>
            {rows.map(([keys, label]) => (
              <div key={label} className="shortcut-row">
                <span className="keys">
                  {keys.map((k) => (
                    <kbd key={k}>{k === "Space" ? t("common.space") : k}</kbd>
                  ))}
                </span>
                <span>{t(label)}</span>
              </div>
            ))}
          </section>
        ))}
        <section>
          <h3>{t("shortcuts.mouse")}</h3>
          {MOUSE.map(([k, label]) => (
            <div key={label} className="shortcut-row">
              <span className="keys">
                <kbd>{t(k)}</kbd>
              </span>
              <span>{t(label)}</span>
            </div>
          ))}
        </section>
      </div>
    </Modal>
  );
}
