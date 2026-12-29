// src/components/ConfirmModal.jsx
// Reusable confirmation dialog — replaces window.confirm() app-wide.
import { useEffect, useRef } from "react";
import "./ConfirmModal.css";

export default function ConfirmModal({
  isOpen,
  title = "Are you sure?",
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  onConfirm,
  onCancel,
  danger = false,
}) {
  const cancelRef = useRef(null);
  const dialogRef = useRef(null);
  const triggerRef = useRef(null);

  // Save the triggering element before opening, restore focus when closing
  useEffect(() => {
    if (isOpen) {
      triggerRef.current = document.activeElement;
      cancelRef.current?.focus();
    } else {
      triggerRef.current?.focus();
      triggerRef.current = null;
    }
  }, [isOpen]);

  // Escape key closes the modal; Tab is trapped inside
  useEffect(() => {
    if (!isOpen) return;

    function handleKeyDown(e) {
      if (e.key === "Escape") {
        onCancel();
        return;
      }
      if (e.key === "Tab") {
        const focusable = dialogRef.current?.querySelectorAll(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        );
        if (!focusable || focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onCancel]);

  if (!isOpen) return null;

  function handleBackdrop(e) {
    if (e.target === e.currentTarget) onCancel();
  }

  return (
    <div className="cfm-backdrop" onClick={handleBackdrop} aria-hidden="false">
      <div
        className="cfm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="cfm-title"
        aria-describedby={message ? "cfm-message" : undefined}
        ref={dialogRef}
      >
        <h2 className="cfm-title" id="cfm-title">{title}</h2>
        {message && <p className="cfm-message" id="cfm-message">{message}</p>}
        <div className="cfm-actions">
          <button className="cfm-btn cfm-btn--cancel" onClick={onCancel} ref={cancelRef}>
            {cancelLabel}
          </button>
          <button
            className={`cfm-btn ${danger ? "cfm-btn--danger" : "cfm-btn--confirm"}`}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
