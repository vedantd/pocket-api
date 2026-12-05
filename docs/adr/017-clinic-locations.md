# Clinic locations

A location is a tenant-scoped site, not a new authorization boundary. Existing workspaces receive a deterministic default site using their organization UUID; new workspaces create it inside the same owner onboarding transaction. The organization-created audit event covers this initial provisioning. No historical events are invented.

Verification metadata must reference a location belonging to its tenant. Existing synthetic verification records are assigned their default site at migration. Location selection is read-authorized and bounded. Only the default site is provisioned via the API in this slice; additional site management, addresses and provider-specific enrollment are deferred. The default name is a neutral label, not an address or real provider site. No location-specific access restrictions or Stedi credentials are assumed. The verification snapshot must later capture site identity and label.
