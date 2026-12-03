# Apple Health daily steps

On a private deployment, apply the additive steps.sql migration after sleep.sql. The existing dedicated Apple Health connector credential authenticates POST /api/v1/health-steps. Its account is inferred by the database. The step limit is separate from the existing sleep-upload limit. Only the signed-in account owner can read its stored totals or update the optional override column.

Use the Apple Health cumulative daily step count for America/Los_Angeles. Send today's partial day and yesterday's full calendar day. For a one-time backfill, send at most 31 explicit buckets from the latest read. Each bucket has day, steps, and final. The top-level object has observed_at (ISO 8601 with an offset) and steps (the list of buckets). An absent Apple Health bucket has no value and is omitted. Send zero only if Apple's daily record explicitly reports zero. Never sum repeated daily snapshots or add iPhone and Watch subtotals.

A response is successful only when status is 200, verified is true, and confirmed matches the number of submitted buckets. A 503 allows a single retry with the identical observation. Keep the sleep upload independent. When the Muse free allowance or source availability is uncertain, skip steps for that run. The existing Monday report does not depend on steps.

Current-day data is a cumulative snapshot. Training shows completed-day averages. Calendar shows the same snapshots, including missing, partial and explicit-zero days. An account owner can correct a recorded day's count from Training & energy on the overview and restore the raw Apple Health number there. The correction changes one field and survives the next sync. Neither a correction nor an update creates a workout.

## Walking energy

For eligible dates, estimate net walking at 0.5 kcal per kilogram per kilometre, using 0.65 metres per step as an assumed step length. The level-walking horizontal term in the [ACSM walking equation](https://bmjopensem.bmj.com/content/bmjosem/suppl/2021/06/08/7.2.e001106.DC1/bmjsem-2021-001106supp001_data_supplement.pdf) is the basis for the energy coefficient. Speed, stride, terrain and device coverage can change actual energy.

The calculator first reserves 5,000 steps for activity already in the formula baseline, plus 100 steps per logged minute of strength training or cycling. It caps remaining eligible steps at 10,000. With only all-day totals, a basketball, run, manual walk, incline, treadmill, or unclassified workout suppresses the separate walking estimate for that day. Missing or historical partial days add no walking. Today's estimate uses the steps already captured and does not predict additional steps. A dated weigh-in is preferred, with profile weight as a fallback.

The extra estimate flows into accumulated burn, projected burn, estimated calorie balance and dynamic intake. Historical confirmed intake targets stay saved. Existing TDEE calibrations already absorb walking. A new user-confirmed calibration separates the walking estimate only when both windows have complete step snapshots and an eligible estimate or an explicit zero on every date. A day suppressed for possible overlap is unknown. With missing or overlapping estimates, walking stays inside the measured baseline. Older accepted calibrations retain their existing accounting.

The update reads existing account snapshots. It does not call Muse, change the 11:00 PT schedule, or expand the connector's daily energy and weekly-report data scopes.

Apple Health supports time-bucketed quantities, but this connector has only verified daily counts. The workout's saved time is a log timestamp, so it cannot establish session overlap. Basketball may be manually logged without a watch, and iPhone steps can still include part of that session. Those days stay on the overlap fallback. Daily counts alone cannot identify actual distance, walking pace, an individual step length or baseline walking energy. The 5,000-step daily reserve, 0.65-metre assumed step length and 100 steps per strength or cycling minute remain fallback parameters until synchronized data can isolate walking.
