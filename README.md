# LabVigil — Clinical Laboratory Quality Intelligence & Closed-Loop CAPA Platform

**LabVigil** is a clinical diagnostic laboratory quality management system (QMS) and closed-loop CAPA governance platform built for **Atlassian Forge** (`Runs on Atlassian`, zero external egress), integrating **Jira Cloud**, **Confluence Cloud**, **Atlassian Teamwork Graph**, and **Rovo AI** (`rovo:agent`, `rovo:skill`, `rovo:mcp`).

*Designed to support ISO 15189-style record keeping and review.* (Zero patient PHI everywhere; does not claim regulatory certification.)

---

## Architecture Overview (M0–M9 Complete)

LabVigil enforces strict decoupling between portable clinical/regulatory logic and Atlassian Forge runtime infrastructure:

```text
LabVigil/
├── src/
│   ├── engine/                 # Pure Clinical Engine (ZERO @forge/*, React, DOM, or DB imports; 95.46% coverage)
│   │   ├── types.ts            # Canonical domain contracts (QC, Sigma, EP26, RCV, PT, Competency, CAPA)
│   │   ├── westgard.ts         # 14 canonical Westgard vectors, dual-stream 4-1s/10x, 7T trend, plain-language messages
│   │   ├── rbac.ts             # 9 preset roles × 23 capabilities, last-Director, self-void, bench scope & delegations
│   │   ├── stats.ts            # Summary stats & 20-point establishLimits() wizard
│   │   ├── inventoryBurnRate.ts# Dual-expiry, >80% onboard stability warning, 14-day burn rate
│   │   ├── investigator.ts     # 17 weighted SUSPECT_RULES signals & 4-FK root-cause triangulation
│   │   ├── sigma.ts            # Quality Goal Packs (CLIA_2025, CAP_NGSP, CUSTOM_EFLM) + QGI triage
│   │   ├── phiGuard.ts         # HIPAA 18 Safe Harbor blocker + untrustedDataOnly Rovo wrapper
│   │   ├── csvParser.ts        # Strict schema + Zero-PHI CSV batch IQC validator
│   │   ├── clia2025Rulebook.ts # CMS-3355-F (29 new, 5 removed w/ 6-mo alt checks, 100% Blood Bank)
│   │   ├── ep26Drift.ts        # CLSI EP26-Ed2 pairwise & compounded multi-lot drift + coag exemption
│   │   ├── rcvLookback.ts      # 95% Symmetric & Asymmetric Log-Normal RCV + 42 CFR 493.1291(k)
│   │   ├── competency.ts       # CLIA 6-element (5 for PPM), Year-1 cadences, QSO-25-10-CLIA, ISO Annex A & cold-chain
│   │   ├── capaGate.ts         # Deterministic 5-Point Jira CAPA Release Gate
│   │   └── auditChain.ts       # Canonical sorted-key JSON SHA-256 hash chain verifier
│   ├── storage/
│   │   ├── migrations.ts       # Additive TiDB-compliant schema v001–v024 (48 tables, single-statement DDL, no FKs)
│   │   ├── repo.ts             # Single-statement parameterized SQL + optimistic locking
│   │   └── scopedRepo.ts       # Mandatory tenant-scoped data guard (lab_id injection, RBAC, audit ledger)
│   ├── services/
│   │   ├── onboardingService.ts# Multi-tenant labs, Platform Console, 10-step wizard, personnel, delegations, scrypt PIN
│   │   ├── catalogService.ts   # Instruments, slots, Selectra ProM / AutoBio A2000 presets, calculated analytes, CSV import
│   │   ├── inventoryService.ts # Products vs lots, quarantine->released->in_use, derived SUM(stock_ledger), 20-pt limits
│   │   ├── dailyQcService.ts   # Morning QC board, Retry-to-Lock, client_request_id idempotency, voiding, triggered events
│   │   ├── calibrationService.ts# Calibrations, countersign, auto-triggered QC, failure investigation orchestration
│   │   ├── ticketService.ts    # Unified tickets, 60-min SLA hops, 6-cat checklist, post-escalation QC, critical lock
│   │   ├── weeklyReviewService.ts# Zero-QC weeks, section-open gate, PIN + SHA-256 lock, amendments, KPIs, 12 reports
│   │   ├── requisitionService.ts# Requisition pipeline (draft->received) & Receive Into Inventory prefill
│   │   ├── notificationService.ts# Zero-egress NotificationChannel adapters & unmutable critical alerts
│   │   ├── jobRunner.ts        # 7 idempotent Forge scheduledTrigger jobs (fiveMinute, hour, day)
│   │   ├── qcWorkflow.ts       # Core IQC, EP26, CAPA, PT, Env, Competency orchestration
│   │   ├── seeder.ts           # Dual deterministic seed cohorts (COHORT_A + COHORT_B 60-day diagnostic)
│   │   ├── jiraClient.ts       # Dynamic createmeta discovery + bulkfetch Jira Cloud REST v3 client
│   │   ├── confluenceClient.ts # Confluence Cloud v2 Storage XHTML publisher with graceful fallback
│   │   ├── evidencePack.ts     # Zero-PHI CAPA Evidence Pack generator (Markdown, XHTML, Canonical JSON)
│   │   ├── twgClient.ts        # Atlassian Teamwork Graph dual queries w/ Jira fallback
│   │   └── rovoRouter.ts       # 10 read-only Rovo QA Director / MCP action handlers (untrustedDataOnly wrapper)
│   └── index.ts                # Forge UI resolvers, workflow validator, lifecycle triggers, async worker
├── static/labvigil-ui/         # React + TypeScript Custom UI (Vite, zero external CDNs, 12-module role-adaptive shell)
│   └── src/utils/
│       ├── chartGeometry.ts    # Pure O(N) Levey-Jennings geometry + decimation (> 250 pts)
│       ├── zipBuilder.ts       # Zero-dependency client-side PKZIP builder (CRC-32)
│       └── reportExporter.ts   # 12 downloadable reports (CSV/JSON) + Inspection Pack ZIP
├── skills/                     # Rovo in-app skills (qc-capa-triage, clia-pt-audit)
├── agent-skills/labvigil-mcp/  # External MCP companion skill
├── docs/                       # REPO_AUDIT.md, DECISIONS.md, PROGRESS.md
└── tests/                      # 34 Vitest suites / 293 tests (incl. 12-step Golden Path & perf benchmarks)
```

