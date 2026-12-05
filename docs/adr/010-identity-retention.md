# Bounded identity retention

A separately provisioned maintenance login inherits only the maintenance function grant, not application-table privileges. The fixed, schema-qualified SECURITY DEFINER function deletes at most 500 expired sessions, expired registration challenges and counters older than 24 hours per invocation. It skips locked rows rather than waiting on active authentication operations. Counter retention exceeds the longest current rate window (one hour).

The command is an explicit operational entry point, not an API endpoint or a timer inside every API replica. A deployment scheduler should invoke it regularly and monitor aggregate counts. No scheduler is provisioned by this change. Invitation history is retained pending an explicit audit/retention policy. These are synthetic-demo retention defaults, not legal compliance guidance.

The migration owner controls the function body. No dynamic SQL, user arguments or unqualified application names are permitted. The runtime API role cannot execute the function. A real maintenance login integration test checks permissions, preservation of live state and batch bounds.
