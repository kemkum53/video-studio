import { useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "../i18n";

interface Props {
  title: string;
  dirty: boolean;
  onClose: () => void;
  children: ReactNode;
}

// Open modals, innermost last: Esc belongs to the one on top.
const stack: object[] = [];

// Outside clicks never close it. Close button and Esc ask first when there are
// unsaved changes; the question is asked inside the modal, not with a browser box.
export function Modal({ title, dirty, onClose, children }: Props) {
  const [asking, setAsking] = useState(false);

  const requestClose = () => (dirty ? setAsking(true) : onClose());
  const self = useRef({});
  useEffect(() => {
    const me = self.current;
    stack.push(me);
    return () => {
      stack.splice(stack.indexOf(me), 1);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || stack[stack.length - 1] !== self.current) return;
      e.preventDefault();
      e.stopPropagation();
      if (asking) setAsking(false);
      else requestClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  return (
    <div className="modal-backdrop">
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" aria-label={t("common.close")} onClick={requestClose}>
            ✕
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {asking && (
          <div className="modal-confirm">
            <span>{t("common.discardChanges")}</span>
            <div className="row-gap">
              <button className="btn" onClick={() => setAsking(false)}>
                {t("common.goBack")}
              </button>
              <button className="btn danger" onClick={onClose}>
                {t("common.close")}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