---

## Core Capabilities

1. **Multi-Tenancy, Onboarding & Unified RBAC (`v013` + `v016`):** Platform Console, 10-step Onboarding Wizard, Jira User Picker invites, 9 preset roles × 23 capabilities, bench scoping, time-bounded delegations, salted `scrypt` Lab Sign-Off PINs (5-attempt / 15-min lockout), and mandatory `ScopedRepo(labId, actor)`.
2. **Equipment, Panels, Starter Presets & Bulk CSV (`v014` + `v015`):** Selectra ProM (`LFT`, `FLP`, `RFT`) and AutoBio AutoLumo A2000 (`THYROID`, `MARKERS`) templates with calculated analytes skipped from QC, plus previewed row-error CSV import.
3. **Batch Inventory, Stock Ledger & Requisitions (`v017`–`v019`):** Product vs lot lifecycle (`quarantine → released → in_use`), dual expiry, `> 80%` onboard stability warnings, append-only `stock_ledger` with derived `SUM(delta_units)` idempotency, patient test tally, and requisition pipeline with prefilled `"Receive Into Inventory"`.
4. **Westgard 14 Vectors & Daily QC Bench (`v021`):** Exact 6-decimal math, dual-stream `4-1s`/`10x`, optional `7T` trend, Retry-to-Lock with 7 corrective action codes, `client_request_id` idempotency, back-date `> 12h` guard, `> 5 SD` outlier confirm, non-self voiding, and memoized inline SVG charts (`LeveyJenningsSvg`, `YoudenPlotSvg`, `SigmaMatrixSvg`, `Ep26DriftSvg`, `HistoricalComparisonPanel`, `RootCauseParetoSvg`).
5. **Calibration Management & Root-Cause Investigator (`v020`):** Automatic triggered QC (`post_calibration`, `new_lot`, `post_maintenance`, `return_to_service`), calibration countersign, and pure 17-signal weighted `"Why Did It Fail?"` investigator.
6. **Unified Tickets, CAPA Release Gate & Rovo/MCP (`v022`):** Round-robin assignment, 60-min SLA escalation hops, 6-category troubleshooting checklist, post-escalation QC exempt from `max_retries`, critical approval lock, 5-point Jira workflow validator, Confluence Evidence Packs, Teamwork Graph ownership, and 10 read-only Rovo/MCP tools (4 added in M6: `get-calibration-status`, `get-inventory-burnrate`, `inspect-failure-suspects`, `get-weekly-review-status`).
7. **Weekly Director Review, Dashboard & 12 Reports + ZIP (`v023`):** Zero-QC weeks, section-open tracking gate, exact attestation + PIN + SHA-256 `snapshot_hash` lock, immutable amendments, Director KPI/Pareto dashboard, 12 downloadable reports, and client-side Inspection Pack `.zip` export.
8. **Notifications & 7 Idempotent Scheduled Jobs (`v024`):** Zero-egress `NotificationChannel` adapters (`InApp`, `Jira`, `Confluence`), unmutable critical events, Scheduled Job Health panel, and `fiveMinute` / `hour` / `day` Forge triggers.
9. **Bench-Ready Accessible UI:** Light/dark theme toggle, desktop left sidebar + `<= 960 px` / `360 px` mobile bottom tab bar (`More` drawer), `>= 44 px` touch targets, `"What does this mean?"` glossary tooltips, and `"Do not type patient names."` under free-text inputs.

