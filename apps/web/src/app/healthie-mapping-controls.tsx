"use client";

import { useEffect, useRef, useState } from "react";
import {
  confirmHealthieMapping,
  previewHealthieMapping,
} from "../lib/healthie-mapping";
import type { MappingPreview } from "../lib/healthie-mapping";
import { SelectField } from "./select-field";

export function HealthieMappingControls({
  clinicId,
  stediEnabled,
  disabled,
  onLockChange,
}: {
  clinicId: string;
  stediEnabled: boolean;
  disabled: boolean;
  onLockChange: (locked: boolean) => void;
}) {
  const [preview, setPreview] = useState<MappingPreview | null>(null);
  const [provider, setProvider] = useState("");
  const [appointmentType, setAppointmentType] = useState("");
  const [serviceType, setServiceType] = useState("");
  const [timeZone, setTimeZone] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => pending.current?.abort();
  }, []);

  async function discover() {
    if (disabled || pending.current || preview) return;
    const controller = new AbortController();
    pending.current = controller;
    onLockChange(true);
    setBusy(true);
    setMessage("");
    setError("");
    setProvider("");
    setAppointmentType("");
    setServiceType("");
    setTimeZone("");
    let opened = false;
    try {
      const value = await previewHealthieMapping(clinicId, controller.signal);
      if (controller.signal.aborted) return;
      if (value.kind === "PREVIEW") {
        setPreview(value);
        opened = true;
      } else {
        setError(
          "Mapping discovery unavailable. Check the approved fixture or retry after the sandbox cooldown.",
        );
      }
    } catch {
      if (!controller.signal.aborted) {
        setError(
          "Mapping discovery was not confirmed. Try again after the sandbox cooldown.",
        );
      }
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) {
        setBusy(false);
        if (!opened) onLockChange(false);
      }
    }
  }

  function cancel() {
    if (pending.current) return;
    setPreview(null);
    onLockChange(false);
  }

  async function confirm() {
    if (
      disabled ||
      pending.current ||
      !preview ||
      !preview.appointmentTypes.includes(appointmentType) ||
      (provider !== "mock" && !(provider === "stedi" && stediEnabled)) ||
      (serviceType !== "PT" && serviceType !== "OT" && serviceType !== "ST") ||
      !timeZone.trim()
    ) {
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    try {
      const result = await confirmHealthieMapping(
        clinicId,
        {
          previewId: preview.previewId,
          eligibilityProvider: provider,
          externalAppointmentTypeId: appointmentType,
          serviceType,
          timeZone: timeZone.trim(),
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (result.kind === "CONFIRMED") {
        setMessage(
          "Mappings confirmed. Allow the sandbox cooldown (up to 60 seconds) before importing.",
        );
      } else {
        setError(
          "Mappings were not confirmed. Discover a fresh preview before trying again.",
        );
      }
    } catch {
      if (!controller.signal.aborted) {
        setError(
          "Mapping confirmation could not be verified. Discover again; existing conflicting mappings cannot be overwritten.",
        );
      }
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) {
        setPreview(null);
        setBusy(false);
        onLockChange(false);
      }
    }
  }

  const canConfirm =
    !!preview &&
    (provider === "mock" || (provider === "stedi" && stediEnabled)) &&
    !!appointmentType &&
    !!serviceType &&
    !!timeZone.trim();
  const cigna =
    preview?.payer.externalPlanId === "528" &&
    preview.payer.sourcePayerId === "62308";
  const mismatchedCigna =
    !cigna &&
    (preview?.payer.externalPlanId === "528" ||
      preview?.payer.sourcePayerId === "62308");

  return (
    <div className="integration-details">
      <strong>Clinical mapping</strong>
      <p className="small">
        Review the observed synthetic plan and appointment type before
        synchronizing. Confirming a mapping does not activate live insurance
        requests.
      </p>
      {!preview && (
        <div className="workspace-actions">
          <button
            type="button"
            disabled={disabled || busy}
            onClick={() => void discover()}
          >
            {busy ? "Discovering…" : "Discover mappings"}
          </button>
        </div>
      )}
      {preview && (
        <div className="result-summary">
          <dl className="result-facts">
            <div>
              <dt>Source plan</dt>
              <dd>{preview.payer.externalPlanId}</dd>
            </div>
            <div>
              <dt>Source payer</dt>
              <dd>{preview.payer.sourcePayerId}</dd>
            </div>
          </dl>
          <p className="small">
            Preview expires after five minutes. Choose the target explicitly.
          </p>
          <div className="integration-mapping-fields">
            <div>
              <span>Eligibility provider</span>
              <SelectField
                label="Eligibility provider"
                value={provider}
                onValueChange={setProvider}
                placeholder="Choose provider"
                disabled={busy || disabled}
                options={[
                  { value: "mock", label: "Mock coverage" },
                  ...(stediEnabled && !mismatchedCigna
                    ? [
                        {
                          value: "stedi",
                          label: cigna
                            ? "Stedi Cigna sandbox (62308)"
                            : "Stedi UHC sandbox (87726)",
                        },
                      ]
                    : []),
                ]}
              />
            </div>
            <div>
              <span>Appointment type</span>
              <SelectField
                label="Appointment type"
                value={appointmentType}
                onValueChange={setAppointmentType}
                placeholder="Choose observed type"
                disabled={busy || disabled}
                options={preview.appointmentTypes.map((id) => ({
                  value: id,
                  label: id,
                }))}
              />
            </div>
            <div>
              <span>Therapy discipline</span>
              <SelectField
                label="Therapy discipline"
                value={serviceType}
                onValueChange={setServiceType}
                placeholder="Choose discipline"
                disabled={busy || disabled}
                options={[
                  { value: "PT", label: "Physical therapy" },
                  { value: "OT", label: "Occupational therapy" },
                  { value: "ST", label: "Speech therapy" },
                ]}
              />
            </div>
            <label>
              Clinic time zone
              <input
                value={timeZone}
                onChange={(event) => setTimeZone(event.target.value)}
                placeholder="Enter an IANA time zone"
                maxLength={80}
                disabled={busy || disabled}
              />
            </label>
            <button
              type="button"
              disabled={busy || disabled}
              onClick={() => setTimeZone("America/New_York")}
            >
              Use Eastern time (America/New_York)
            </button>
          </div>
          <div className="workspace-actions">
            <button
              type="button"
              className="integration-connect"
              disabled={!canConfirm || busy || disabled}
              onClick={() => void confirm()}
            >
              {busy ? "Confirming…" : "Confirm mappings"}
            </button>
            <button type="button" disabled={busy} onClick={cancel}>
              Cancel mapping
            </button>
          </div>
        </div>
      )}
      {message && <output>{message}</output>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
