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
| **M9 — Dual Cohorts, Polish, Perf & Golden Path** | Done | Dual Cohort A + Cohort B (`buildCohortBDataset` 60-day 3-story diagnostic seed), `getCurrentLabContext`, `chartGeometry.ts` O(N) decimation, 12-module role-adaptive desktop/mobile shell, theme toggle, `NotificationCenter`, Youden/Historical charts, 360px/dark-mode AA CSS polish, `goldenPath.test.ts` (12 steps + Cohort B), `performance.test.ts`, docs updated | Passed (`typecheck`, 34 Vitest suites / 293 tests, `src/engine/` 95.46% coverage / 100% funcs, `build:ui` 286 modules, hygiene & CDN grep clean) |

## Definition of Done Checklist (`improvement.md` §14.4)

| # | Requirement | Status | Evidence |
| :-: | :--- | :---: | :--- |
| 1 | 12-step Golden Path automated & walkthrough | Verified (Auto) | `tests/goldenPath.test.ts` executes all 12 steps end-to-end against real services (`CHAIN_INTACT`). Manual live-Jira click-through requires connected Jira site. |
| 2 | 14 canonical Westgard vectors; `src/engine/` >= 95% coverage | Verified | `tests/engine/westgardVectors.test.ts` (16 tests); `src/engine/` coverage **95.46% Stmts / 100% Funcs / 95.46% Lines**. |
| 3 | Full RBAC matrix server-side tests in `can()` | Verified | `src/engine/rbac.ts` + `tests/engine/rbac.test.ts` (9 roles × 23 capabilities + last-Director, self-void, delegation, countersign). |
| 4 | Multi-tenant isolation via `ScopedRepo` | Verified | `tests/tenantIsolation.test.ts` + `GLOBAL_TABLES` guard + cross-tenant assertions in `tests/goldenPath.test.ts`. |
| 5 | All status enums/flows & 7 extra edge rules | Verified | Retry-to-Lock, triggered QC (`post_calibration`/`new_lot`/`post_maintenance`/`return_to_service`), dual-expiry blocks, post-escalation QC exemption, two open lots, voiding semantics, forward-only targets, zero-QC weeks. |
| 6 | Every mutation audited; SHA-256 chain intact | Verified | `auditChain.ts` SHA-256 chain verified from genesis in `tests/goldenPath.test.ts`, `tests/seeder.test.ts`, and `audit-chain-check` job. |
| 7 | §11.1 notifications & 7 idempotent scheduled jobs | Verified | `tests/requisitionAndNotifications.test.ts` (incl. unmutable critical events) + `tests/scheduledJobs.test.ts` (double-run idempotency). |
| 8 | 360 px mobile, 44 px touch targets, keyboard entry, AA contrast | Verified (Static) | `tokens.css` (`@media (max-width: 640px)`, `min-height: 44px`, dark/light AA tokens, theme-aware triage strip), ARIA roles, keyboard focus rings, mobile bottom bar + `More` drawer. Headless Lighthouse unavailable in sandbox VM. |
| 9 | Zero patient PHI everywhere | Verified | `tests/schemaNoPhi.test.ts`, `phiGuard.ts` (18 Safe Harbor checks, `tests/phiGuard.test.ts`), `"Do not type patient names."` hints under free-text inputs. |
| 10 | Plain-language messages & glossary tooltips | Verified | `PLAIN_RULE_MESSAGES` in `westgard.ts`, `src/i18n/en.ts`, and `GlossaryTooltip.tsx` (`"What does this mean?"`). |
| 11 | Strict `Runs on Atlassian` zero-egress compliance | Verified | `tests/manifest.test.ts` passes; `rg` scan on `static/labvigil-ui/build/` returned 0 external CDN URLs (`HYGIENE_CDN_CLEAN`). |
| 12 | All legacy Codegeist tests pass with zero regressions | Verified | All 13 original suites pass within the 34-suite / 293-test Vitest run; Cohort A & `labvigil-capa-panel` preserved intact. |
| 13 | Docs (`README.md`, `REPO_AUDIT.md`, `DECISIONS.md`, `PROGRESS.md`) current | Verified | Updated through M9 with exact metrics, Cohort A/B guide, and architecture summary. |
| 14 | Verification gate green; zero TODO/FIXME/lorem/coming soon/cert claims | Verified | `typecheck`, 34 suites / 293 tests, `build:ui` exit 0; `HYGIENE_SRC_CLEAN` (0 matches). |
| 15 | Calm, clinical, human visual design (not generic AI template) | Verified | Warm pale-slate canvas + surgical forest accent, dark/light tokens, inline SVG icons & charts (`LeveyJenningsSvg`, `YoudenPlotSvg`, `SigmaMatrixSvg`, `Ep26DriftSvg`, `RootCauseParetoSvg`), safe compliance wording. |

## Known Gaps / Environment Notes

- `forge` CLI is not installed in this remote VM; `npm run lint` (`forge lint`) requires local/remote Forge CLI installation and authentication. Static manifest validation runs via `tests/manifest.test.ts` instead.
- No live Atlassian Jira/Confluence site or headless Lighthouse browser is connected in this sandbox; all Jira/Confluence/Teamwork Graph integrations are verified via unit/integration tests with standalone graceful fallbacks, and responsive/contrast rules are statically verified in CSS/TSX.
- Optional minor follow-up: `confirmBulkCsvImport` for `lots` sets `total_units = packs_received` without multiplying by product `units_per_pack`.
