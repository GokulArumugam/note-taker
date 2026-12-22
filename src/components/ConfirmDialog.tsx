import { Trash2 } from "lucide-react";
import { useNoteStore } from "../lib/store";
import { isNote, titleOf } from "../lib/format";

export function ConfirmDialog() {
  const target = useNoteStore((s) => s.confirmDelete);
  const requestDelete = useNoteStore((s) => s.requestDelete);
  const deleteEntry = useNoteStore((s) => s.deleteEntry);
  const isDirHint = target && !isNote(target) ? "folder" : "note";

  if (!target) return null;

  return (
    <div
      className="modal-scrim"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) requestDelete(null);
      }}
    >
      <div className="modal" role="dialog" aria-label="Confirm delete">
        <div className="modal-title">Move this {isDirHint} to the trash?</div>
        <div className="modal-text">
          <span style={{ color: "var(--text)", fontWeight: 500 }}>
            {titleOf(target)}
          </span>
          <br />
          Note Taker keeps a timestamped copy inside the vault&apos;s hidden trash folder,
          so nothing is lost permanently.
        </div>
        <div className="modal-actions">
          <button className="btn" onClick={() => requestDelete(null)}>
            Cancel
          </button>
          <button className="btn danger" onClick={() => void deleteEntry(target)}>
            <Trash2 size={12.5} /> Move to trash
          </button>
        </div>
      </div>
    </div>
  );
}
