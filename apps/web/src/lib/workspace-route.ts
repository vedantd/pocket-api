export type WorkspaceView =
  | "today"
  | "verifications"
  | "eligibility"
  | "benefits"
  | "patients"
  | "appointments"
  | "team"
  | "audit";

export type WorkspaceRoute =
  | "auto"
  | "clinics"
  | { clinicId: string; view: WorkspaceView };

const views: readonly WorkspaceView[] = [
  "today",
  "verifications",
  "eligibility",
  "benefits",
  "patients",
  "appointments",
  "team",
  "audit",
];

export function readWorkspaceRoute(search: string): WorkspaceRoute {
  const params = new URLSearchParams(search);
  if (params.get("workspace") === "clinics") return "clinics";
  const clinicId = params.get("clinic");
  if (!clinicId) return "auto";
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      clinicId,
    )
  ) {
    return "clinics";
  }
  const view = views.find((item) => item === params.get("view"));
  return { clinicId: clinicId.toLowerCase(), view: view ?? "verifications" };
}

export function workspaceUrl(route: WorkspaceRoute): string {
  if (route === "auto") return "/";
  if (route === "clinics") return "/?workspace=clinics";
  return (
    "/?" +
    new URLSearchParams({ clinic: route.clinicId, view: route.view }).toString()
  );
}
