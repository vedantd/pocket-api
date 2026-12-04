-- Owner protection is enforced by the organization-first serialized service.
-- Runtime identity can delete membership rows, but not organizations or users.
GRANT DELETE ON app.organization_memberships TO clearcheck_api;
