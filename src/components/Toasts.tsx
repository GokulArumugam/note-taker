import { AnimatePresence, motion } from "framer-motion";
import { useCairn } from "../lib/store";

export function Toasts() {
  const toasts = useCairn((s) => s.toasts);
  return (
    <div className="toasts">
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            className={`toast ${t.tone ?? ""}`}
            initial={{ opacity: 0, y: 10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.98 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          >
            <span className="dot" />
            {t.message}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
