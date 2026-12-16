import { useEffect, useState } from "react";
import { Copy, FolderOpen, Plus } from "lucide-react";
import type { SaveMeta, SavesLocation } from "../lib/library";
import { Modal } from "./ui";

function when(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "unknown";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * Named planners ("saves").
 *
 * Each planner is a separate record: opening one swaps the whole planner, so
 * "New from shipped school" is the clean way to start over without touching
 * the work already in another save. The setup wizard stays a setup assistant
 * and is not used as a reset button.
 */
export function SavesModal({
  open,
  onClose,
  saves,
  activeSaveId,
  location,
  onOpen,
  onCreate,
  onRename,
  onDelete,
  onOpenFolder,
  onNotify,
}: {
  open: boolean;
  onClose: () => void;
  saves: SaveMeta[];
  activeSaveId: string | null;
  location: SavesLocation | null;
  onOpen: (id: string) => Promise<boolean>;
  onCreate: (name: string, fromCurrent: boolean) => Promise<SaveMeta>;
  onRename: (id: string, name: string) => Promise<string | null>;
  onDelete: (id: string) => Promise<boolean>;
  onOpenFolder: () => Promise<boolean>;
  onNotify: (message: string, tone?: "info" | "success" | "error") => void;
}) {
  const [newName, setNewName] = useState("New school");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setNewName("New school");
    setEditingId(null);
    setConfirmDeleteId(null);
    setError(null);
    setBusy(false);
  }, [open]);

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That action failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      eyebrow="Named saves"
      title="Your planners on this machine"
      footer={
        <>
          <span className="spacer" />
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </>
      }
    >
      <div className="stack">
        <div className="notice">
          <FolderOpen size={15} />
          <span>
            {location?.kind === "files" ? (
              <>
                Each named planner is saved as a JSON file in{" "}
                <strong>
                  <code>{location.label}</code>
                </strong>
                . Copy that folder to back up or move every planner.
              </>
            ) : (
              <>
                Named planners are saved in <strong>this browser</strong> on this device. Use the Export menu to
                download a planner as a JSON file for backup or for another computer.
              </>
            )}
            {location?.kind === "files" ? (
              <>
                {" "}
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    void run(async () => {
                      const ok = await onOpenFolder();
                      if (!ok) setError("Could not open the saves folder.");
                    })
                  }
                >
                  Open saves folder
                </button>
              </>
            ) : null}
          </span>
        </div>

        <div className="wizard-panel">
          <div className="worksheet-actions saves-new-row">
            <label className="saves-new-label">
              <span className="eyebrow">New planner name</span>
              <input
                className="input input-sm"
                value={newName}
                maxLength={60}
                onChange={(event) => setNewName(event.target.value)}
                aria-label="New planner name"
              />
            </label>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const meta = await onCreate(newName, false);
                  onNotify(`Created “${meta.name}” from the shipped school.`, "success");
                  onClose();
                })
              }
            >
              <Plus size={13} /> New from shipped school
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const meta = await onCreate(newName, true);
                  onNotify(`Saved a copy of this planner as “${meta.name}”.`, "success");
                  onClose();
                })
              }
            >
              <Copy size={13} /> Save a copy of this planner
            </button>
          </div>
          <p className="field-hint">
            <strong>New from shipped school</strong> starts a separate planner with the 14 shipped teachers, the
            88-course catalog, the 181 default conflicts and the built-in timetable — use this when you want a clean
            reset. Nothing in your other saves changes. <strong>Save a copy</strong> duplicates the planner that is
            open now under the new name.
          </p>
        </div>

        {error ? (
          <div className="notice danger" role="alert">
            <span>{error}</span>
          </div>
        ) : null}

        <ul className="wizard-roster saves-list">
          {saves.map((save) => {
            const active = save.id === activeSaveId;
            return (
              <li key={save.id} className={active ? "is-active" : undefined}>
                {editingId === save.id ? (
                  <>
                    <span className="wizard-roster-name">
                      <input
                        className="input input-sm"
                        value={editName}
                        maxLength={60}
                        onChange={(event) => setEditName(event.target.value)}
                        aria-label={`Rename ${save.name}`}
                      />
                      <small>Names are trimmed to 60 characters; duplicates get a number added.</small>
                    </span>
                    <span className="saves-row-actions">
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            const used = await onRename(save.id, editName);
                            if (!used) {
                              setError(`Could not rename “${save.name}”.`);
                              return;
                            }
                            onNotify(`Renamed to “${used}”.`, "success");
                            setEditingId(null);
                          })
                        }
                      >
                        Save name
                      </button>
                      <button type="button" className="btn btn-sm" onClick={() => setEditingId(null)}>
                        Cancel
                      </button>
                    </span>
                  </>
                ) : (
                  <>
                    <span className="wizard-roster-name">
                      <strong>
                        {save.name} {active ? <span className="wizard-chip">Open now</span> : null}
                      </strong>
                      <small>
                        Edited {when(save.updatedAt)} · created {when(save.createdAt)}
                      </small>
                    </span>
                    <span className="saves-row-actions">
                      {active ? null : (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              const ok = await onOpen(save.id);
                              if (!ok) {
                                setError(`Could not open “${save.name}”.`);
                                return;
                              }
                              onNotify(`Opened “${save.name}”.`, "success");
                              onClose();
                            })
                          }
                        >
                          Open
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busy}
                        onClick={() => {
                          setEditingId(save.id);
                          setEditName(save.name);
                        }}
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        disabled={busy || saves.length <= 1}
                        title={saves.length <= 1 ? "The last planner cannot be deleted." : undefined}
                        onClick={() => {
                          // Two clicks inside the dialog rather than a browser
                          // confirm(), which is blocked in embedded previews and
                          // would make the button look dead.
                          if (confirmDeleteId !== save.id) {
                            setConfirmDeleteId(save.id);
                            return;
                          }
                          setConfirmDeleteId(null);
                          void run(async () => {
                            const ok = await onDelete(save.id);
                            if (!ok) {
                              setError(`Could not delete “${save.name}”.`);
                              return;
                            }
                            onNotify(`Deleted “${save.name}”.`, "info");
                          });
                        }}
                      >
                        {confirmDeleteId === save.id ? "Confirm delete" : "Delete"}
                      </button>
                    </span>
                  </>
                )}
              </li>
            );
          })}
        </ul>
        {saves.length === 0 ? <p className="field-hint">No named saves yet.</p> : null}
      </div>
    </Modal>
  );
}
