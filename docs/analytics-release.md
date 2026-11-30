# Analytics release

1. Nutrition charts share the calendar calculation. Recorded intake and complete-day target evaluation have distinct denominators. Saved daily targets take priority over estimates. Rankings use only logged foods, with known nutrition for nutrient totals.

2. Sleep timing uses Pacific clock time, while elapsed minutes use source timestamps. Stage, heart rate, and HRV charts keep missing values separate and require three earlier samples for a baseline.

3. Progress uses aligned Monday weeks for estimated calorie balance and measured weight, excluding today's partial day. Optional waist and body-fat readings are saved with their measured source. The demo supplies separate fictional readings and never uses weight to derive them.

4. Training groups recorded session durations by activity category, while frequency counts distinct active dates. The existing muscle-distribution section has week, seven-day and 30-day views. Consecutive strength dates and vigorous basketball inform the short recovery suggestion, independently of the saved rotation.

Both builds, TypeScript and all 69 tests passed. Desktop and 390 px phone checks covered chart selection, shared weekly selection, midnight timing, dark mode, body-measurement CRUD and the overview recommendation. Portfolio screenshots use only fictional demo data.
