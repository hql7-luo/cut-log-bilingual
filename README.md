# DayBaseline

DayBaseline is a personal health and fitness analytics platform. It brings nutrition, sleep, strength training, and weight together so a daily log can inform longer-term decisions.

[Live demo](https://hql7-luo.github.io/demos/daybaseline/) · [Portfolio case study](https://hql7-luo.github.io/projects/daybaseline.html) · [Deployment guide](docs/deployment.md)

## Features

| Area | What it does |
| --- | --- |
| Daily overview | Review sleep, nutrition, weight, and the day's workouts. Browse earlier dates and check the evidence behind suggestions. |
| Nutrition | Enter meals in natural language or by hand, review portions and nutrition, and reuse saved foods. Mark a complete day to compare intake with estimated expenditure. |
| Sleep | Browse duration, estimated stages, timing, and 7- and 30-day trends. An optional private deployment can import authorized Apple Health summaries through Muse. |
| Training | Log a workout in seconds or record individual sets. Copy recent work, switch between lb and kg, and review personal records, load, reps, volume, and frequency. |
| Progress | Review weight trends, filter history in the calendar, and export records to CSV. |
| Health insights | Compare the records available for 1, 7, and 30 days. Each suggestion includes the underlying period and coverage. |

The public demo opens in English with fictional records. Work you enter in the demo stays in your browser. Use Settings to clear the sample records and try an empty journal. Calorie burn and sleep stages are estimates.

## Run locally

Use Node.js 22 or later.

```sh
npm install
npm run dev
```

Open [localhost:3000](http://localhost:3000/) for the browser app. Run `npm run build:demo` to build the self-contained `demo.html`.

## Verify changes

```sh
npm run check
npm test
npm run build
```

App code lives in `src/`. The optional private Supabase deployment uses the migrations in `supabase/`. [.env.example](.env.example) documents configuration fields. Keep real deployment settings and connector credentials in their respective private environments.

[Deployment and maintenance](docs/deployment.md) · [Muse sleep integration](docs/sleep-sync.md) · [Food and workout API](docs/agent-api.md)
