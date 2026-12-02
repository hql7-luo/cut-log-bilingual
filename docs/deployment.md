# DayBaseline deployment and maintenance

## Public demo

1. Install dependencies with Node.js 22 or later. Run `npm run check` and `npm test`.
2. Run `npm run build:demo` and open `demo.html`. Verify the overview, sleep, and training pages at both desktop and phone widths.
3. For the portfolio deployment, publish the single file as `demos/daybaseline/index.html` in the portfolio repository. The former demo path redirects to the current route.

The demo starts in English with fictional records. All demo entries stay in the visitor's browser. For another Next.js public deployment, set `NEXT_PUBLIC_DAYBASELINE_DEMO=1`. This repository's `vercel.json` uses that flag in its build command.

[Public demo](https://hql7-luo.github.io/demos/daybaseline/) · [Portfolio case study](https://hql7-luo.github.io/projects/daybaseline.html) · [Source repository](https://github.com/hql7-luo/daybaseline)

## Optional private deployment

1. Apply `supabase/schema.sql` in your own Supabase project and configure the sign-in redirect URLs.
2. Use a separate deployment with the standard `npm run build` command and the configuration in [.env.example](../.env.example). Supply your own Supabase URL and publishable key. Reserve the demo build command for public deployments.
3. For external record logging, apply `supabase/agent.sql` and enable `FITNESS_AGENT_ENABLED=1` on the private deployment. For sleep import, also apply `supabase/sleep.sql` and follow the sleep guide. Each connector uses a scoped credential.

For an existing deployment, apply the updated record constraint and writer in `supabase/schema.sql` before enabling meal combination and health event writes. Existing backup version 3 accepts both types. Keep existing databases, connector credentials, and scheduled jobs in place when publishing a new demo or editing portfolio documentation.

[Food and workout API](agent-api.md) · [Muse sleep integration](sleep-sync.md)

## Maintenance

- Use the sleep page to check when the website received a batch, when the source was read, the latest wake date, and 7- and 30-day coverage.
- Export a CSV from Settings when needed and keep personal exports in a controlled location.
- Review free-tier usage before changing the cadence of scheduled imports. Reduce the cadence if quotas are reached.
- Use fictional records to test releases, including incomplete food days, set-level workout entry, historical dates, and missing sleep nights.
