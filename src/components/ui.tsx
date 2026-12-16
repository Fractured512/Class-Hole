import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { Course } from "../lib/types";
import { COLOR_KEYS, DEPARTMENT_COLORS, type ColorKey } from "../lib/types";

export function toneClass(color: string): string {
  const key = (COLOR_KEYS as readonly string[]).includes(color) ? color : "slate";
  return `tone-${key}`;
}

export function departmentTone(department: string): string {
  const color: ColorKey = DEPARTMENT_COLORS[department] ?? "slate";
  return `tone-${color}`;
}

export function initials(name: string): string {
  const parts = name
    .replace(/[^A-Za-z .'-]/g, "")
    .split(/[\s.]+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function CourseTag({
  course,
  onClick,
  muted = false,
  suffix,
}: {
  course: Course;
  onClick?: () => void;
  muted?: boolean;
  suffix?: string;
}) {
  const body = (
    <>
      <span className="course-tag-code">{course.code}</span>
      <span className="course-tag-name">{course.name}</span>
      {suffix ? <span className="course-tag-suffix">{suffix}</span> : null}
    </>
  );
  const className = `course-tag ${toneClass(course.color)}${muted ? " is-muted" : ""}`;
  if (onClick) {
    return (
      <button type="button" className={className} onClick={onClick} title={`Open ${course.name}`}>
        {body}
      </button>
    );
  }
  return <span className={className}>{body}</span>;
}

export function Modal({
  open,
  onClose,
  title,
  eyebrow,
  children,
  footer,
  accent = "default",
  labelledBy,
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  eyebrow?: string;
  children: ReactNode;
  footer?: ReactNode;
  accent?: "default" | "danger";
  labelledBy?: string;
  wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;
  /**
   * Portalled to <body> on purpose. `position: fixed` is resolved against the
   * nearest ancestor with a transform, and the page wrapper keeps one from its
   * entrance animation — so an in-tree modal was centred on the whole document
   * and opened far below the fold on a long page.
   */
  return createPortal(
    <div className="backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div
        className={`modal${wide ? " modal-wide" : ""}${accent === "danger" ? " modal-danger" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={labelledBy ? undefined : title}
        aria-labelledby={labelledBy}
      >
        <div className="modal-head">
          <div>
            {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
            <h2 className="modal-title">{title}</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-foot">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

export function Drawer({
  open,
  onClose,
  title,
  eyebrow,
  children,
  footer,
  side = "right",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  eyebrow?: string;
  children: ReactNode;
  footer?: ReactNode;
  side?: "right" | "left";
}) {
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;
  // Portalled for the same reason as Modal: a transformed ancestor would pin this
  // panel to the document instead of the viewport.
  return createPortal(
    <div className="backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <aside
        className={`drawer drawer-${side}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="drawer-head">
          <div>
            {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
            <h2 className="drawer-title">{title}</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close panel">
            <X size={17} />
          </button>
        </div>
        <div className="drawer-body">{children}</div>
        {footer ? <div className="drawer-foot">{footer}</div> : null}
      </aside>
    </div>,
    document.body,
  );
}

export function Toast({
  message,
  tone,
  onClose,
}: {
  message: string;
  tone: "success" | "error" | "info";
  onClose: () => void;
}) {
  useEffect(() => {
    const timer = setTimeout(onClose, tone === "error" ? 8000 : 5000);
    return () => clearTimeout(timer);
  }, [message, onClose, tone]);
  return (
    <div className={`toast toast-${tone}`} role="status">
      <span className="toast-dot" aria-hidden="true" />
      <p>{message}</p>
      <button type="button" className="toast-close" onClick={onClose} aria-label="Dismiss notification">
        <X size={13} />
      </button>
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
  htmlFor,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {hint ? <p className="field-hint">{hint}</p> : null}
    </div>
  );
}

export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-rule" aria-hidden="true" />
      <h3>{title}</h3>
      <div className="empty-copy">{children}</div>
      {action}
    </div>
  );
}

export function Meter({ value, max }: { value: number; max: number }) {
  return (
    <span className="meter" title={`${value} of ${max} periods assigned`}>
      {Array.from({ length: Math.max(max, value) }, (_, index) => (
        <i key={index} className={index < value ? "on" : ""} />
      ))}
    </span>
  );
}
