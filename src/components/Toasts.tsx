import { useNoteStore } from "../lib/store";

export function Toasts() {
  const toasts = useNoteStore((s) => s.toasts);
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.tone ?? ""}`}>
          <span className="dot" />
          {t.message}
        </div>
      ))}
    </div>
  );
}
