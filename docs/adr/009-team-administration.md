# Team administration

Owners may manage all membership roles; administrators may manage only staff and viewers. Team reads are cursor-paginated and revalidate permission in the tenant transaction. Mutations acquire the clinic lock before actor and target membership locks. A last-owner check prevents both deletion and demotion of the final owner; concurrent self-demotions serialize under the same lock.

Removing or changing a member revokes outstanding invitations for that email in the same transaction. Current sessions remain valid for other clinics, but cannot use the revoked membership. Owner protection is an application invariant enforced by the serialized mutation service, not a database trigger; direct administrative SQL is outside that invariant.

Real database concurrency and actual restricted runtime tests are part of checkpoint stabilization. No production deployment is claimed.
