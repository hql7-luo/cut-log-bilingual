# Apple Health daily steps

On a private deployment, apply the additive steps.sql migration after sleep.sql. The existing dedicated Apple Health connector credential authenticates POST /api/v1/health-steps. Its account is inferred by the database. The step limit is separate from the existing sleep-upload limit. Only the signed-in account owner can read its stored totals or update the optional override column.

Use the Apple Health cumulative daily step count for America/Los_Angeles. Send today's partial day and yesterday's full calendar day. For a one-time backfill, send at most 31 explicit buckets from the latest read. Each bucket has day, steps, and final. The top-level object has observed_at (ISO 8601 with an offset) and steps (the list of buckets). An absent Apple Health bucket has no value and is omitted. Send zero only if Apple's daily record explicitly reports zero. Never sum repeated daily snapshots or add iPhone and Watch subtotals.

A response is successful only when status is 200, verified is true, and confirmed matches the number of submitted buckets. A 503 allows a single retry with the identical observation. Keep the sleep upload independent. When the Muse free allowance or source availability is uncertain, skip steps for that run. The existing Monday report does not depend on steps.

Current-day data is a snapshot. Completed-day totals and coverage appear on Training. Daily details display steps from the same record on Calendar. The dashboard, energy, TDEE, training and existing sleep logic are independent of steps.
