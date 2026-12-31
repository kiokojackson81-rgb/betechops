"use client";

import React from "react";
import { usePathname } from "next/navigation";

export default function AdminHeaderShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  // Hide the admin header for the public admin login page
  if (pathname === "/admin/login" || pathname?.startsWith("/admin/login/")) {
    return null;
  }

  return (
    <div data-admin-header className="no-print relative z-[320] pointer-events-auto">
      {children}
    </div>
  );
}
