import { useRef, useState } from "react";
import { GripVertical } from "lucide-react";
import { useCairn } from "../lib/store";

export function SplitDivider() {
  const split = useCairn((s) => s.split);
  const setSplit = useCairn((s) => s.setSplit);
  const [dragging, setDragging] = useState(false);
  const draggingRef = useRef(false);
  const ref = useRef<HTMLDivElement>(null);

  return (
    <div
      ref={ref}
      className={`split-divider${dragging ? " dragging" : ""}`}
      onPointerDown={(e) => {
        e.preventDefault();
        const el = ref.current;
        if (!el) return;
        el.setPointerCapture(e.pointerId);
        setDragging(true);
        draggingRef.current = true;
        document.body.style.cursor = "col-resize";
      }}
      onPointerMove={(e) => {
        if (!draggingRef.current) return;
        const workspace = ref.current?.parentElement;
        if (!workspace) return;
        const rect = workspace.getBoundingClientRect();
        const fraction = (rect.right - e.clientX) / rect.width;
        setSplit(fraction);
      }}
      onPointerUp={(e) => {
        setDragging(false);
        draggingRef.current = false;
        document.body.style.cursor = "";
        try {
          ref.current?.releasePointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
      }}
      onDoubleClick={() => setSplit(0.46)}
      title="Drag to resize · double-click to reset"
    >
      <div className="grip">
        <GripVertical size={9} />
      </div>
    </div>
  );
}
