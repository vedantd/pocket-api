# Browser mapping negative paths

The integration browser regression now proves that Stedi is absent when
the server's readiness response does not permit it, appears after explicit
readiness refresh, and can be selected without submitting implicitly.
Expired previews and lost confirmation responses never display a success
message. The form closes, readiness refreshes and discovery is possible again.
Cancellation does not submit a mapping. The existing interrupted and
ambiguous synchronization tests remain in place.

These browser routes are simulated; no authenticated provider traffic or
claim of live coverage is introduced.
