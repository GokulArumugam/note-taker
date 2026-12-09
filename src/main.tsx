import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles/global.css";
import { useNoteStore } from "./lib/store";

createRoot(document.getElementById("root")!).render(<App />);

const hooksEnabled =
  import.meta.env.DEV ||
  (typeof window !== "undefined" &&
    (window as unknown as Record<string, unknown>).__CAIRN_HOOKS === true);
if (hooksEnabled) {
  (window as unknown as Record<string, unknown>).__cairn = useNoteStore;
}