---

## Dual Deterministic Seed Cohorts

Select either cohort from the onboarding screen or top-right **Dataset** menu:
- **Cohort A (`COHORT_A` — Default, Codegeist Accreditation):** 8 central/POCT assays (`HBA1C` Run 9 `1_2s` warning ready for live Run 10 `2_2s` rejection), 4-lot EP26 `+5.86%` drift, 18 RCV lookback accessions, `FRIDGE-CHEM-02` excursion, CMS-3355-F PT streaks, and 4 staff competency profiles.
- **Cohort B (`COHORT_B` — Selectra ProM + AutoBio 60-Day Diagnostic):** *Demo Diagnostics Lab* with all 8 staff roles, 11 routine QC assays + 3 calculated analytes excluded, 60 days of deterministic QC history embedding 3 planted diagnostic stories (`ALT`/`AST` **Reagent** shift, `ALP`/`TBIL`/`ALB` **Control material** L2 35-day open vial deterioration, `CHOL` failed **Calibration**), 1 lot at `8%` remaining, 1 lot expiring in `12 days`, 1 signed + 1 pending weekly review, and 1 open escalation ticket.

---

## Development & Verification Commands

```bash
# 1. Install dependencies (root + Custom UI)
npm install
npm --prefix static/labvigil-ui install

# 2. Strict TypeScript check
npm run typecheck

# 3. Run full Vitest suite (34 suites / 293 tests)
npm test

# 4. Pure clinical engine coverage (>= 95%)
npx vitest run --coverage --coverage.include="src/engine/**"

# 5. Build Custom UI production bundle (zero external URLs/CDNs)
npm run build:ui

# 6. Validate Forge manifest & deploy (requires Forge CLI installed & authenticated)
npm run lint
forge deploy
```

> **Environment Note:** In headless CI/VM environments without the `forge` CLI installed, `tests/manifest.test.ts` provides static YAML, zero-egress, and handler/action/MCP validation supplementing `forge lint`.


---

## Included Deterministic Demo Cohort

Seeding populates an accreditation-ready clinical scenario without any patient identifiers:

- **7 Central Lab Assays (`HBA1C`, `HGB`, `GLU`, `K`, `NA`, `AST`, `INR`) + `POCT-ICU-04`**:
  - `HBA1C` seeded through Runs 1–9 cleanly up to a Run 9 `1_2s` warning — enter Run 10 (`L1=6.24, L2=9.72`) to trigger live `2_2s` systematic rejection, `OUT_OF_CONTROL` anti-repeat lock, and auto-linked Jira CAPA creation.
- **4-Lot EP26 Cumulative Drift Sequence (`LOT-HBA1C-01` → `LOT-HBA1C-04`)**: `+5.86%` compounded positive drift aligned cleanly with HbA1c QC upward bias.
- **18 Opaque Lookback Accessions** (`ACC-2026-0412` flagged for `CORRECTED_REPORT_REQUIRED` RCV breach), **`FRIDGE-CHEM-02` Cold-Chain Excursion**, **CMS-3355-F PT History**, **4 CLIA Competency Profiles** (including `STF-MLS-02` overdue hold ready for remediation), and **12 Genesis-Chained SHA-256 Audit Ledger Entries**.