export type WorkspaceView =
  | "today"
  | "intake"
  | "verifications"
  | "eligibility"
  | "benefits"
  | "patients"
  | "appointments"
  | "team"
  | "audit"
  | "integrations";

export type WorkspaceRoute =
  | "auto"
  | "clinics"
  | { clinicId: string; view: WorkspaceView; recordId?: string };

const views: readonly WorkspaceView[] = [
  "today",
  "intake",
  "verifications",
  "eligibility",
  "benefits",
  "patients",
  "appointments",
  "team",
  "audit",
  "integrations",
];

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function supportsRecord(view: WorkspaceView): boolean {
  return [
    "intake",
    "patients",
    "verifications",
    "eligibility",
    "benefits",
    "appointments",
  ].includes(view);
}

export function readWorkspaceRoute(search: string): WorkspaceRoute {
  const params = new URLSearchParams(search);
  if (params.get("workspace") === "clinics") return "clinics";
  const clinicId = params.get("clinic");
  if (!clinicId) return "auto";
  if (!uuid.test(clinicId)) {
    return "clinics";
  }
  const view =
    views.find((item) => item === params.get("view")) ?? "verifications";
  const record = params.get("record");
  return {
    clinicId: clinicId.toLowerCase(),
    view,
    ...(record && supportsRecord(view) && uuid.test(record)
      ? { recordId: record.toLowerCase() }
      : {}),
  };
}

export function workspaceUrl(route: WorkspaceRoute): string {
  if (route === "auto") return "/";
  if (route === "clinics") return "/?workspace=clinics";
  const params = new URLSearchParams({
    clinic: route.clinicId,
    view: route.view,
  });
  if (
    route.recordId &&
    supportsRecord(route.view) &&
    uuid.test(route.recordId)
  ) {
    params.set("record", route.recordId);
  }
  return "/?" + params.toString();
}
