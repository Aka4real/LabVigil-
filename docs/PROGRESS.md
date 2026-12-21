# LabVigil Improvement Progress (`docs/PROGRESS.md`)

**Branch:** `feat/labvigil-qms-improvement`
**Source Spec:** `improvement.md`

| Milestone | Status | Summary | Verification Gate |
| :--- | :--- | :--- | :--- |
| **M0 — Foundation & Repo Audit** | Done | Audit docs, `ScopedRepo` skeleton, `tokens.css` light/dark & responsive base, `i18n/en.ts`, `GlossaryTooltip`, guardrail tests (`schemaNoPhi`, `engine/purity`, `manifest`) | Passed (`typecheck`, 16 Vitest suites / 216 tests, `build:ui`; `forge lint` CLI absent — covered by `tests/manifest.test.ts`) |
| **M1 — Multi-Tenancy, Onboarding & Unified RBAC** | Done | `src/engine/rbac.ts`, migrations `v013a–f` + `v016a–l`, `ScopedRepo`, `pinCrypto.ts`, `onboardingService.ts`, Platform Console, 10-step Wizard, People & Settings UI, cross-lab & RBAC matrix tests | Passed (`typecheck`, 18 Vitest suites / 232 tests, `build:ui`) |
| **M2 — Equipment, Panels, Assays & CSV Import** | Done | Migrations `v014a–e` + `v015a–d`, `catalogService.ts`, Selectra/AutoBio starter presets, `is_calculated` filtering, end-to-end bulk CSV import modal, Setup UI, `GLOBAL_TABLES` guard, `labs` SQL fix | Passed (`typecheck`, 19 Vitest suites / 236 tests, `build:ui`) |
| **M3 — Batch Inventory, Ledger & 20-pt Limit Wizard** | Done | `inventoryBurnRate.ts`, `stats.ts`, migrations `v017a–c` + `v018a–b`, `inventoryService.ts`, patient-tally sync, Stock UI, CSV products/lots/qc_targets persistence, Limit Wizard resolvers | Passed (`typecheck`, 22 Vitest suites / 244 tests, `build:ui`) |
| **M4 — Westgard 14 Vectors & Daily QC Bench** | Done | Upgraded `westgard.ts` (`evaluateRun`, dual-stream, `7T`, plain messages), migrations `v021a–b`, `dailyQcService.ts` (Retry-to-Lock, idempotency, lot eligibility, cal gate, back-date >12h guard, >5 SD outlier confirm, self-void ban), `TodayBenchView`, `FastPanelEntryDrawer`, upgraded `LeveyJenningsSvg` | Passed (`typecheck`, 24 Vitest suites / 268 tests, `src/engine/` 95.1% coverage, `build:ui`) |
| **M5 — Calibration & Root-Cause Investigator** | Done | `investigator.ts` (17 `SUSPECT_RULES`), migrations `v020a–b`, `calibrationService.ts`, triggered QC hooks (`post_calibration`, `new_lot`, `post_maintenance`, `return_to_service`), `CalibrationsView`, `FailureInvestigatorPanel`, `YoudenPlotSvg`, `HistoricalComparisonPanel` | Passed (`typecheck`, 26 Vitest suites / 275 tests, `src/engine/` 95.41% coverage, `build:ui`) |
| **M6 — Unified Tickets, CAPA & Rovo/MCP Expansion** | Done | Migrations `v022a–d`, `ticketService.ts` (round-robin, 60-min SLA hops, 6-cat checklist, post-escalation QC, patient-impact, critical lock, self-closure flag), 4 new read-only Rovo/MCP actions + skills + `manifest.yml`, `TicketsWorkbenchView`, `CapaPanelView` safety hints | Passed (`typecheck`, 28 Vitest suites / 281 tests, `build:ui`) |
| **M7 — Weekly Review, Dashboard & 12 Reports + ZIP** | Done | Migrations `v023a–c`, `weeklyReviewService.ts` (zero-QC week, section-open gate, PIN + SHA-256 lock, amendments, KPIs, 12 reports), `zipBuilder.ts`, `reportExporter.ts`, `RootCauseParetoSvg`, `WeeklyReviewsView`, `DirectorDashboardView`, upgraded `AuditEvidenceView` | Passed (`typecheck`, 30 Vitest suites / 285 tests, `build:ui`) |
| **M8 — Requisitions, Notifications & 7 Jobs** | Done | Migrations `v019` + `v024` (48 tables total), `requisitionService.ts`, `notificationService.ts` (unmutable critical events + zero-egress adapters), `jobRunner.ts` (7 idempotent jobs), `manifest.yml` triggers, `NotificationCenter`, Requisitions tab, Scheduled Job Health panel | Passed (`typecheck`, 32 Vitest suites / 288 tests, `build:ui`) |
| **M9 — Dual Cohorts, Polish, Perf & Golden Path** | In Progress | Cohort A + Cohort B 60-day seed, full 12-module role-adaptive nav + 360px/AA polish, `goldenPath.test.ts` (12 steps), `performance.test.ts`, 15-item DoD check | Pending |

## Known Gaps / Environment Notes

- `forge` CLI is not installed in this remote VM; `npm run lint` (`forge lint`) requires local/remote Forge CLI installation and authentication. Static manifest validation runs via `tests/manifest.test.ts` instead.
- No live Atlassian Jira/Confluence site is connected in this sandbox; all Jira/Confluence/Teamwork Graph integrations are verified via unit/integration tests and preserve standalone graceful fallbacks.
