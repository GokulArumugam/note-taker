import { FolderOpen, FolderSearch, Moon, Sun, X } from "lucide-react";
import { useNoteStore } from "../lib/store";
import { api } from "../lib/api";

export function SettingsModal() {
  const open = useNoteStore((s) => s.settingsOpen);
  const setOpen = useNoteStore((s) => s.setSettingsOpen);
  const theme = useNoteStore((s) => s.theme);
  const setTheme = useNoteStore((s) => s.setTheme);
  const fontSize = useNoteStore((s) => s.editorFontSize);
  const setFontSize = useNoteStore((s) => s.setEditorFontSize);
  const fontFamily = useNoteStore((s) => s.editorFontFamily);
  const setFontFamily = useNoteStore((s) => s.setEditorFontFamily);
  const vault = useNoteStore((s) => s.vault);
  const changeVault = useNoteStore((s) => s.changeVault);

  if (!open) return null;

  return (
    <div
      className="modal-scrim"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div className="modal settings-modal" role="dialog" aria-label="Settings">
        <div className="settings-head">
          <div>
            <div className="modal-title">Preferences</div>
            <div className="settings-sub">Appearance, typography, and vault</div>
          </div>
          <button className="icon-btn" onClick={() => setOpen(false)} title="Close">
            <X size={14} />
          </button>
        </div>

        <div className="settings-body">
          <div className="settings-group">
            <div className="settings-label">Appearance</div>
            <div className="settings-row">
              <div>
                <div className="settings-row-title">Theme</div>
                <div className="settings-row-desc">
                  Balanced slate dark and crisp daylight themes
                </div>
              </div>
              <div className="segmented">
                <button
                  className={theme === "dark" ? "active" : ""}
                  onClick={() => setTheme("dark")}
                >
                  <Moon size={12} /> Dark
                </button>
                <button
                  className={theme === "light" ? "active" : ""}
                  onClick={() => setTheme("light")}
                >
                  <Sun size={12} /> Light
                </button>
              </div>
            </div>

            <div className="settings-row">
              <div>
                <div className="settings-row-title">Editor typeface</div>
                <div className="settings-row-desc">
                  Code blocks always stay monospace
                </div>
              </div>
              <div className="segmented">
                <button
                  className={fontFamily === "sans" ? "active" : ""}
                  onClick={() => setFontFamily("sans")}
                >
                  Sans
                </button>
                <button
                  className={fontFamily === "mono" ? "active" : ""}
                  onClick={() => setFontFamily("mono")}
                >
                  Mono
                </button>
              </div>
            </div>

            <div className="settings-row">
              <div>
                <div className="settings-row-title">Note text size</div>
                <div className="settings-row-desc">{fontSize} px across your notes</div>
              </div>
              <div className="font-size">
                <button
                  className="font-size-btn"
                  onClick={() => setFontSize(fontSize - 1)}
                  disabled={fontSize <= 12}
                >
                  −
                </button>
                <span className="font-size-value">{fontSize}</span>
                <button
                  className="font-size-btn"
                  onClick={() => setFontSize(fontSize + 1)}
                  disabled={fontSize >= 24}
                >
                  +
                </button>
              </div>
            </div>
          </div>

          <div className="settings-group">
            <div className="settings-label">Vault</div>
            <div className="settings-row">
              <div className="settings-vault-path" title={vault ?? ""}>
                <div className="settings-row-title">Active folder</div>
                <div className="settings-row-desc mono-trunc">{vault ?? "None"}</div>
              </div>
              <div className="settings-vault-actions">
                <button
                  className="btn small"
                  onClick={() => void api.reveal(vault ?? "", "")}
                >
                  <FolderSearch size={12} /> Reveal
                </button>
                <button
                  className="btn small"
                  onClick={() => {
                    setOpen(false);
                    void changeVault();
                  }}
                >
                  <FolderOpen size={12} /> Switch
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
