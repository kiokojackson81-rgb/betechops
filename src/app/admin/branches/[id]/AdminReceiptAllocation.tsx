"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import NairobiStockDialog from "@/components/NairobiStockDialog";

export default function AdminReceiptAllocation({ branchId, receiptId, retry = false, partial = false }: {
  branchId: string; receiptId: string; retry?: boolean; partial?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" onClick={() => setOpen(true)}
      className="rounded-lg bg-emerald-400 px-3 py-1.5 text-sm font-semibold text-slate-950">
      {retry ? "Reallocate stock" : partial ? "Allocate remaining items" : "Allocate / deduct stock"}
    </button>
    {open && createPortal(<NairobiStockDialog assignedBranchId={branchId} receiptId={receiptId}
      retryBranchId={retry ? branchId : undefined} onClose={() => setOpen(false)}
      onSaved={() => window.location.reload()} />, document.body)}
  </>;
}
