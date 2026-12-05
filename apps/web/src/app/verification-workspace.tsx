"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "../lib/api";
import type { Clinic } from "../lib/api";
import { fetchMetrics, fetchWorklist, statusLabel } from "../lib/verifications";
import type {
  ExecutionState,
  Filters,
  Metrics,
  Search,
  VerificationKind,
  WorklistPage,
} from "../lib/verifications";
import { NewVerification } from "./new-verification";
import { SelectField } from "./select-field";
import { VerificationDetailPanel } from "./verification-detail";
import { VerificationExport } from "./verification-export";
import "./workspace.css";
import "./patient.css";
import "./verification.css";
import { VerificationStatus } from "./verification-status";

type Query = { filters: Filters; search: Search | null };

type Result =
  | { state: "loading" }
  | { state: "error"; denied: boolean }
  | { state: "ready"; page: WorklistPage; metrics: Metrics };

function WorklistResults({
  clinic,
  query,
  cursor,
  previous,
  next,
  select,
  selected,
}: {
  clinic: Clinic;
  query: Query;
  cursor: string | null;
  previous: (() => void) | undefined;
  next: (cursor: string) => void;
  select: (id: string) => void;
  selected: string | null;
}) {
  const [result, setResult] = useState<Result>({ state: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      try {
        const [page, metrics] = await Promise.all([
          fetchWorklist(
            clinic.id,
            query.filters,
            query.search,
            cursor,
            controller.signal,
          ),
          fetchMetrics(
            clinic.id,
            query.filters,
            query.search,
            controller.signal,
          ),
        ]);
        if (controller.signal.aborted) return;
        setResult({ state: "ready", page, metrics });
        if (metrics.execution.queued + metrics.execution.processing > 0) {
          timer = setTimeout(() => void load(), 4000);
        }
      } catch (error: unknown) {
        if (controller.signal.aborted) return;
        setResult({
          state: "error",
          denied:
            error instanceof ApiError &&
            (error.status === 401 || error.status === 403),
        });
      }
    }
    void load();
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [clinic.id, query, cursor]);

  if (result.state === "loading") {
    return (
      <div className="worklist-card workspace-loading" aria-busy="true">
        <output>Loading verifications…</output>
        <div className="loading-placeholder" aria-hidden="true" />
        <div className="loading-placeholder" aria-hidden="true" />
      </div>
    );
  }
  if (result.state === "error") {
    return (
      <p role="alert" className="workspace-message">
        {result.denied
          ? "Your access has changed. Return to clinic selection."
          : "Unable to load verifications. Use Refresh to try again."}
      </p>
    );
  }
  const { metrics, page } = result;
  const cards = [
    {
      label: "Total checks",
      value: metrics.total,
      tone: "neutral",
      hint: "All matching verifications",
    },
    {
      label: "In progress",
      tone: "progress",
      hint: "Queued or processing",
      value: metrics.execution.queued + metrics.execution.processing,
    },
    {
      label: "Active coverage",
      value: metrics.completedCoverage.active,
      tone: "success",
      hint: "Completed with active coverage",
    },
    {
      label: "Needs review",
      value: metrics.execution.needsReview,
      tone: "review",
      hint: "Requires manual follow-up",
    },
  ];
  return (
    <>
      <section
        className="metric-grid compact-metrics"
        aria-label="Filtered verification metrics"
      >
        {cards.map((card) => (
          <div className="metric-card" data-tone={card.tone} key={card.label}>
            <span>{card.label}</span>
            <strong>{card.value.toLocaleString("en-US")}</strong>
            <span className="metric-hint">{card.hint}</span>
          </div>
        ))}
      </section>
      <section className="worklist-card" aria-label="Verification results">
        <div className="worklist-title">
          <h3>Verification worklist</h3>
          <span>{metrics.total.toLocaleString("en-US")} matching checks</span>
        </div>
        {page.verifications.length === 0 ? (
          <div className="verification-empty">
            <span className="empty-symbol" aria-hidden="true">
              ✓
            </span>
            <h3>No matching verifications</h3>
            <p>Adjust your filters or submit a check from a patient record.</p>
          </div>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Patient</th>
                  <th scope="col">Payer</th>
                  <th scope="col">Service date</th>
                  <th scope="col">Check</th>
                  <th scope="col">Status</th>
                  <th scope="col">Priority</th>
                </tr>
              </thead>
              <tbody>
                {page.verifications.map((item) => (
                  <tr key={item.id} data-selected={selected === item.id}>
                    <td>
                      <button
                        type="button"
                        aria-label={`${item.patientName}, ${item.kind === "BENEFITS" ? "Benefits" : "Coverage"} check, ${item.serviceDate}, ${statusLabel(item)}`}
                        aria-expanded={selected === item.id}
                        onClick={() => select(item.id)}
                      >
                        {item.patientName}
                      </button>
                      <small>{item.maskedMemberId}</small>
                      {item.patientRevision !== item.currentPatientRevision && (
                        <small>Patient record updated since submission</small>
                      )}
                    </td>
                    <td>{item.payerName}</td>
                    <td>{item.serviceDate}</td>
                    <td>
                      {item.kind === "BENEFITS" ? "Benefits" : "Coverage"}
                    </td>
                    <td>
                      <VerificationStatus check={item} />
                    </td>
                    <td>
                      {item.priority === "SAME_DAY" ? "Same day" : "Normal"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="workspace-pagination">
          <button type="button" disabled={!previous} onClick={previous}>
            Previous
          </button>
          <span>{page.verifications.length} on this page</span>
          <button
            type="button"
            disabled={!page.nextCursor}
            onClick={() => {
              if (page.nextCursor) next(page.nextCursor);
            }}
          >
            Next
          </button>
        </div>
      </section>
    </>
  );
}

export function VerificationWorkspace({
  clinic,
  initialKind,
  selected,
  onSelect,
}: {
  clinic: Clinic;
  initialKind?: VerificationKind | undefined;
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const [query, setQuery] = useState<Query>({
    filters: initialKind ? { kind: initialKind } : {},
    search: null,
  });
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [revision, setRevision] = useState(0);
  const [filterReset, setFilterReset] = useState(0);
  const cursor = cursors.at(-1) ?? null;
  const [creating, setCreating] = useState(false);

  function changeStatus(status: ExecutionState | undefined) {
    if (query.filters.executionState === status) return;
    setQuery((current) => {
      const filters = { ...current.filters };
      if (status) filters.executionState = status;
      else delete filters.executionState;
      return { ...current, filters };
    });
    setCursors([null]);
    setRevision((value) => value + 1);
    onSelect(null);
  }

  function clearFilters() {
    setQuery({
      filters: initialKind ? { kind: initialKind } : {},
      search: null,
    });
    setCursors([null]);
    setFilterReset((value) => value + 1);
    setRevision((value) => value + 1);
    onSelect(null);
  }

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const filters: Filters = {};
    const execution = query.filters.executionState;
    const kind = String(data.get("kind") ?? "");
    const term = String(data.get("query") ?? "").trim();
    const searchBy = String(data.get("searchBy") ?? "PATIENT_NAME");
    if (execution) filters.executionState = execution;
    if (initialKind) filters.kind = initialKind;
    else if (kind === "COVERAGE" || kind === "BENEFITS") filters.kind = kind;
    const search: Search | null = term
      ? { searchBy: searchBy as Search["searchBy"], query: term }
      : null;
    setQuery({ filters, search });
    onSelect(null);
    setCursors([null]);
    setRevision((value) => value + 1);
  }

  return (
    <div className="verification-workspace">
      <header className="workspace-heading">
        <div>
          <h2>
            {initialKind === "COVERAGE"
              ? "Eligibility checks"
              : initialKind === "BENEFITS"
                ? "Benefit checks"
                : "Verifications"}
          </h2>
          <p className="small">Track coverage, benefits and exceptions.</p>
        </div>
        <div className="workspace-actions">
          {clinic.role !== "viewer" && (
            <button
              type="button"
              className="directory-primary"
              onClick={() => setCreating(true)}
            >
              New check
            </button>
          )}
          <VerificationExport
            clinic={clinic}
            filters={query.filters}
            search={query.search}
          />
          <button
            type="button"
            onClick={() => setRevision((value) => value + 1)}
          >
            Refresh
          </button>
        </div>
      </header>
      <nav className="profile-tabs" aria-label="Verification status">
        {(
          [
            [undefined, "All checks"],
            ["QUEUED", "Queued"],
            ["PROCESSING", "In progress"],
            ["NEEDS_REVIEW", "Needs review"],
            ["COMPLETED", "Completed"],
            ["FAILED", "Failed"],
          ] as const
        ).map(([status, label]) => (
          <button
            key={label}
            type="button"
            aria-current={
              query.filters.executionState === status ? "page" : undefined
            }
            onClick={() => changeStatus(status)}
          >
            {label}
          </button>
        ))}
      </nav>
      <form key={filterReset} className="worklist-filters" onSubmit={apply}>
        <div className="filter-field">
          <span>Search by</span>
          <SelectField
            label="Search by"
            name="searchBy"
            defaultValue={query.search?.searchBy ?? "PATIENT_NAME"}
            options={[
              { value: "PATIENT_NAME", label: "Patient name" },
              { value: "MEMBER_ID", label: "Member ID" },
              { value: "CHECK_ID", label: "Check ID" },
            ]}
          />
        </div>
        <label>
          Search
          <input
            name="query"
            placeholder="Search checks"
            defaultValue={query.search?.query ?? ""}
            minLength={2}
            maxLength={100}
          />
        </label>
        {!initialKind && (
          <div className="filter-field">
            <span>Type</span>
            <SelectField
              label="Type"
              name="kind"
              defaultValue={query.filters.kind ?? "ALL"}
              options={[
                { value: "ALL", label: "All checks" },
                { value: "COVERAGE", label: "Coverage" },
                { value: "BENEFITS", label: "Benefits" },
              ]}
            />
          </div>
        )}
        <button type="button" onClick={clearFilters}>
          Clear filters
        </button>
        <button type="submit">Apply filters</button>
      </form>
      {creating && clinic.role !== "viewer" && (
        <NewVerification
          clinic={clinic}
          initialKind={initialKind}
          onClose={() => setCreating(false)}
          onAccepted={(result) => {
            setCreating(false);
            setQuery({
              filters: initialKind ? { kind: initialKind } : {},
              search: null,
            });
            setCursors([null]);
            setFilterReset((value) => value + 1);
            setRevision((value) => value + 1);
            onSelect(result.id);
          }}
        />
      )}
      {selected && (
        <VerificationDetailPanel
          key={clinic.id + ":" + selected}
          clinic={clinic}
          id={selected}
          onClose={() => onSelect(null)}
        />
      )}
      <WorklistResults
        key={clinic.id + ":" + revision + ":" + (cursor ?? "first")}
        clinic={clinic}
        query={query}
        cursor={cursor}
        previous={
          cursors.length > 1
            ? () => setCursors((items) => items.slice(0, -1))
            : undefined
        }
        next={(value) => setCursors((items) => [...items, value])}
        select={onSelect}
        selected={selected}
      />
    </div>
  );
}
