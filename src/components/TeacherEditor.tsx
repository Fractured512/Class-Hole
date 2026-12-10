import { useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { DEPARTMENTS, type Period, type Teacher } from "../lib/types";
import { Field, Modal } from "./ui";

function blankTeacher(): Teacher {
  return {
    id: `t-${Math.random().toString(36).slice(2, 9)}`,
    name: "",
    department: DEPARTMENTS[0],
    maxLoad: 6,
    unavailable: [],
    prepPins: [],
  };
}

export function TeacherEditor({
  open,
  periods,
  teacher,
  onSave,
  onDelete,
  onClose,
}: {
  open: boolean;
  periods: Period[];
  teacher: Teacher | null;
  onSave: (teacher: Teacher) => void;
  onDelete: (teacherId: string) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Teacher>(blankTeacher);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const columns = periods.filter((period) => period.enabled);

  const sessionKey = `${open}:${teacher?.id ?? "new"}`;
  const lastSession = useRef("");

  useEffect(() => {
    if (!open || lastSession.current === sessionKey) return;
    lastSession.current = sessionKey;
    setDraft(teacher ? { ...teacher, prepPins: [...teacher.prepPins], unavailable: [...teacher.unavailable] } : blankTeacher());
    setError(null);
    setConfirmDelete(false);
  }, [open, sessionKey, teacher]);

  const toggle = (key: "prepPins" | "unavailable", periodId: string) => {
    setDraft((current) => {
      const has = current[key].includes(periodId);
      const next = has ? current[key].filter((id) => id !== periodId) : [...current[key], periodId];
      const other = key === "prepPins" ? "unavailable" : "prepPins";
      return {
        ...current,
        [key]: next,
        [other]: current[other].filter((id) => !next.includes(id)),
      } as Teacher;
    });
  };

  const submit = () => {
    if (!draft.name.trim()) {
      setError("Give the teacher a name.");
      return;
    }
    setError(null);
    onSave({
      ...draft,
      name: draft.name.trim(),
      maxLoad: Math.max(0, Math.min(Number(draft.maxLoad) || 0, columns.length)),
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      eyebrow={teacher ? "Edit teacher" : "New teacher"}
      title={teacher ? teacher.name : "Add a teacher"}
      footer={
        <>
          {teacher ? (
            <button
              type="button"
              className="btn btn-danger btn-sm spacer"
              onClick={() => (confirmDelete ? onDelete(teacher.id) : setConfirmDelete(true))}
            >
              <Trash2 size={13} /> {confirmDelete ? "Confirm delete" : "Delete teacher"}
            </button>
          ) : (
            <span className="spacer" />
          )}
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={submit}>
            Save teacher
          </button>
        </>
      }
    >
      <div className="editor-grid">
        <Field label="Teacher name" htmlFor="te-name">
          <input
            id="te-name"
            className="input"
            value={draft.name}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            placeholder="R. Hollis"
          />
        </Field>
        <Field label="Department" htmlFor="te-dept">
          <select
            id="te-dept"
            className="select"
            value={draft.department}
            onChange={(event) => setDraft({ ...draft, department: event.target.value })}
          >
            {DEPARTMENTS.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </Field>
        <Field label="Max teaching periods" htmlFor="te-load" hint="The day length and required PREP also cap this.">
          <input
            id="te-load"
            className="input"
            type="number"
            min={0}
            max={columns.length}
            value={draft.maxLoad}
            onChange={(event) => setDraft({ ...draft, maxLoad: Number(event.target.value) })}
          />
        </Field>
      </div>

      <div>
        <Field
          label="Locked PREP periods"
          hint="A locked period can never hold a class for this teacher. Pinning a period also satisfies their required PREP."
        >
          <div className="check-grid">
            {columns.map((period, index) => (
              <label key={period.id} className="check">
                <input
                  type="checkbox"
                  checked={draft.prepPins.includes(period.id)}
                  onChange={() => toggle("prepPins", period.id)}
                />
                <span>
                  {period.label.replace("Period ", "P")}
                  {draft.prepPins.includes(period.id) ? " · PREP" : ""}
                  {index === columns.length - 1 ? "" : ""}
                </span>
              </label>
            ))}
          </div>
        </Field>
      </div>

      <div>
        <Field label="Unavailable periods" hint="Other commitments. Blocks classes without counting as PREP.">
          <div className="check-grid">
            {columns.map((period) => (
              <label key={period.id} className="check">
                <input
                  type="checkbox"
                  checked={draft.unavailable.includes(period.id)}
                  onChange={() => toggle("unavailable", period.id)}
                />
                <span>{period.label.replace("Period ", "P")}</span>
              </label>
            ))}
          </div>
        </Field>
      </div>

      {error ? <div className="form-error">{error}</div> : null}
    </Modal>
  );
}
