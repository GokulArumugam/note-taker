import { AnimatePresence, motion } from "framer-motion";
import { Trash2 } from "lucide-react";
import { useCairn } from "../lib/store";

export function ConfirmDialog() {
  const target = useCairn((s) => s.confirmDelete);
  const requestDelete = useCairn((s) => s.requestDelete);
  const deleteEntry = useCairn((s) => s.deleteEntry);
  const isDirHint = target?.endsWith("/") ? "folder" : "note";

  return (
    <AnimatePresence>
      {target && (
        <motion.div
          className="modal-scrim"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) requestDelete(null);
          }}
        >
          <motion.div
            className="modal"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 4 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="modal-title">Move this {isDirHint} to the trash?</div>
            <div className="modal-text">
              <span style={{ color: "var(--text)" }}>{target.split("/").pop()?.replace(/\.md$/, "")}</span>
              <br />
              Note Taker keeps a copy in the vault's hidden trash folder, so nothing is
              lost immediately.
            </div>
            <div className="modal-actions">
              <button className="btn" onClick={() => requestDelete(null)}>
                Cancel
              </button>
              <button className="btn danger" onClick={() => void deleteEntry(target)}>
                <Trash2 size={12} /> Move to trash
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
