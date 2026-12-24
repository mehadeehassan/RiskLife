"use client";

import { useEffect, useRef } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";

export function DeleteRequestDialog({
  open,
  recipientName,
  busy,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  recipientName: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    if (!open && dialog.current?.open) dialog.current?.close();
  }, [open]);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="delete-request-title"
      aria-describedby="delete-request-description"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-3xl border bg-card p-6 text-foreground shadow-floating backdrop:bg-foreground/40"
    >
      <div className="grid size-12 place-items-center rounded-full bg-destructive/10 text-destructive">
        <Trash2 aria-hidden="true" />
      </div>
      <h2 id="delete-request-title" className="display mt-4 text-3xl">Delete this request?</h2>
      <p id="delete-request-description" className="mt-3 leading-relaxed text-muted-foreground">
        Delete the request for {recipientName}? This action removes it from active lists and cannot be undone.
      </p>
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={onCancel}>Keep request</Button>
        <Button variant="destructive" disabled={busy} onClick={onConfirm}>
          {busy ? "Deleting…" : "Delete request"}
        </Button>
      </div>
    </dialog>
  );
}
