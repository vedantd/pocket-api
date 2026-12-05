"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError, clinicPath } from "../lib/api";
import type { Clinic } from "../lib/api";
import type { Filters, Search } from "../lib/verifications";

export function VerificationExport({
  clinic,
  filters,
  search,
}: {
  clinic: Clinic;
  filters: Filters;
  search: Search | null;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => pending.current?.abort();
  }, []);

  async function download() {
    if (
      pending.current ||
      (clinic.role !== "owner" && clinic.role !== "administrator")
    ) {
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        clinicPath(
          clinic.id,
          search ? "/verifications/search/export" : "/verifications/export",
        ),
        {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          redirect: "error",
          headers: {
            Accept: "text/csv",
            "Content-Type": "application/json",
          },
          body: JSON.stringify(
            search
              ? { ...filters, searchBy: search.searchBy, query: search.query }
              : filters,
          ),
          signal: controller.signal,
        },
      );
      if (!response.ok) throw new ApiError(response.status);
      if (!response.headers.get("content-type")?.startsWith("text/csv")) {
        throw new Error("Unexpected export format");
      }
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "clearcheck-verifications.csv";
      document.body.append(link);
      try {
        link.click();
      } finally {
        link.remove();
        URL.revokeObjectURL(url);
      }
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(
          failure instanceof ApiError && failure.status === 403
            ? "Export access denied. Refresh clinic access."
            : "Export failed. No file was confirmed.",
        );
      }
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  if (clinic.role !== "owner" && clinic.role !== "administrator") return null;
  return (
    <div className="stack">
      <button
        className="secondary"
        type="button"
        onClick={() => void download()}
        disabled={busy}
      >
        {busy ? "Exporting…" : "Export filtered CSV"}
      </button>
      <p className="small">
        Exports applied filters, not just the visible page.
      </p>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
