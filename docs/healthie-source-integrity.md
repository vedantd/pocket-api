# Healthie source timestamp and deleted-record guard

Release review found that Date.parse accepts some impossible calendar values,
including November 31 and hour 24, by normalizing them into another day.
A malformed provider appointment could therefore be queued for the wrong
service date. The adapter and canonical mapper now share the existing strict
source timestamp validator. Date-only and revision values keep their existing
precision and validation semantics.

The pinned Healthie Appointment schema also documents deleted_at. The read
query now requests it and fails closed for non-null or missing values.
Do not silently filter deleted records out of a complete read: reconciliation
of an already imported appointment is not implemented. An upstream deletion
or cancellation still requires manual review of any existing local record.

Reference: https://docs.gethealthie.com/reference/2025-11-30/objects/appointment

Regression coverage rejects impossible calendar days, midnight rollover,
invalid policy timestamps and deleted/missing deletion-marker records.
No provider traffic or secret access is introduced.
