# LabVigil — Unified Master Improvement Specification (`improvement.md`)

> **Document Purpose:** Single, self-contained, execution-ready master engineering blueprint fusing the strongest ideas from **Agent 1** (8-module QMS & intelligence vision), **Agent 2** (ISO 15189 structural upgrades, onboard stability, 4-FK triangulation, patient-count reconciliation, Youden & Sigma analytics), and **Agent 3** (deterministic `qc_events`, 14 Westgard test vectors, weighted suspect scoring, limit-establishment wizard, section-open sign-off, 60-day diagnostic seed, and 12-step Golden Path) directly onto the **existing Atlassian Forge LabVigil repository** (`github.com/Aka4real/LabVigil-`).
>
> **How to Use:** Attach this file directly to your coding agent(s). Start with **Section 15** (Hybrid Multi-Agent Workstreams & M0–M9 Milestone Gates) and paste the matching kickoff prompt from **Section 16**.

- **Product:** **LabVigil** — Clinical Laboratory Quality Management, Intelligence & Closed-Loop CAPA Platform
- **Primary Operational Workflow:** Internal Quality Control (IQC) with Chemical Pathology as the initial flagship department; multi-department extensible
- **Target Architecture:** In-place upgrade of existing **Atlassian Forge** application (`Runs on Atlassian`, `$0.00/month` runtime posture, **zero external egress**)
- **Core Separation:** Pure TypeScript clinical engine (`src/engine/`, zero `@forge/*` imports) decoupled from Forge SQL/TiDB storage, Jira, Confluence, Teamwork Graph, Rovo/MCP, and Vite + React Custom UI
- **Date:** December 21, 2026
- **Status:** Ready for immediate M0 execution

---

## 1. Mission, Agent Operating Rules & Existing Repository Baseline

### 1.1 Mission

Evolve LabVigil from a high-functioning clinical QC & accreditation Forge app into a **complete, end-to-end Laboratory Quality Management and Intelligence Platform** where:

1. A multi-tenant laboratory is onboarded with its departments, personnel hierarchy, customizable capabilities, and bench/instrument scopes.
2. Every instrument (`Selectra ProM / Pro S`, `AutoBio AutoLumo A2000`, and custom equipment), test panel (`LFT`, `FLP`, `RFT/E/U/Cr`), individual measurable assay (excluding `is_calculated` parameters from QC), and starter preset is configured cleanly.
3. Every reagent, control material, calibrator, consumable, and supply is tracked at the **batch/lot level** with separate shelf expiry vs. opened on-board stability, append-only stock movement ledger, End-of-Shift patient-test tally reconciliation (zero patient data), proactive burn-rate alerts, and closed-loop requisitioning.
4. Daily QC answers four questions instantly (*What needs to be done today? Is anything failing? Is any equipment or material at risk? Does management need to approve anything?*) and guides the scientist through **failure → controlled corrective-action retry → automatic escalation → evidence-based root-cause investigation → CAPA & patient-impact review → verification → weekly Director cryptographic sign-off**.
5. LabVigil stays **100% honest, deterministic, zero-PHI, and operational even when Jira/Confluence APIs are unavailable**, while taking full native advantage of Jira workflow gates, Confluence SOP/Evidence Packs, Teamwork Graph ownership, and Rovo/MCP AI read-only triage.

### 1.2 Verified Existing Repository Baseline (`Aka4real/LabVigil-`)

Agents **must inspect and build upon** the existing codebase rather than replacing working functionality or introducing a conflicting stack (Next.js/Supabase/monorepo):

| Layer | Exact Verified Location & Contents | Keep / Extend Rule |
| :--- | :--- | :--- |
| **Forge Runtime** | `manifest.yml` — `nodejs24.x` (`512 MB`), `Runs on Atlassian` (zero external egress), app ID `ari:cloud:ecosystem::app/bbd73096-370e-44db-8390-b80fa34f5977` | **Preserve & Extend** (add scheduled triggers + new read-only Rovo/MCP actions; keep zero egress) |
| **Root Packages** | `package.json` — `@forge/api ^8.5.1`, `@forge/events ^3.0.11`, `@forge/kvs ^2.1.3`, `@forge/resolver ^2.0.2`, `@forge/sql ^4.0.11`, `typescript ^5.8.2`, `vitest ^3.0.8` | **Preserve** (avoid npm workspace monorepo to prevent Forge bundler symlink bugs) |
| **Custom UI** | `static/labvigil-ui/package.json` — Vite `^6.2.0`, React `^18.3.1`, `react-dom ^18.3.1`, `@forge/bridge ^7.4.0`, `base: './'`, zero external CDNs | **Preserve & Extend** (no external CDN fonts/scripts; local inline React SVG charts) |
| **Forge Modules** | `sql` (`main`, `engine: mysql`/TiDB), `jira:globalPage` (`labvigil-console`), `jira:issuePanel` (`labvigil-capa-panel`), `jira:workflowValidator` (`labvigil-capa-release-gate`), `trigger` (`installed/upgraded`, `jira:updated:issue`), `scheduledTrigger` (`labvigil-schema-watchdog`, hourly), `consumer` (`labvigil-async-consumer`, `timeoutSeconds: 900`), `rovo:agent` (`labvigil-qa-director`), `rovo:skill` (`qc-capa-triage`, `clia-pt-audit`), `rovo:mcp` (`labvigil-mcp`, 6 read-only tools), 8 `action` handlers | **Preserve & Extend** (add `fiveMinute` + `day` scheduled triggers & 4 new read-only Rovo/MCP actions) |
| **Pure Core Engine (`src/engine/`)** | **Zero `@forge/*` imports** — 10 logic modules + contracts: `types.ts`, `westgard.ts`, `sigma.ts`, `ep26Drift.ts`, `rcvLookback.ts`, `phiGuard.ts`, `clia2025Rulebook.ts`, `competency.ts`, `capaGate.ts`, `csvParser.ts`, `auditChain.ts` | **Preserve 100% & Extend** (add `stats.ts`, `investigator.ts`, `rbac.ts`, `inventoryBurnRate.ts`; upgrade `westgard.ts` & `types.ts`) |
| **Forge SQL Schema (`src/storage/migrations.ts`)** | 12 existing TiDB tables (`v001`–`v012`): `lab_assays`, `qc_control_lots`, `qc_control_limit_versions`, `qc_runs`, `reagent_lots`, `reagent_ltlv_studies`, `pt_events`, `env_sensors_logs`, `staff_competencies`, `capa_records`, `capa_lookback_specimens`, `audit_ledger` | **Preserve Intact** + add strictly additive migrations `v013`–`v024` (Section 12) |
| **SQL Repository** | `src/storage/repo.ts` — single-statement assertion (`assertSingleStatementSql`), UTC MySQL datetime helpers, parameterized queries, optimistic locking | **Wrap with `ScopedRepo(labId, actor)`** enforcing mandatory `lab_id` scoping & `can()` checks |
| **Backend Services (`src/services/`)** | `qcWorkflow.ts`, `seeder.ts`, `jiraClient.ts`, `confluenceClient.ts`, `evidencePack.ts`, `twgClient.ts`, `rovoRouter.ts` | **Preserve & Extend** (add `onboardingService.ts`, `inventoryService.ts`, `calibrationService.ts`, `ticketService.ts`, `weeklyReviewService.ts`, `notificationService.ts`, `jobRunner.ts`) |
| **Custom UI Views & Components** | `static/labvigil-ui/src/views/`: `OverviewIqcView.tsx`, `ReagentLotsEp26View.tsx`, `CapaHubView.tsx`, `CapaPanelView.tsx`, `AccreditationReadinessView.tsx`, `AuditEvidenceView.tsx`; SVG components: `LeveyJenningsSvg.tsx`, `SigmaMatrixSvg.tsx`, `Ep26DriftSvg.tsx`, `CsvImportModal.tsx`, `RovoLaunchButton.tsx`, `StatusBadge.tsx`, `Icons.tsx`; palette & rules: `tokens.css`, `design/frontend-design.md` | **Preserve Working Flows & Expand** into the bench-ready QMS navigation (Section 13) |
| **Existing Tests (`tests/`)** | `westgard.test.ts`, `sigma.test.ts`, `ep26Drift.test.ts`, `rcvLookback.test.ts`, `phiGuard.test.ts`, `compliance.test.ts`, `versioning.test.ts`, `migrations.test.ts`, `repo.test.ts`, `seeder.test.ts`, `services.test.ts`, `jiraClient.test.ts`, `uiHelpers.test.ts` | **Keep 100% Green** + add matrix, tenant isolation, no-PHI schema, 14-vector Westgard, investigator, burn-rate, and Golden Path tests |

### 1.3 Hard Agent Operating Rules (Non-Negotiable)

1. **Audit first:** Before editing any code, inspect the repository and write a concise half-page baseline audit to `docs/REPO_AUDIT.md`.
2. **Persistent tracking files:** Maintain two living documents updated at the end of every milestone:
   - `docs/DECISIONS.md` — table of `(date, decision, reason)`. Where this spec is silent, pick the simplest safe behavior and log it here. Stop to ask the user **only** when a choice is destructive or irreversible.
   - `docs/PROGRESS.md` — `(done, verified, next, known gaps)` updated strictly after each milestone acceptance gate passes.
3. **Zero regressions on existing capabilities:** Preserve all existing working clinical/regulatory modules (`westgard.ts`, `sigma.ts`, `ep26Drift.ts`, `rcvLookback.ts`, `phiGuard.ts`, `clia2025Rulebook.ts`, `competency.ts`, `capaGate.ts`, `csvParser.ts`, `auditChain.ts`), Jira CAPA release gate, Confluence Evidence Packs, Teamwork Graph ownership/fallback, Rovo agent/skills, and read-only MCP tools.
4. **Pure clinical engine boundary:** `src/engine/` **must have zero `@forge/*`, UI, React, or database imports**. Write and pass unit tests (including all 14 canonical Westgard vectors) **before** building dependent QC screens.
5. **Strict Forge SQL (TiDB) rules:**
   - Exactly **one SQL statement per `.execute()` call** (validated by `assertSingleStatementSql`).
   - **No `FOREIGN KEY` constraints** (TiDB / Forge SQL restriction).
   - **No multi-statement SQL transactions** (use optimistic locking `version INT`, unique idempotency keys, single multi-row `INSERT` batches, and append-only ledgers with derived `SUM(delta_units)` balances).
   - **`VARCHAR(36)` UUID primary keys** (never `BIGINT AUTO_INCREMENT`).
   - **Idempotent DDL migrations** executed via `migrationRunner` in `async-worker-fn` (`timeoutSeconds: 900`) guarded by KVS schema markers.
6. **No hard deletes anywhere:** Laboratory records are never deleted from normal workflows. Corrections use append-only **voiding with a mandatory reason** or **versioned superseding records**. Every mutation writes an append-only row into the SHA-256 hash-chained `audit_ledger`.
7. **Strict `Runs on Atlassian` zero-egress posture:** Do **not** add external fetch permissions, external databases (Supabase/Postgres), external SMTP/Resend APIs, external CDNs, `@forge/llm`, or Forge Containers. All notifications use in-app + Jira + Confluence behind an abstract `NotificationChannel` interface.
8. **Zero placeholders or false claims:** No lorem ipsum, no hardcoded demo values substituting for database queries, no dead buttons/filters/navigation links, no "coming soon" labels, no claiming direct Selectra/AutoBio instrument connectivity exists, and **never** claiming `"CLIA Certified"`, `"FDA Cleared"`, or `"ISO 15189 Certified"`. Use exact safe wording: *"Designed to support ISO 15189-style record keeping and review."*
9. **Mandatory milestone verification gate:** Run all four commands and fix every failure before advancing to the next milestone:
   ```bash
   npm run typecheck && npm test && npm run build:ui && npm run lint
   ```
   (If `forge lint` requires remote CLI auth in a local sandbox, run the first three plus static manifest YAML validation and explicitly note the auth requirement in `docs/PROGRESS.md`.)

---

## 2. Unified Product Vision, Principles, Multi-Agent Reconciliation & Scope Guardrails

### 2.1 Core Vision & Promise

> **Core Promise:** When a quality control result goes out of range, LabVigil understands the entire chain of equipment, assay configuration, reagent lot, QC material lot, calibration history, maintenance events, and personnel involved—explains **why it likely failed** as evidence-backed leads (never unsupported verdicts), prevents silent cherry-picking, guides the team through **controlled retry → escalation → investigation → CAPA → verification → weekly Director sign-off**, and keeps inventory burn-rate and replenishment grounded in real laboratory usage.

LabVigil serves two audiences equally:
- **Bench staff (morning operations):** Opens fast, works one-handed on a 360 px phone or keyboard-only on a lab desktop, requires zero extensive software training, and clearly says whether each assay is **Cleared for patient testing** or **Not cleared — do not report patient results**.
- **Quality Managers, Deputy Directors & Directors (oversight & assurance):** Delivers real-time analytical intelligence, cross-assay/cross-lot triangulation, Root-Cause Pareto insights, At-Risk Assays (rising CV / falling Sigma), immutable electronic sign-offs, and one-click Inspection Packs.

### 2.2 Seven Core Product Principles (Agent 1)

1. **Traceability:** Every QC observation links deterministically to its exact equipment, assay configuration, reagent lot, QC material lot, control limit version, calibration context, and performing user.
2. **Accountability:** Every consequential action binds to an authenticated Atlassian `accountId`, role at the time of action, UTC timestamp, and append-only audit entry.
3. **Safety:** A failed QC result must **never** silently turn into a passing result through repeated testing, silent editing, deletion, or Director sign-off.
4. **Simplicity:** Plain language first; every technical term explains itself in one everyday sentence on tap (*"What does this mean?"*).
5. **Intelligence:** Evidence-based, deterministic rule triangulation highlights correlations invisible on paper logs (shared reagent lot, shared control vial stability, failed calibration, analyzer-wide systematic drift, EP26 cumulative drift, cold-chain excursions).
6. **Transparency:** Directors see the full timeline of what happened, who performed each step, why a suspect was ranked, and how resolution was verified.
7. **Scalability:** Multi-tenant, department-agnostic data model ready for future laboratories, departments, external notification channels, and ASTM/HL7 analyzer adapters without redesigning the core.

### 2.3 Four Distinct Operational Statuses (Must Never Be Conflated)

LabVigil **strictly separates** four independent state machines so recordkeeping remains clinically honest:

| Dimension | Exact Enum Values | Fundamental Rule |
| :--- | :--- | :--- |
| **1. Analytical QC Status** (`qc_runs.status`) | `accepted` \| `warning` \| `rejected` \| `blocked_repeat` \| `voided` | Permanent historical analytical verdict. Director sign-off or later passing retries **never** change a failed run into `accepted`. |
| **2. Assay Clearance Status** (`lab_assays.reporting_status` / derived view) | `cleared` (`RELEASED`) \| `not_cleared` (`HOLD_QC_FAILURE`) \| `blocked` \| `due` | Controls whether routine testing may be reported. Requires passing post-intervention recovery QC (and ticket resolution/unlock if escalated). |
| **3. Investigation / CAPA Status** (`tickets.status`) | `open` \| `acknowledged` \| `investigating` \| `resolved` \| `closed` \| `reopened` | Tracks troubleshooting, root cause, CAPA, patient-impact review, and verification separately from QC run verdicts. |
| **4. Management Review Status** (`weekly_reviews.status`) | `open` \| `pending_review` \| `under_review` \| `returned` \| `signed` \| `signed_with_exceptions` | Tracks weekly oversight sign-off. Signing a review containing a failed run acknowledges governance oversight without erasing the failure. |

### 2.4 Multi-Agent Strength Reconciliation Matrix

Every valuable concept from Agent 1, Agent 2, Agent 3, and the existing repository is preserved without dilution:

| Capability Area | Agent 1 Contribution | Agent 2 Contribution | Agent 3 Contribution | Existing Repo Strength | Unified Spec Decision |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Product Architecture** | 8 connected QMS modules; keep Forge/Jira/Confluence/Rovo; core works even if Jira is down | Role-centric workflow screens (not raw CRUD tables) | Pure `qc-engine` package; milestone-gated build | Pure `src/engine/`, Forge `Runs on Atlassian` zero egress | **In-place Forge upgrade** preserving pure `src/engine/` & zero external egress |
| **Multi-Tenancy & RBAC** | Platform Admin separate from clinical data; 8 positions decoupled from granular capabilities; 10-step wizard | Bench/equipment scoping; cryptographic sign-off integrity hash | `New Scientist` role, `✓†` countersign, last-Director guard, audited delegation, CSV bulk import, self-void ban | `accountId` identity + Jira integration + SHA-256 `auditChain.ts` | **9 preset roles + 23 granular capabilities** via `ScopedRepo(labId, actor)` + optional salted Sign-Off PIN |
| **Equipment & Assays** | 7 departments; `Equipment → Config → Assay`; optional global catalog; panels vs analytes | Separate panel fast-entry from analyte+level QC; Selectra Pro S & AutoBio presets | `instrument_slots`, `instrument_staff`, `instrument_events`, `is_calculated` skipping QC, `assay_control_assignments` | `lab_assays` w/ Quality Goal Packs (`CLIA_2025`, `CAP_NGSP`, `CUSTOM_EFLM`), `HGB`, `INR`, `POCT-ICU-04` | **Unified catalog**: Selectra ProM/Pro S + AutoBio A2000 + Haematology/Coag/POCT presets |
| **Inventory & Lots** | 5 categories, Product vs Lot, 7 statuses, actual vs estimated runs, 9 requisition statuses | Separate `opened_date + onboard_stability_days` vs shelf expiry; End-of-Shift patient-test count sync; 14-day burn rate; `"Receive Into Inventory"` prefill | Append-only `stock_ledger` (balance = `SUM`), `quarantine → released → in_use`, 2 open lots allowed, 3-day unack escalation | `reagent_lots`, EP26 multi-lot drift, `env_sensors_logs` auto-quarantine | **Unified batch & ledger model** linked to cold-chain & EP26 + optional requisition costing |
| **Calibration** | Schedules, numeric/qualitative results, history, QC linkage, evidence-not-verdict | Block/warn QC without valid cal; `BLANK`/`TWO_POINT`/`MULTI_POINT` slope/`r²` | Tech/New Sci `pending_review` countersign, `post-calibration` tag, triggered QC, failed cal auto-ticket | `RECALIBRATED` corrective action | **First-class Calibration module** with countersign & triggered post-calibration QC |
| **QC Engine & Retries** | Versioned targets, sequential 10-step guided run, correction workflow, plain-language failure reasons | Retry-to-lock state machine (`max_retries`), fast panel drawer | Exact scaled/6-decimal comparisons, dual-stream `4_1s`/`10_x`, **14 canonical test vectors**, **6 plain-language messages**, `qc_events`, offline draft queue, `establishLimits()` 20-pt wizard | 6-decimal rounding, strict `>`, `R_4s` within-run only, **Anti-Repeat Lock (`BLOCKED_REPEAT`)**, `WESTGARD_SIGMA` mode | **All 14 vectors + dual-stream + Anti-Repeat + configurable `max_retries` (default 2, `0` supported)** |
| **Root-Cause Intelligence** | Cross-assay/reagent/cal evidence leads; 6-category troubleshooting checklist (A–F) | 4-FK automatic triangulation matrix | Weighted `suspect-rules` config table + change timeline + 7-day cross-check | EP26 `+5.86%` cumulative drift, QGI diagnosis, cold-chain excursion link | **`investigator.ts` fusing weighted scores + 4-FK + EP26 + Cold-Chain + QGI** |
| **Investigations, Weekly Sign-Off & Reports** | Suspected vs confirmed cause, full CAPA, effectiveness verification, 12 downloadable reports, Jira/Confluence/Rovo native | Immutable signature hash, Youden Plot, rolling 30-day CV%/Bias%/Sigma | 60-min SLA hop timers, patient-impact review, section-open tracking, locked week + amendments, **Inspection Pack (ZIP)** | 5-point `jira:workflowValidator`, 95% RCV lookback, Confluence XHTML, `phiGuard.ts`, Teamwork Graph, Rovo/MCP | **Full closed loop + 12 client-side reports + Inspection Pack ZIP + Rovo/MCP expansion** |
| **Testing & Demo** | End-to-end Selectra ALT failure scenario; security & interface tests | Phase-by-phase DoD table | **60-day fixed-seed cohort w/ 3 planted stories**, 12-step Golden Path, 15-item DoD, 7 §14 extra rules | Deterministic Codegeist HbA1c Run 9→10 cohort + 13 Vitest suites | **Dual selectable demo cohorts (Codegeist + Selectra/AutoBio 60-day)** + full test suite |

### 2.5 Forge Constraint Translation Matrix (Critical Engineering Guide)

Agents **must never** import Supabase, Prisma, Drizzle, Next.js, Resend, or Apache ECharts CDN code. Translate every Agent 2/3 requirement cleanly onto Atlassian Forge:

| Agent 2 / 3 Concept | Forge Platform Reality (`Runs on Atlassian`) | Required Implementation Pattern |
| :--- | :--- | :--- |
| Postgres Row-Level Security (RLS) | Forge SQL runs tenant-isolated **TiDB (`engine: mysql`)** with no native RLS | Add mandatory `lab_id VARCHAR(36) NOT NULL` to every operational table + route 100% of reads/writes through `ScopedRepo(labId, actor)` + automated cross-lab access tests across every table |
| Foreign Keys & Multi-Statement SQL Transactions | Forge SQL forbids `FOREIGN KEY` DDL and multi-statement transactions | Enforce referential integrity in the service layer, use optimistic locking (`version INT`), unique idempotency keys (`client_request_id` on `qc_runs`; `(lab_id, lot_id, ref_type, ref_id)` on `stock_ledger`), and compute live stock strictly via `SUM(delta_units)` |
| Email/Password Auth, TOTP MFA & Password Re-Entry | Atlassian Cloud owns user authentication (`context.accountId`) | Map Atlassian users via Jira User Picker (`read:jira-user`) into `lab_memberships`; enforce **two-step explicit attestation + optional per-user salted PBKDF2/scrypt Lab Sign-Off PIN** (`user_signoff_pins`) + SHA-256 `snapshot_hash` chained to `audit_ledger` |
| External Email (Resend) & Arbitrary Cron | Strict zero external egress; Forge `scheduledTrigger` intervals (`fiveMinute`, `hour`, `day`) | Route alerts through `NotificationChannel` interface → `InAppNotificationChannel` + `JiraNotificationChannel` + `ConfluenceReviewChannel` + 07:00 lab-local Digest; dispatch all 7 idempotent jobs via Forge `scheduledTrigger` + `async-worker-fn` |
| Next.js App Router & Apache ECharts / Server PDF | Vite + React 18 Custom UI inside Jira iframe (strict CSP, zero external CDNs) | Build hash/state-routed responsive Custom UI views, memoized **local inline React SVG charts** (`<300 ms` at 1,000 points), and zero-egress client-side CSV, JSON, print-PDF, SVG-to-PNG, and JS ZIP Inspection Pack generation |

### 2.6 Explicitly Excluded From Version 1 (Scope Guardrails)

Do **not** build any of the following in v1:
- Patient records, patient names, MRNs, DOBs, phone numbers, emails, SSNs, or patient test results (enforced by `src/engine/phiGuard.ts`, free-text hint `"Do not type patient names."` under every free-text field, and CI schema test `tests/schemaNoPhi.test.ts` rejecting columns such as `patient_name` or `patient_id`).
- Full Laboratory Information System (LIS) workflows, patient billing, or hospital-wide EMR.
- Automated clinical diagnosis or automated patient-result release decisions.
- Unverified direct HL7/ASTM analyzer connectivity or raw IVD waveform ingestion (v1 is manual entry, spreadsheet paste, and CSV import).
- Autonomous AI root-cause verdicts or AI-approved CAPAs/sign-offs.
- Full external accreditation agency management.
- Paid Forge modules (`@forge/llm`, Forge Containers) or external cloud services/databases.
- Native iOS/Android apps (deliver a responsive, touch-friendly 360 px mobile web interface inside Jira).

---

## 3. Multi-Tenant Laboratory Onboarding, Personnel Hierarchy, RBAC & Electronic Sign-Off

### 3.1 Platform Administration Layer (`platform_admins`)

Platform administration is strictly separated from laboratory clinical QC operations:
- A **Platform Admin** can:
  - Create and register new laboratory tenants (assigning a unique `lab_id` UUID and `slug`).
  - Invite/assign the initial **Laboratory Director**.
  - View onboarding progress status, plan/tier metadata, and non-clinical platform usage counts.
  - Activate, suspend, archive, or (after export + explicit confirmation) schedule deletion of a lab account.
- **Zero silent clinical access:** A Platform Admin **cannot** modify a lab's QC records, calibrations, inventory, or sign-offs. Read-only support access is granted **only** when the lab's Director explicitly toggles `support_access_enabled = 1` with an expiry timestamp (every support read is audit-logged).
- **Lab Lifecycle Status Enum:** `invited` → `onboarding` → `live` → `suspended` → `archived`. Only `live` labs generate scheduled QC events and operational notifications.
- Self-serve lab creation is a platform setting, **off by default**.

### 3.2 Laboratory Profile & Configurable Settings (`labs`)

Each tenant stores:
- Identity: `id` (`VARCHAR(36)`), `name`, `slug`, `facility_code`, `accreditation_no`, `accreditation_standard`, `address`, `country`, `timezone` (IANA TZ e.g. `Africa/Lagos`, `America/New_York`, `UTC` — all timestamps stored in UTC; day/week/DST boundaries use lab timezone), `contact_email`, `contact_phone`, `lab_type`, `logo_attachment_id`, `departments_json`, `registered_at`, `status`, `support_access_enabled`, `support_access_expires_at`, `plan`.
- Operational settings (`settings_json`, validated with Zod on save):
  - `week_start_day`: default `'monday'`
  - `qc_cutoff_time`: default `'09:00'`
  - `default_max_retries`: default `2` (range `0`–`5`; `0` triggers immediate CAPA escalation)
  - `early_escalation_enabled`: default `true`
  - `ticket_ack_minutes`: default `60`
  - `review_due_days`: default `3`
  - `alert_pct_1`: default `25`
  - `alert_pct_2`: default `10`
  - `alert_days`: default `7`
  - `block_qc_without_calibration`: default `false`
  - `require_recal_on_new_lot`: default `false`
  - `require_cal_countersign`: default `true`
  - `require_signoff_pin`: default `false`
  - `require_dual_weekly_signoff`: default `false` (optional forward-compatible setting)
  - `limit_est_min_points`: default `20`
  - `limit_est_min_days`: default `10`
  - `backdate_gate_hours`: default `12`

### 3.3 Resumable 10-Step Laboratory Onboarding Wizard

Progress persists step-by-step in `labs.onboarding_state_json` so Directors can save and resume later in any order. **Go Live** unlocks once core steps 1–9 are marked complete (or explicitly confirmed during step 10):

1. **Create laboratory profile** (name, address, accreditation/licence no., country, timezone, week start day, contact details).
2. **Invite personnel** (Atlassian Jira User Picker via `read:jira-user` or bulk CSV upload).
3. **Assign organizational positions, permissions & bench/instrument scopes.**
4. **Configure laboratory departments** (Chemical Pathology default active; enable Haematology, Microbiology, etc.).
5. **Register equipment & QC schedule slots** (Selectra ProM / Pro S, AutoBio AutoLumo A2000, custom analyzers, operating days, daily/shift slots, grace minutes).
6. **Configure panels & assays** (one-click starter catalog presets, custom analyte/assay creation, or bulk CSV import).
7. **Register QC materials & target limits** (control lots, levels, provisional insert Mean/SD or range conversion).
8. **Register reagents, calibrators & opening batches** (quantities, received/expiry/opened dates, onboard stability days, storage units).
9. **Configure QC rules, retry policy & alert thresholds** (`CLASSIC_MULTIRULE` vs. `WESTGARD_SIGMA`, `max_retries`, escalation timers, stock alert percentages).
10. **Initial verification & Go Live** (summary check transitioning `onboarding` → `live`).

### 3.4 Bulk CSV Import Pipeline

Available for **personnel, assays, products, lots, and QC targets** (plus existing batch IQC CSV import via `csvParser.ts`):
1. **Download template** (exact header spec + example row).
2. **Upload CSV** (Zero-PHI check via `phiGuard.ts` runs on every row).
3. **Preview with row-level errors** (line number, column, plain-language reason — bad rows highlighted clearly).
4. **Confirm import** (validates Zod schema, imports accepted batch atomically per batch rule, writes audit entry).

### 3.5 Unified 9-Role Hierarchy Decoupled From Granular Capabilities

Professional **position** and software **capabilities** are decoupled (`role_definitions` + `lab_memberships.capability_overrides_json`) so Directors can create custom positions while the server enforces strict invariants. One membership per `(lab_id, user_id)`; a user may belong to multiple labs.

**Preset Positions (9 total):**
1. `platform_admin` — LabVigil operator (outside lab operational authority)
2. `director` — Head of laboratory (full lab authority)
3. `deputy_director` — Second in command (cannot create, demote, or remove Directors; signs off when delegated or as deputy)
4. `quality_manager` — Quality oversight, policies, investigations, weekly review & approvals
5. `senior_scientist` — Section/bench lead; configures assays & stock, resolves escalations, validates requisitions, reviews calibrations
6. `scientist` — Qualified bench scientist; runs QC, records calibrations, releases lots, raises tickets & reorder requests
7. `new_scientist` — Newly onboarded scientist / **Laboratory Scientist Intern**; runs QC & retries, calibrations sit in `pending_review` until countersigned, cannot release lots
8. `technician` — Bench technician; runs QC & retries, escalates failures, receives stock (into quarantine), raises reorder requests, views charts
9. `inventory_officer` — Stock, batch receipt, expiry monitoring, and requisition coordination

**23 Granular Capability Keys:**
`qc.perform`, `qc.retry`, `qc.escalate`, `qc.void`, `qc.investigate`, `qc.close_ticket`, `qc.approve_critical`, `qc.review_weekly`, `calibration.record`, `calibration.countersign`, `equipment.manage`, `assay.manage`, `qc_policy.propose`, `qc_policy.approve`, `inventory.receive`, `inventory.release_lot`, `inventory.adjust`, `inventory.requisition_create`, `inventory.requisition_approve`, `personnel.manage`, `audit.view`, `reports.export`, `settings.manage`.

**Default Permission Matrix** (`✓` allowed · `–` denied · `✓†` allowed, needs Scientist+ countersign · `Cfg` Director-configurable · `Del` allowed when delegated with active date range · `L1` low/med/high only, not critical):

| Capability / Action | Tech | New Sci / Intern | Inv Officer | Scientist | Sr Scientist | Quality Mgr | Deputy Dir | Director |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `qc.perform` — View assigned QC & run daily QC | ✓ | ✓ | Cfg | ✓ | ✓ | ✓ | ✓ | ✓ |
| `qc.retry` — Log corrective-action retry | ✓ | ✓ | – | ✓ | ✓ | ✓ | ✓ | ✓ |
| `qc.escalate` — Raise escalation / ticket | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `calibration.record` — Record calibration | ✓† | ✓† | – | ✓ | ✓ | ✓ | ✓ | ✓ |
| `calibration.countersign` — Review/countersign cal | – | – | – | ✓ | ✓ | ✓ | ✓ | ✓ |
| `qc.void` — Void result w/ reason (never own fail) | – | – | – | – | ✓ | ✓ | ✓ | ✓ |
| `qc.investigate` — Investigate failure & run CAPA | – | – | – | ✓ | ✓ | ✓ | ✓ | ✓ |
| `qc.close_ticket` — Close resolved ticket | – | – | – | Cfg | ✓ (L1) | ✓ (L1) | ✓ | ✓ |
| `qc.approve_critical` — Verify critical / unlock hold | – | – | – | – | Cfg (L1) | ✓ | ✓ | ✓ |
| `qc.review_weekly` — Weekly QC review & sign-off | – | – | – | – | View | ✓ (Cfg) | ✓ (Del) | ✓ |
| `inventory.receive` — Receive lot (starts quarantine) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `inventory.release_lot` — Release quarantined lot | – | – | Cfg | ✓ | ✓ | ✓ | ✓ | ✓ |
| `inventory.adjust` — Stock adjustment / patient tally | Cfg | – | ✓ | Cfg | ✓ | ✓ | ✓ | ✓ |
| `inventory.requisition_create` — Raise/submit req | Reorder | Reorder | ✓ | Reorder | ✓ | ✓ | ✓ | ✓ |
| `inventory.requisition_approve` — Approve req | – | – | – | – | Validate Qty | Cfg | ✓ | ✓ |
| `equipment.manage` — Add/edit analyzers & slots | – | – | – | Cfg | ✓ | ✓ | ✓ | ✓ |
| `assay.manage` — Panels, assays & products | – | – | – | – | ✓ | ✓ | ✓ | ✓ |
| `qc_policy.propose` — Propose mean/SD or rules | – | – | – | – | ✓ | ✓ | ✓ | ✓ |
| `qc_policy.approve` — Approve QC limits/rules | – | – | – | – | – | ✓ | ✓ | ✓ |
| `personnel.manage` — Invite & assign roles | – | – | – | – | Cfg | Cfg | Up to QM | All |
| `audit.view` — Search & verify audit ledger | – | – | – | – | – | ✓ | ✓ | ✓ |
| `reports.export` — Download reports / ZIP pack | – | – | Inv only | ✓ | ✓ | ✓ | ✓ | ✓ |
| `settings.manage` — Retry caps, timers, alerts | – | – | – | – | – | Cfg | ✓ | ✓ |

### 3.6 Mandatory Server-Side Authorization & Separation-of-Duty Invariants

Every resolver, service method, and workflow handler **must** call `can(actor, capability, resource)` inside `src/engine/rbac.ts` — never trust UI hiding alone:
1. **Tenant boundary:** `actor.labId === resource.labId` (cross-lab denied and audit-logged as `ACCESS_DENIED_CROSS_TENANT`).
2. **Bench / instrument scoping:** Staff assigned to specific `assigned_benches[]` or `instrument_staff` see focused queues for those benches/analyzers (Directors, Deputy Directors, and Quality Managers see all benches).
3. **Last-Director protection:** Server refuses to demote, suspend, or remove the last active `director` in a lab.
4. **Deputy Director boundary:** Cannot create, demote, or remove any `director`.
5. **Audited delegation (`role_delegations`):** A Director can delegate `qc.review_weekly` / `qc.approve_critical` to a Deputy Director for an explicit `(starts_at, ends_at)` range (checked on every call; audited on creation and expiry/revocation).
6. **Self-void prohibition:** Server blocks any user from voiding a failed QC run where `run.performed_by === actor.accountId`.
7. **Self-closure soft rule:** If `ticket.raised_by === actor.accountId` and no second reviewer commented/approved, show an explicit confirmation warning and flag `self_closed_warning: true` in the audit row.
8. **Personnel dashboard:** Displays name, Atlassian account, professional designation, department, assigned role, active capabilities, bench/instrument assignments, account status (`invited | active | suspended`), onboarded date, and last activity. All role/capability changes write append-only audit rows.

### 3.7 Electronic Sign-Off Contract (Forge-Native)

Never represent a signature as a mutable `is_signed = true` boolean. Every Weekly Review Sign-Off, Critical Ticket Closure, and Target Limit Approval writes an immutable record containing:
- `signed_by` (Atlassian `accountId`), `signed_display_name`, `role_at_signing`, `signed_at` (UTC ISO-8601).
- `meaning` (explicit attestation text, e.g., `"I have reviewed this week's QC and approve"`).
- `pin_verified` (`true` if verified against per-user salted **PBKDF2/scrypt** hash in `user_signoff_pins`; mandatory when lab sets `require_signoff_pin = true`, otherwise two-step explicit confirmation phrase dialog).
- `snapshot_hash` (SHA-256 over canonical sorted-key JSON of the signed packet via `src/engine/auditChain.ts`), chained directly into `audit_ledger`.
- Rate-limit PIN retries (5 failed attempts → 15-minute cooldown + audit log). Never log or store plaintext PINs.

---

## 4. Departments, Equipment/Analyzers, Panels, Assays & Starter Catalog

### 4.1 Department Management (`lab_departments`)

Initial departments supported (Chemical Pathology is the flagship operational workflow; data model is fully department-agnostic):
1. Chemical Pathology *(flagship v1)*
2. Haematology *(seeded with `HGB` & coagulation `INR`)*
3. Medical Microbiology
4. Histopathology
5. Blood Transfusion
6. Molecular Diagnostics
7. Phlebotomy and Sample Collection

### 4.2 First-Class Equipment / Analyzers (`instruments`, `instrument_slots`, `instrument_staff`, `instrument_events`)

- **`instruments` fields:** `id`, `lab_id`, `name` (e.g. `"Selectra ProM — Bench 1"`), `equipment_code`, `manufacturer`, `model`, `serial_no`, `type` (`chemistry | immunoassay | hematology | coagulation | electrolyte | urinalysis | poct | other`), `department`, `location`, `install_date`, `commissioning_date`, `operating_days_json` (`[1,2,3,4,5,6]`), `responsible_account_id`, `maintenance_schedule`, `last_maintenance_at`, `next_maintenance_at`, `status` (`active | under_maintenance | out_of_service | retired`), `status_reason`, `version`.
  - Configurable without manufacturer-specific integration.
  - `under_maintenance`, `out_of_service`, and `retired` instruments are **automatically excluded from daily QC due lists**, displaying their status reason.
  - Transitioning an instrument back from `out_of_service` or `under_maintenance` to `active` **automatically creates `post_maintenance` QC events** for all active assays on that instrument!
- **`instrument_slots`:** Configures expected QC timing per instrument (e.g., `"Morning Run" 07:30`, `grace_minutes: 90`; supports daily, once-per-shift, multiple runs per day).
- **`instrument_staff`:** Assigns who is on duty for each analyzer and receives its due/overdue/failure notifications (default when empty: all active staff in that lab/department).
- **`instrument_events`:** Chronological log of `maintenance`, `service`, `lamp`, `software`, `repair`, `other` with `at` and `note`. Feeds **Levey-Jennings vertical event markers** AND the **Root-Cause Investigator** (`+2 Instrument` within 3 days)!

### 4.3 Many-to-Many Relationship: `Equipment → Assay Configuration → Analyte`

Never hardcode a 1:1 relationship between an instrument and an assay, and never assume identical methods, units, or QC limits across labs or instruments:
- **`analytes`:** Global starter catalog (`lab_id = NULL`) plus lab-custom analytes (`code`, `name`, `default_unit`, `department`, `is_calculated`).
  - **Calculated parameters (`is_calculated = 1`)** such as `Indirect Bilirubin`, `Globulin`, `VLDL`, and `Calculated LDL` **never require QC** and are automatically omitted from QC entry grids and due lists.
- **`test_panels` & `panel_analytes`:** Group related analytes for fast bench entry (`sort_order`). One analyte may sit in multiple panels. **Critical invariant (Agent 2):** QC **cannot** pass or fail at the panel level — evaluation, Mean/SD targets, rules, lots, and Levey-Jennings charts live strictly at the **Assay (Instrument × Analyte) + Control Level** layer.
- **`lab_assays` (extended in `v016`):** Each row represents **one analyte configured on one instrument**, carrying:
  - `lab_id`, `instrument_id`, `analyte_id`, `code`, `name`, `department`, `method`, `analytical_principle`, `unit`, `decimals`, `range_low`, `range_high`, `goal_pack` (`CLIA_2025 | CAP_NGSP | CUSTOM_EFLM`), `tea_pct`, `bias_pct`, `cv_pct`, `cvi_pct`, `sigma_score`, `qgi_score`, `calibration_interval_days`, `onboard_stability_days`, `control_levels` (`2 | 3`), `rule_mode` (`CLASSIC_MULTIRULE | WESTGARD_SIGMA`), `active_rules_json`, `policy_version`, `max_retries_override` (nullable; falls back to `labs.default_max_retries`), `default_reagent_product_id`, `default_calibrator_product_id`, `ep26_exempt`, `is_poct`, `delivery_point`, `lock_status` (`IN_CONTROL | OUT_OF_CONTROL | LOT_DRIFT_HOLD`), `reporting_status` (`RELEASED | HOLD_QC_FAILURE`), `active`, `version`.
- **`assay_control_assignments`:** Pins which `control_lot_id` is currently active for each `(assay_id, level)` with `active_from` / `active_to`.

### 4.4 Starter Catalog Presets (One-Click Clone & Customize)

Labs may create completely custom assays or clone these built-in starter presets during onboarding or in Setup (clearly labeled as illustrative templates requiring lab-validated limits before routine use):

| Preset Instrument | Type / Dept | Pre-Configured Panels & Measurable Assays | Calculated (No QC) |
| :--- | :--- | :--- | :--- |
| **Selectra ProM / Selectra Pro S** | Chemistry / Chemical Pathology | **LFT:** `ALT`, `AST`, `ALP`, `GGT`, `Total Bilirubin`, `Direct Bilirubin`, `Total Protein`, `Albumin` · **FLP:** `Total Cholesterol`, `Triglycerides`, `HDL-C`, `LDL-C` · **RFT / E/U/Cr:** `Urea`, `Creatinine`, `Na`, `K`, `Cl`, `HCO3` · **Standalone:** `Glucose`, `Uric Acid`, `HbA1c` | `Indirect Bilirubin`, `Globulin`, `VLDL`, `Calculated LDL` |
| **AutoBio AutoLumo A2000** | Immunoassay / Chemical Pathology | **Thyroid:** `TSH`, `fT3`, `fT4` · **Markers/Serology:** `PSA`, `HBsAg`, `HIV` | None |
| **Existing Codegeist Cohort Presets** | Multi-Dept | **Haematology:** `HGB` · **Coagulation:** `INR` (`ep26_exempt = 1`) · **POCT:** `POCT-ICU-04` (ISO 15189 Annex A) | None |

---

## 5. Batch-Level Consumable Inventory, Onboard Stability, Stock Ledger & Requisition Loop

### 5.1 Five Inventory Categories & Strict Product vs. Lot Separation

Supported categories: `reagent`, `control`, `calibrator`, `consumable`, `other`.

**Never** treat a consumable as one generic stock counter, and **never** overwrite an old batch when a new batch arrives. Historical QC runs and calibrations must permanently reference the exact lot used at the time of testing.

- **`inventory_products`:** `id`, `lab_id`, `category`, `name`, `manufacturer`, `catalog_no`, `compatible_instrument_ids_json`, `storage_conditions`, `storage_unit_id` (links to existing `env_sensors_logs` cold-chain units!), `units_per_pack`, `unit_label` (`tests | mL | vials | pcs`), `open_stability_days`, `low_stock_threshold_units`, `alert_pct_1` (`25`), `alert_pct_2` (`10`), `alert_days` (`7`), `default_supplier`, `default_reorder_packs`, `default_unit_cost` (nullable), `currency` (nullable, e.g., `USD`, `NGN`, `GBP`, `EUR`), `status` (`active | inactive`).
- **`product_assays`:** `product_id`, `assay_id`, `units_per_qc_level` (default `1`), `units_per_calibration`.
- **`inventory_lots`:** Unifies reagents, QC materials, calibrators, and consumables (while keeping existing `reagent_lots`, `qc_control_lots`, and `reagent_ltlv_studies` fully synchronized for CLSI EP26 drift and Cold-Chain excursion auto-quarantine):
  - `id`, `lab_id`, `product_id`, `lot_type` (`reagent | control | calibrator | consumable | other`), `lot_number`, `supplier`, `received_at`, `received_by`, `packs_received`, `total_units` (`packs_received * units_per_pack`), `expiry_date` (shelf expiry), `opened_at`, `onboard_at`, `open_stability_days`, `open_expiry` (**computed:** `min(opened_at + open_stability_days, expiry_date)` — never later than printed expiry!), `storage_location`, `storage_unit_id`, `assigned_instrument_id`, `status`, `released_by`, `released_at`, `attachments_json` (package insert, CoA), `version`.
  - Unique key: `(lab_id, product_id, lot_number)`.

### 5.2 Lot Lifecycle & Dual-Expiry Enforcement

**Exact Lot Status Enum:** `quarantine` → `released` → `in_use` → `depleted` (plus exception/terminal states: `low_stock`, `quarantined`, `expired`, `recalled`, `discarded`).

- Every newly received lot starts in `quarantine` (awaiting inspection). A Scientist+ (or configured Inventory Officer) transitions it to `released`.
- **First use** (first QC run or calibration referencing the lot) automatically transitions `released` → `in_use`, stamps `opened_at` (and `onboard_at` when placed on analyzer carousel), computes `open_expiry = min(opened_at + open_stability_days, expiry_date)`, and triggers a `new_lot` unscheduled QC event if it is a new lot for an active assay.
- **Hard selection blocks in QC form:** A lot with status `quarantine`, `quarantined`, `expired`, `recalled`, `depleted`, or `discarded`, **or** past its printed `expiry_date`, **or** past its `open_expiry` **cannot** be picked in the QC form (displays plain-language block reason).
- **Stability warning:** When `> 80%` of `open_stability_days` has elapsed or `<= 48 hours` remain before `open_expiry`, show an amber warning badge and trigger a notification.
- **Control material prerequisite:** A `control` lot **must** have active targets (Mean & SD per assay per level) before it can be picked for QC.
- **Two open reagent lots allowed:** A lab may have two `in_use` reagent lots for the same assay simultaneously. The QC form explicitly prompts the scientist to choose which lot was used, and consumption debits that exact lot.
- **Cold-chain link preserved:** Recording a temperature excursion in `env_sensors_logs` continues to auto-quarantine stored reagent/control lots linked via `storage_unit_id` and opens a `TEMP_EXCURSION` CAPA.

### 5.3 Append-Only Stock Movement Ledger & Patient-Test Tally Sync

Every quantity change appends an immutable row to `stock_ledger`:
- **Kinds:** `receive`, `qc`, `calibration`, `patient_tally`, `adjustment`, `transfer`, `quarantine`, `waste`, `expiry`, `return`.
- **Columns:** `id`, `lab_id`, `lot_id`, `at` (UTC), `kind`, `delta_units` (signed: `+` receipt/positive adjustment, `-` usage/waste/expiry/return), `ref_type`, `ref_id`, `actor_account_id`, `reason`, `note`.
- **Idempotency (Forge SQL safe):** Unique index on `(lab_id, lot_id, ref_type, ref_id)` for automated debits (`qc`, `calibration`) so retried requests never double-deduct.
- **Live balance rule:** Never store a mutable balance column updated via a separate SQL statement without a transaction. Live remaining units are **derived strictly from `SUM(delta_units)`** on `stock_ledger` per `lot_id` (cached/displayed via repo helper).
- **End-of-Shift Patient Test Count Sync (Agent 2 + Agent 3):** QC accounts for only ~5–10% of reagent consumption. Provide a fast **"Log Patient Test Count"** quick-sync action that writes `kind = 'patient_tally'` with a plain integer count (and optional CSV import) of routine tests run on that lot — **zero patient data stored**.

### 5.4 Burn-Rate Formulas, Actual vs. Estimated Labels & Alert Thresholds

Implemented as pure functions in `src/engine/inventoryBurnRate.ts`:

```typescript
const qcUnitsPerRun = unitsPerQcLevel * controlLevels;
const qcRunsRemaining = Math.floor(Math.max(0, remainingUnits) / qcUnitsPerRun);
const dailyBurnRate = totalUnitsConsumedLast14Days / 14;
const estimatedDaysRemaining =
  dailyBurnRate > 0 ? Math.floor(Math.max(0, remainingUnits) / dailyBurnRate) : null;
```

- **Transparency rule (Agent 1):** Whenever consumption is derived from configured `units_per_qc_level` / manual patient tallies rather than direct analyzer meter telemetry, the UI **must explicitly label** remaining runs and days as **Estimate** (and display `—` when there is no 14-day consumption history).
- **Proactive Alert Thresholds (`stock_alerts`):**
  - `remainingUnits <= product.low_stock_threshold_units`
  - Remaining percentage `<= alert_pct_1 (25%)` or `<= alert_pct_2 (10%)`
  - `estimatedDaysRemaining !== null && estimatedDaysRemaining < alert_days (7)`
  - `expiry_date` within `30`, `14`, or `7` days (or already expired)
  - `open_expiry` within `48 hours` or `> 80%` of `open_stability_days` elapsed
  - Zero usable reagent lot for an active assay → high-priority alert + QC board shows **`Blocked — no reagent`**.
  - Unacknowledged low-stock alerts repeat daily and escalate up the chain after **3 days**.

### 5.5 Closed-Loop Requisition Pipeline (Separate From Inventory Adjustments)

1. Stock alert triggers → notified Scientist taps **"Escalate for Reorder"** (one click).
2. Creates a `stock_request` ticket assigned to the Senior Scientist / Inventory Officer.
3. Authorized staff creates a **Requisition** (`requisitions` + `requisition_lines`), prefilled from product reorder defaults (`default_supplier`, `default_reorder_packs`, optional `default_unit_cost`, `currency`).
4. **Requisition Status Enum:** `draft` → `submitted` → `under_review` → `validated` → `approved` | `rejected` → `ordered` → `partially_received` → `received` | `cancelled`.
   - Senior Scientist / Inventory Officer validates quantity; Deputy Director / Director approves (optional `estimated_unit_cost`, `total_estimated_cost`, `currency` fields supported).
5. When stock arrives, clicking **"Receive Into Inventory"** pre-fills the Receive Lot modal from the requisition line so nothing is re-typed. Saving creates the new lot (in `quarantine`), writes the `receive` ledger entry, updates `packs_received`, and automatically closes the `stock_request` ticket once fulfilled.

---

## 6. First-Class Calibration Management

Calibration is a first-class module so teams never guess whether a QC failure stemmed from calibration, reagents, controls, or equipment.

### 6.1 Calibration Scheduling (`calibration_schedules`)

Configured per `(lab_id, assay_id)`:
- Periodic scheduled interval (`calibration_interval_days`).
- After reagent lot change (`require_recal_on_new_lot`, lab setting).
- After maintenance / lamp / service event.
- After QC failure (when policy/CAPA dictates).
- Manual / ad-hoc calibration event.

### 6.2 Recording Calibration (`calibrations`)

Fields captured:
- `id`, `lab_id`, `assay_id`, `instrument_id`, `calibrator_lot_id`, `reagent_lot_id` (optional if method-specific), `performed_at` (UTC), `performed_by` (`accountId`).
- `reason`: `new_reagent_lot | scheduled | after_qc_failure | after_maintenance | new_calibrator_lot | other`.
- `calibration_type`: `blank | single_point | two_point | multi_point | factor`.
- Result fields: `factor_or_slope`, `r_squared`, `values_json` (labelled fields: blank absorbance, factor, absorbance or concentration per calibrator level, plus qualitative outcome if applicable).
- `acceptance_criteria` (stated lab criteria), `outcome` (`pass | fail`), `status` (`valid | pending_review | superseded | expired | failed | rejected`), `expires_at`, `reviewed_by`, `reviewed_at`, `remarks`, `attachments_json` (photo/PDF of printout).

### 6.3 Calibration Governance & QC Linkage Rules

- **Countersign workflow (`require_cal_countersign`, default `true`):** Calibrations recorded by a `technician` or `new_scientist` sit in `pending_review` until a `scientist` or above reviews and countersigns (`valid` or `rejected`).
- **Validity lifecycle:** A calibration remains `valid` until superseded by a newer `valid` calibration for that assay, a reagent lot change (when `require_recal_on_new_lot = true`), its `calibration_interval_days` expiring (`expired`), or a failed review (`failed`/`rejected`).
- **Ledger deduction:** Saving a calibration writes idempotent `calibration` debit entries in `stock_ledger` against both `reagent_lot_id` (if mapped in `product_assays`) and `calibrator_lot_id`.
- **Failed calibration escalation:** Automatically creates a `calibration_failure` ticket linked to the assay/instrument and calibrator/reagent lots.
- **QC auto-linkage:** Every QC observation automatically records the active `calibration_id` valid at `run_at`. If no valid calibration exists (or it is expired/pending review), the QC form explicitly shows **`No valid calibration`** (warns by default; hard-blocks submission only if `block_qc_without_calibration = true`).
- **Triggered post-calibration QC:** Saving a valid calibration creates an unscheduled `post_calibration` QC event marking the assay **`Not cleared`** until passing QC; the first QC run after calibration carries a **`post-calibration`** tag on Levey-Jennings charts.
- **Evidence, never auto-blame:** Calibration history highlights failed, repeated-failure, pre-failure, and calibrator-lot-change events—**never** automatically concluding calibration caused a QC failure.

---

## 7. Daily QC Operations, Scheduling, Fast Panel Entry, Retries & Result Integrity

### 7.1 QC Obligation Events (`qc_events`) vs. Attempts (`qc_runs`)

- **`qc_events`:** The scheduling obligation — one per `(assay_id, slot_id, event_date)` (unique), plus unscheduled triggered events.
  - Triggers: `scheduled`, `post_calibration`, `new_lot`, `post_maintenance`, `return_to_service`, `ad_hoc`.
  - Exact Status Enum: `due`, `overdue`, `in_progress`, `passed`, `warning`, `failed`, `escalated`, `resolved`, `skipped`, `missed`.
- **`qc_runs`:** One execution attempt under an event (or ad-hoc), holding `attempt_no`, `parent_run_id` (links retries to the initial failed run), `session_id` (groups multi-analyte entries submitted in one sitting), `client_request_id` (**UNIQUE** idempotency key for safe retries/offline sync), `reagent_lot_id`, `calibration_id`, `status`, `fired_rules_json`, `corrective_action_code`, `corrective_note`, `post_escalation_run`.
- **`qc_values`:** One normalized row per control level per run (`run_id`, `level`, `control_lot_id`, `target_id` pinned limit version, `value`, `z_score`, `exclude_from_stats`, `void_reason`, `voided_by`, `voided_at`). Kept synchronized with `qc_runs` legacy columns for backward compatibility with existing views/tests.

### 7.2 Morning QC Readiness Board (Today View)

The default landing screen for bench staff answers **four questions immediately**:
1. *What needs to be done today?* (Scheduled & triggered QC events due/overdue per instrument)
2. *Is anything failing?* (Active `Not cleared` holds & failed/escalated events)
3. *Is any equipment or material at risk?* (Maintenance, low stock, expiring/onboard-stability warnings, expiring calibrations, cold-chain alerts)
4. *Does management need to approve anything?* (Pending cal countersigns, pending critical tickets, requisitions, weekly sign-offs)

Traffic-light panel/assay cards show clear status chips with word + icon + colour: `PENDING / DUE`, `OVERDUE`, `PASSED (Cleared)`, `WARNING`, `RETRYING`, `LOCKED (Not Cleared)`, `BLOCKED`. Filterable by **analyzer (`Selectra` / `AutoBio`)**, **department**, and **bench assignment**.

### 7.3 Guided Sequential Flow & Fast Panel Entry Drawer

Supports both Agent 1's clear step-by-step guided entry and Agent 2/3's high-speed grid:
1. Select **Department** → **Analyzer** → **Panel** (e.g., `LFT`) or **Single Assay** (`is_calculated` parameters automatically omitted).
2. Confirm pre-filled **Active Reagent Lot** (eligible `released`/`in_use`, unexpired lots only; **prompts explicit choice if two open lots exist**) and **Active QC Material Lot** per level.
3. Review read-only **Calibration Status Badge** (last date, outcome, calibrator lot, age, valid/overdue/none warning).
4. Enter values for **every required level** of each analyte in a fast keyboard grid (`Enter` moves down, numeric keypad on mobile phones, direct spreadsheet paste, or CSV batch import via `csvParser.ts`).
5. Live client-side preview shows estimated Z-score and plain-language status *before* confirming — **server always recomputes deterministically and ignores frontend verdicts**.
6. Submit triggers instant evaluation (`< 500 ms` target), displays result chip (`Cleared for patient testing` / `Accepted with warning` / `Not cleared — do not report patient results for this assay`), plain-language rule explanation, next recommended step, and inline mini Levey-Jennings chart with the new points.

### 7.4 Entry Safety Guards & Offline Draft Queue

- **Outlier confirmation:** Value `> 5 SD` from target mean prompts: *"That is far from normal. Is the number right?"* before saving.
- **Duplicate slot check:** A second submission in the same slot asks for confirmation.
- **Back-dating gate:** Entries back-dated more than `12 hours` (lab-configurable) require `Senior Scientist` or above.
- **Incomplete run guard:** Missing any required control level blocks submission as `incomplete` (`"Level 2 is missing"`).
- **Blocked prerequisite state:** Missing control lot, reagent lot, or active Mean/SD target shows **`Blocked`** with the exact missing item and a one-click fix link (never silently displays green).
- **Autosave & Offline resilience:** Entry forms autosave drafts locally (`localStorage` / `IndexedDB` keyed by `lab_id + user + slot`). If connectivity drops, submissions queue locally with a unique `client_request_id` and flush on reconnect. Status indicator always reads: **`Saved`**, **`Saving`**, or **`Offline — will send`**. Session timeout preserves drafts and shows *"You were signed out. Your draft is saved."*

### 7.5 Unified Retry-to-Lock & Escalation State Machine

Merges the existing repository's **Anti-Repeat Hard Lock (`BLOCKED_REPEAT`)** with Agent 2/3's configurable **`max_retries`** cap:

```mermaid
stateDiagram-v2
    [*] --> InControl: Cleared for patient testing
    InControl --> Warning: Only 1_2s fires (accepted, flagged for weekly review)
    Warning --> InControl: Next run accepts
    InControl --> Rejected: Any reject rule fires
    Warning --> Rejected: Any reject rule fires

    state Rejected {
        [*] --> NotCleared: Assay marked NOT CLEARED (HOLD_QC_FAILURE)
        NotCleared --> BlockedBlindRepeat: Attempt without corrective action -> BLOCKED_REPEAT
        BlockedBlindRepeat --> NotCleared
        NotCleared --> RetryAttempt: Select Corrective Action (attempt_no <= max_retries + 1)
    }

    RetryAttempt --> PassedAfterRetry: Pass (stays flagged w/ corrective action)
    RetryAttempt --> NotCleared: Reject & retries remaining
    RetryAttempt --> EscalationLocked: Reject & attempts > max_retries (or Early Escalation / max_retries=0)
    EscalationLocked --> TicketOpen: Auto-creates synced Ticket / Jira CAPA + Suspect Panel
    TicketOpen --> PostEscalationRun: Assignee / Sr Sci+ runs QC from Ticket (no retry cap)
    PostEscalationRun --> TicketResolved: Pass + Root Cause + CAPA + Patient-Impact Review
    TicketResolved --> InControl: Authorized Unlock (Critical = Dep Dir / Dir)
```

- **Configurable `max_retries`:** Lab default `2` (attempts numbered `1` initial, `2` first retry, `3` second retry → lock & escalate). Overridable per assay (`0` preserves immediate CAPA escalation on assays like the existing Codegeist `HBA1C` demo!).
- **Mandatory Corrective Action Code on every retry** (prevents silent repeat-until-it-passes):
  `REMIXED_RERAN_VIAL`, `NEW_QC_VIAL`, `CONTROL_RECONSTITUTED`, `NEW_REAGENT_LOT`, `RECALIBRATED`, `PROBE_MAINTENANCE`, `OTHER_WITH_NOTE`.
- **Early escalation:** Allowed when `early_escalation_enabled = true` by any Senior Scientist+, or by anyone choosing reason `"instrument fault or safety"`.
- **Visibility:** All failed attempts remain permanently plotted as **red hollow points** connected to their initial attempt by a thin line. Passing on attempt `>= 2` displays **`Passed after retry`** and appears in the Weekly Review.
- **Post-escalation runs:** After escalation, further runs are submitted **from the ticket page** by its assignee or a Senior Scientist+, numbered as the next sequential attempt, and **do not count against `max_retries`**. Assay stays **`Not cleared`** until a passing recovery run is recorded **and** the ticket is resolved/unlocked.

### 7.6 QC Result Integrity & Append-Only Voiding Workflow

- Submitted QC observations can **never** be silently edited or deleted.
- When an erroneous entry (e.g., typo) must be corrected:
  1. Only a `senior_scientist` or above with `qc.void` can void it — **strictly forbidden from voiding their own failed attempt**.
  2. Requires a mandatory plain-language `void_reason`.
  3. Marks `qc_values.voided_at`, `voided_by`, `void_reason` and writes an `audit_ledger` entry.
  4. Recomputes statistics and charts (voided points plot as **grey crosses, hidden by default**).
  5. **Never rewrites the saved historical verdicts of other runs** (which record what was shown at the time).
  6. The corrected value is entered as a **new linked observation** referencing the voided entry and preserves full evaluation history.

---

## 8. Pure Deterministic Clinical Engine (`src/engine/` — Zero `@forge/*` Imports)

> **Architectural Rule:** Every file under `src/engine/` must remain 100% pure TypeScript with **zero** `@forge/*`, React, DOM, network, or SQL imports so unit tests run instantaneously and the engine extracts cleanly to any standalone SaaS backend in v2.0.

### 8.1 Upgraded `src/engine/westgard.ts` (Rules, Exact Math & 14 Canonical Vectors)

- **Exact comparisons:** Use 6-decimal deterministic rounding (`roundTo6Decimals`, or scaled integer math) so exact boundary values never trigger false positives due to IEEE-754 drift (e.g., `(44 - 40) / 2 === 2.000000` is NOT beyond `2 SD`; `(46 - 40) / 2 === 3.000000` is NOT beyond `3 SD`).
- **Strict inequality:** "Beyond" strictly means `>` (`|z| > 2.0`, `|z| > 3.0`, `|z| > 1.0`, `spread > 4.0`, `z > 0` or `z < 0`).
- **Missing target / zero SD:** Returns status `'blocked'` (never throws unhandled or fakes a pass).
- **Missing required level:** Returns status `'incomplete'` (cannot submit).
- **History window:** Earlier **non-voided** observations for the **same control lot**, in chronological order (`accepted`, `warning`, and `rejected` all count; `voided` and `BLOCKED_REPEAT` never count). **New control lot starts a fresh history. Reagent lot change NEVER resets history** (that is how shifts surface!). A rule fires **only** if its evaluation window includes at least one observation from the new run.
- **Dual-stream check for `4_1s` and `10_x`:** Check **both**:
  1. **Pooled stream:** all levels of the assay in chronological order (within one run, ordered by level number `1, 2, 3`).
  2. **Per-level stream:** each single level across consecutive runs.
  The rule fires if **either** stream matches.
- **Supported Core Rules:** `1_2s` (warning only; disabled in `WESTGARD_SIGMA` mode), `1_3s` (random reject), `2_2s` (within-run across levels OR same level 2 consecutive runs, systematic reject), `R_4s` (**strictly within-run** opposite-sign spread `> 4.0 SD`, random reject), `4_1s` (4 consecutive beyond same ±1 SD, systematic reject), `10_x` (10 consecutive strictly same side of mean; `z === 0` breaks streak, systematic reject).
- **Optional Rules (assay-configurable, off by default unless selected by Sigma tier):** `7T` (7 consecutive values strictly rising or strictly falling, **warning**), `8_x`, `12_x`, `6_x`, `9_x`, `2of3_2s`, `3_1s`.

**Pure Function Contract (backwards-compatible with existing `evaluateQcRun` + clean Agent 3 wrapper `evaluateRun`):**

```typescript
export type RuleId =
  | '1-2s' | '1-3s' | '2-2s' | 'R-4s' | '4-1s' | '10x'
  | '7T' | '8x' | '12x' | '2of3-2s' | '3-1s' | '6x' | '9x';

export interface RunPoint {
  level: 1 | 2 | 3;
  value: number;
  z: number;
  at: string; // ISO-8601 UTC
  controlLotId: string;
}

export interface EvaluateRunOutput {
  status: 'accepted' | 'warning' | 'rejected' | 'incomplete' | 'blocked';
  blockReason?: string;
  fired: Array<{
    rule: RuleId;
    severity: 'warning' | 'reject';
    levels: number[];
    stream: 'within_run' | 'level' | 'pooled';
    plainMessage: string;
  }>;
}
```

#### All 14 Canonical Westgard Test Vectors (MUST ALL PASS, `>= 95%` Coverage)

*Control setup: Two required levels — Level 1: Mean `40`, SD `2`. Level 2: Mean `120`, SD `5`. Values are measured; Z-score is derived.*

| # | History (same control lot, non-voided) | New Run `(L1, L2)` | Exact Expected Outcome |
| :-: | :--- | :--- | :--- |
| 1 | none | `41, 118` (`+0.50`, `-0.40`) | `accepted`, nothing fired |
| 2 | none | `44, 120` (`+2.00`, `0.00`) | `accepted` (`z` of exactly `+2.00` is NOT beyond 2 SD) |
| 3 | none | `44.5, 121` (`+2.25`, `+0.20`) | `warning`: `1-2s` on Level 1 (`z +2.25`) |
| 4 | none | `46, 120` (`+3.00`, `0.00`) | `warning`: `1-2s` only (`z` of exactly `+3.00` is NOT beyond 3 SD) |
| 5 | none | `46.5, 120` (`+3.25`, `0.00`) | `rejected`: `1-3s` (`1-2s` also fires) |
| 6 | none | `44.5, 132` (`+2.25`, `+2.40`) | `rejected`: `2-2s` within the run (`z +2.25` and `+2.40`) |
| 7 | none | `44.4, 108` (`+2.20`, `-2.40`) | `rejected`: `R-4s` (`spread = 4.60 > 4.0`, opposite signs) |
| 8 | 1 earlier run: `L1=44.6 (+2.30), L2=120` | `44.2, 121` (`+2.10`, `+0.20`) | `rejected`: `2-2s` across runs on Level 1 |
| 9 | 1 earlier run: `L1=42.4 (+1.20), L2=127 (+1.40)` | `42.2, 126.5` (`+1.10`, `+1.30`) | `rejected`: `4-1s` on the pooled stream |
| 10 | 4 earlier runs, all `z` between `+0.1` and `+0.9` | Both `z` between `+0.1` and `+0.9` | `rejected`: `10x` on the pooled stream (`8 + 2` values) |
| 11 | Same as #10, oldest history value has `z === 0` | Same as #10 | `accepted` (streak broken by exact `0` on the mean) |
| 12 | Attempt 1: `L1=46.6 (+3.30), L2=120` (`rejected`) | Attempt 2: `40.8, 120.5` *(w/ corrective action)* | `accepted`; history retains Attempt 1; no rule fires; event passed with 2 attempts |
| 13 | none | `L1` only, `L2` missing | `incomplete`, cannot submit |
| 14 | none | Any values, target with `SD = 0` | `blocked` |

*(Plus keep all existing `westgard.test.ts` cases for `WESTGARD_SIGMA` mode, 3-level `2of3_2s`/`3_1s`, `6_x`/`8_x`/`9_x`/`12_x`, and `BLOCKED_REPEAT` anti-repeat governance passing!)*

#### Mandatory Plain-Language Rule Messages (Shown First; Technical Rule Secondary)

| Rule | Exact Plain-Language Message Shown to Operator |
| :--- | :--- |
| `1-2s` | *"One result is a little far from the target. It is accepted, but keep an eye on it."* |
| `1-3s` | *"One result is very far from the target. This is usually a one-off problem: a bubble, a mixing or pipetting slip, or a bad vial. Re-mix and run again."* |
| `2-2s` | *"Two results are too high (or too low) on the same side. That usually means a steady shift, such as calibration, reagent or control material."* |
| `R-4s` | *"One control is too high and another too low in the same run. That usually means random scatter: mixing, pipetting or a bubble."* |
| `4-1s` | *"Four results in a row sit on the same side of the target and fairly far from it. A slow shift is starting."* |
| `10x` | *"Ten results in a row are on the same side of the target. A small but steady shift has built up."* |

### 8.2 New `src/engine/stats.ts` — Summary Statistics & 20-Point Limit Establishment Wizard

- **`summaryStats(points, target, teaPct?)`:** Computed per `(assay_id, control_lot_id, level)` over `life_of_lot` (cumulative), `last_30_days`, `current_month`, or `current_week`:
  - Includes `accepted` and `warning` results. Excludes `rejected`, `voided`, and rows flagged `exclude_from_stats = 1` (Senior Scientist+ with reason).
  - Formulas: `n`, observed `mean`, sample `SD` (`n - 1` denominator; `null` if `n < 2`), `CV% = (SD / mean) * 100`, `bias% = ((observedMean - targetMean) / targetMean) * 100`, `sigma = (TEa% - |bias%|) / CV%`, `QGI = |bias%| / (1.5 * CV%)` (shown when `sigma < 4.0`).
- **`establishLimits(provisionalTarget, overlapPoints, config)` (New Control Lot Wizard):**
  - Provisional target entered from package insert: either `(mean, sd)` directly, or `(rangeLow, rangeHigh, rangeBasis: '2SD' | '3SD')` where `sd = (rangeHigh - rangeLow) / 4` (for `±2 SD`) or `÷ 6` (for `±3 SD`).
  - Gate check: requires `>= minPoints` (default `20`) accepted/warning points across `>= minDistinctDays` (default `10`, lab local timezone).
  - **One-pass outlier exclusion:** Exclude points with `|point.value - provisionalMean| > 3 * provisionalSd` (single pass only).
  - Outputs: `nIncluded`, `nExcluded`, `excludedPoints[]`, lab-established `mean`, sample `sd`, `cvPct`, delta vs. provisional & prior lot targets.
  - Approval by `qc_policy.approve` (Quality Manager / Deputy Director / Director) promotes status to `lab_established`, closes the prior limit version's `effective_to`, and applies **going forward only** (historical observations keep their pinned `target_id`).
  - Editing Mean/SD on an already `in_use` lot requires: mandatory `reason` + Senior Scientist+ proposal + Deputy Director / Director approval.

### 8.3 New `src/engine/investigator.ts` — "Why Did It Fail?" Root-Cause Triangulation (`suspect-rules`)

Combines Agent 3's **exact weighted point table**, Agent 2's **4-FK triangulation matrix** (`instrument_id`, `reagent_lot_id`, `control_lot_id`, `active_calibration_id`), Agent 1's **cross-assay correlation**, and the existing repo's **EP26 cumulative drift**, **cold-chain excursion**, and **QGI** signals:

| Observed Diagnostic Signal (Past 7 Days / 24 h Cross-Check) | Suspect Category | Points | Recommended First Action |
| :--- | :--- | :---: | :--- |
| Reagent lot changed within the last 5 runs of this assay | `Reagent` | `+3` | Compare against previous lot & verify EP26 lot-to-lot drift |
| Other assays on the same reagent lot (any instrument) also failing or shifted the same way | `Reagent` | `+3` | Inspect shared reagent batch stability; consider quarantine |
| Active **EP26 cumulative drift alert** (`|Δcum| > CD`) on this assay/lot *(existing repo)* | `Reagent` | `+3` | Review EP26 baseline drift chart & swap to verified backup lot |
| Active **cold-chain temperature excursion** on reagent's storage unit *(existing repo)* | `Reagent` | `+3` | Inspect storage log duration & quarantine affected reagent lots |
| Reagent on-board days `> 80%` of `open_stability_days` | `Reagent` | `+1` | Check onboard stability/volume; prepare fresh reagent bottle |
| Control lot or vial changed within the last 5 runs | `Control material` | `+3` | Verify assigned lot targets & reconstitution procedure |
| Other analytes on the same control lot and level shifted the same way | `Control material` | `+3` | Thaw or reconstitute a fresh control vial and re-test |
| Only one level failing while the other level passes | `Control material` | `+2` | Inspect the failing level's vial handling, volume, and expiry |
| Control vial open longer than its `open_stability_days` | `Control material` | `+2` | Discard expired open vial; open & verify fresh vial |
| Calibration done since the last accepted run | `Calibration` | `+3` | Review calibration factor/slope, `r²`, and calibrator lot |
| Latest calibration `failed` or `pending_review` | `Calibration` | `+3` | Repeat/countersign calibration using active calibrator lot |
| Calibration older than `calibration_interval_days`, or none on record | `Calibration` | `+2` | Run fresh calibration using active calibrator lot |
| Calibrator lot changed at the latest calibration | `Calibration` | `+1` | Check calibrator lot expiry, preparation, and reconstitution |
| `>= 40%` of this instrument's assays rejected in the same session | `Instrument` | `+4` | Inspect lamp intensity, incubator temp, water quality, probes/fluidics |
| Maintenance, service, lamp, or repair event in the last 3 days | `Instrument` | `+2` | Verify post-maintenance checks & probe/fluidics priming |
| Both levels shifted in the same direction (systematic rule: `2-2s`, `4-1s`, `10x`) | `Calibration`, `Reagent`, `Instrument` | `+1` each | Review QGI (`>1.2` bias vs `<0.8` imprecision) alongside clues |
| Random-type rule fired (`1-3s`, `R-4s`) and no change event found | `Technique` | `+2` | Re-mix vial, check bubbles/pipetting tip, run fresh aliquot |

- **Confidence thresholds:** `>= 6` = **`High`**, `3–5` = **`Medium`**, `1–2` = **`Low`**. Return **Top 3** ranked suspects with 1–3 plain-English evidence sentences, plus the **Snapshot**, **What Changed Since Last Accepted Run**, **7-Day 4-FK Cross-Checks**, and **Error Pattern Summary** (high/low, SD magnitude, random vs. systematic, one level vs. both).
- **Honesty invariant:** Suspects are **investigation leads, never automatic verdicts**. At resolution the scientist selects the **confirmed** root cause (which feeds the Director's Root-Cause Pareto chart). All weights live in one testable config constant (`SUSPECT_RULES`).

### 8.4 New Pure Modules (`rbac.ts`, `inventoryBurnRate.ts`) & Preserved Existing Modules

- **`src/engine/rbac.ts`:** Pure `can(actor, capability, resource)` evaluator implementing the Section 3.5 matrix, custom role overrides, tenant equality, bench scoping, last-Director protection, Deputy Director guard, delegation date-window check, self-void ban, and self-closure soft-rule check.
- **`src/engine/inventoryBurnRate.ts`:** Pure functions computing `computeOpenExpiry()`, `computeStabilityPercentElapsed()`, `computeBurnRate()`, `evaluateStockAlerts()`, and lot eligibility checks for QC/calibration forms.
- **Preserved Existing Pure Modules (zero breaking changes):** `sigma.ts` (Goal Packs `CLIA_2025`, `CAP_NGSP`, `CUSTOM_EFLM`, QGI), `ep26Drift.ts` (pairwise + compounded multi-lot drift + coag exemption), `rcvLookback.ts` (symmetric + asymmetric log-normal 95% RCV), `phiGuard.ts` (18 Safe Harbor blockers + `untrustedDataOnly` envelope), `clia2025Rulebook.ts` (CMS-3355-F 29 new, 5 removed, Blood Bank 100%, 493.1105 retention), `competency.ts` (6-element/5-element PPM, Year-1 cadence, QSO-25-10, ISO Annex A), `capaGate.ts` (5-point release gate), `csvParser.ts`, and `auditChain.ts` (canonical sorted-key JSON SHA-256 chain).

---

## 9. Closed-Loop Investigations, CAPA, Escalation Timers & Atlassian Native Integration

### 9.1 Unified Tickets (`tickets`) Synced 1:1 With `capa_records` & Jira Issues

- **Types:** `qc_failure`, `calibration_failure`, `stock_request`, `instrument_issue`, `other` (plus existing CAPA sources: `WESTGARD_REJECT`, `PT_FAIL`, `LOT_DRIFT`, `TEMP_EXCURSION`, `COMP_LAPSE`).
- **Severities:** `low`, `medium`, `high` *(default for `qc_failure`)*, `critical`.
- **Lifecycle Enum:** `open` → `acknowledged` → `investigating` → `resolved` → `closed` *(plus `reopened`)*.
- **Automatic Assignment:** Round-robin across active `senior_scientist` users assigned to the affected instrument (`instrument_staff`), falling back to `deputy_director`, then `director`.
- **Escalation SLA Hop Timers (configurable `ticket_ack_minutes`, default `60 min`):**
  - If unacknowledged after `60 min`, `escalation_level` increments and reassigns up one level: **Senior Scientist → Deputy Director → Director** (another 60 min per hop), notifying at every hop and logging a `ticket_events` entry.
- **Ticket Detail Page Contents:** Incident number, status/severity badges, all linked QC attempts (values, Z-scores, rules fired), reagent/control/calibrator lot metadata & expiry state, calibration summary, **"Why Did It Fail?" Root-Cause Investigator Panel**, Levey-Jennings chart snapshot, timeline of comments/`@mentions`/events (`ticket_comments`, `ticket_events`), evidence attachments, **post-escalation recovery QC entry form**, and resolution/CAPA form.

### 9.2 Guided 6-Category Troubleshooting Checklist (Agent 1 — Extensible)

Investigators work through structured diagnostic prompts (distinguishing **Suspected Cause** vs. **Confirmed Root Cause**):

| Category | Checklist Items |
| :--- | :--- |
| **A. Reagent-related** | Expired · Incorrect storage · Contamination · Deterioration · Incorrect preparation · Reagent lot change · Insufficient volume |
| **B. QC material-related** | Expired · Incorrect reconstitution · Improper storage · Stability exceeded · Incorrect handling · New QC lot introduced · Material deterioration |
| **C. Calibration-related** | Calibration failure · Incorrect calibrator · Calibrator lot problem · Calibration overdue · Calibration performed incorrectly |
| **D. Equipment-related** | Malfunction · Temperature instability · Probe obstruction · Pipetting problem · Maintenance issue · Instrument error |
| **E. Human / procedural** | Incorrect preparation · Wrong material selected · Data-entry error · SOP not followed · Operator error |
| **F. Unknown / other** | Documented undetermined investigation or lab-configured category |

### 9.3 CAPA, Effectiveness Verification, Patient-Impact Review & Closing Rules

Every investigation resolution captures:
1. **Confirmed root-cause category** (`reagent | control_material | calibration | instrument | technique | environment | other`) — feeds the Director's Root-Cause Pareto chart.
2. **Immediate corrective action** (e.g., replace reagent, replace QC material, repeat calibration, perform maintenance, retrain personnel, review SOP, quarantine affected batch, request manufacturer investigation).
3. **Preventive action**, responsible person, target completion date, and supporting evidence attachments.
4. **Link to passing post-intervention recovery QC run** (`repeat_qc_run_id`, `repeat_qc_verified = 1`).
5. **Mandatory Patient-Impact Review** (`patient_impact_json`):
   - *Do patient results reported since the last accepted QC need review or repeat?* (`yes | no`)
   - Notes (hint: `"Do not type patient names."`), aggregate `count_reviewed`, `count_repeated`.
   - Seamlessly pairs with the **existing 95% Symmetric / Log-Normal RCV Opaque-Accession Lookback** (`capa_lookback_specimens`, e.g., `ACC-2026-0412`) and `42 CFR 493.1291(k)` clinician notification logging.
6. **Authorized closing & Assay Unlock:**
   - **Low / Medium / High tickets:** `senior_scientist` or above can resolve & close (`qc.close_ticket`).
   - **Critical tickets:** Require verification & sign-off by `deputy_director` or `director` (`qc.approve_critical`).
   - **Self-closure soft rule:** Show warning & audit flag if `raised_by === actor.accountId` with no second reviewer.
   - **Distinct completion states:** Track `Investigation Resolved`, `QC Acceptable`, and `Assay Cleared for Routine Use` explicitly — LabVigil never makes automated clinical patient-release decisions.

### 9.4 Atlassian Native Integration (Graceful Standalone Degradation)

- **Jira Cloud (`jiraClient.ts`):** Syncs escalated `qc_failure`, `calibration_failure`, `LOT_DRIFT`, `TEMP_EXCURSION`, `PT_FAIL`, and `COMP_LAPSE` incidents into real Jira tickets via `api.asUser()` (fallback `api.asApp()`, then local synthetic key if REST unavailable).
- **`jira:issuePanel` (`CapaPanelView.tsx`):** Embeds live QC context, suspect clues, checklist, RCV lookback, and 5-point Release Gate directly inside Jira tickets.
- **`jira:workflowValidator` (`capaGate.ts`):** Blocks Jira transitions to `Done` (`CAPA_GATE_BLOCKED`) until all 5 checks pass (substantive RCA >= 12 chars rejecting bare `"clerical error"`, passing recovery QC, patient-impact/lookback review complete, supervisory sign-off, Zero-PHI check). Mirrored by In-App Pre-Flight Gate when validator isn't attached.
- **Confluence Cloud (`confluenceClient.ts`):** Links relevant lab SOP pages to assays/tickets and publishes Zero-PHI Inspection & CAPA Evidence Packs as Storage XHTML (falls back cleanly to downloadable Markdown/XHTML/JSON).
- **Teamwork Graph (`twgClient.ts`):** Preserves dual `atlassianTeamsBySpace` + `jiraSpaceWorkItems` queries with HTTP-200 error detection and Jira REST + JQL fallback.
- **Standalone resilience invariant:** If Jira or Confluence REST is unavailable, LabVigil's core Forge SQL QC, inventory, calibration, ticket, and sign-off workflows remain **100% operational**.
- **Rovo AI, Skills & MCP Expansion (Zero-PHI, Read-Only Safety):**
  - Keep existing 8 actions + 6 read-only MCP tools intact; add **4 new read-only actions** to `rovoRouter.ts`, `manifest.yml`, `labvigil-qa-director`, and `labvigil-mcp`:
    1. `get-calibration-status` (valid/expiring/overdue/pending_review per assay)
    2. `get-inventory-burnrate` (remaining units, estimated QC runs/days left, expiry/stability warnings)
    3. `inspect-failure-suspects` (returns deterministic `investigator.ts` ranked suspects + evidence)
    4. `get-weekly-review-status` (review packet KPIs, pending/overdue weeks, exception counts)
  - All free-text outputs returned to Rovo stay wrapped in `{ untrustedDataOnly: true, text }`. Rovo **never** declares a confirmed root cause or approves sign-offs/CAPAs.

---

## 10. Weekly Director Review, Cryptographic Sign-Off, Management Dashboard & 12 Reports

### 10.1 Weekly QC Review Builder & 6-Part Packet (`weekly_reviews`)

- Generated automatically by `weekly-review-builder` at the end of each lab week (using `labs.timezone` & `week_start_day`, default Monday; DST-safe).
- **Zero-QC weeks:** Still generate a weekly review showing missed scheduled QC events (never silently skipped!).
- **Due date:** Configurable `review_due_days` (default `3` days after week end); overdue triggers escalating reminders to Director & Deputy Director.
- **Status Enum:** `open` → `pending_review` → `under_review` → `returned` | `signed` | `signed_with_exceptions`.
- **6-Part Review Packet (immutable JSON snapshot on signing):**
  - **(A) KPIs:** QC events scheduled vs. completed, first-attempt pass %, retries & `"Passed after retry"` count, escalations, missed/late QC, open & closed tickets, outstanding CAPA, calibrations & failures, reagent/control lot changes, stock alerts.
  - **(B) Per-Instrument & Assay Table:** `n`, observed mean, sample SD, CV%, bias% vs target, Sigma (if TEa set), QGI, rules fired, status, direct drill-down link to full Levey-Jennings chart and individual observations. Highlight repeated warnings, rejections, significant shifts/trends, rising CV, and post-CAPA performance.
  - **(C) Exceptions:** Every rejection, retry, and escalation with corrective action and outcome.
  - **(D) Missed or Late QC:** Every overdue/missed slot with responsible duty roster.
  - **(E) Changes:** Reagent/control/calibrator lot changes, calibrations, target mean/SD changes, instrument maintenance events.
  - **(F) Reviewer Comment Box & Electronic Signature Block.**

### 10.2 Section-Open Tracking, Cryptographic Sign-Off & Amendments

- **Section-open enforcement (`weekly_review_sections`):** The **Sign** button stays disabled until the reviewer has opened **every instrument section** in the packet (persisted per `(review_id, instrument_id, opened_by, opened_at)`).
- **Review Actions:**
  1. `Sign off` (requires attestation `"I have reviewed this week's QC and approve"` + optional Lab Sign-Off PIN if enabled).
  2. `Sign off with exceptions` (tags specific unresolved exceptions + comment).
  3. `Return for correction` (mandatory comment directed to a named user; does NOT lock the week).
- **Permanent Locking & Amendments (`weekly_review_amendments`):** Once signed, the review snapshot & `snapshot_hash` (SHA-256) are **permanently immutable** and chained into `audit_ledger`. Subsequent corrections create a new linked **Amendment** entry requiring Director approval and full audit logging. If `require_dual_weekly_signoff = true`, track both Deputy Director and Director signatures sequentially.

### 10.3 Director Management Dashboard

Provides executive oversight without decorative clutter:
- Overall QC compliance % and **first-attempt pass rate %** & failure rate %.
- **Root-Cause Pareto Chart (inline SVG)** from confirmed ticket root causes.
- **At-Risk Assays Table** (assays with rising rolling CV%, falling Sigma `< 4.0`, or repeated warnings/rejections).
- Most problematic equipment (by rejection & maintenance event count).
- Reagent lots & QC material lots associated with the most incidents.
- Outstanding investigations, overdue CAPAs, calibration compliance %, stock availability & expiring lots, and Weekly Review status.

### 10.4 Twelve Downloadable Reports + Inspection Pack (ZIP) — Client-Side Zero-Egress

All reports stamp **laboratory identity, accreditation no., reporting period (lab-local TZ), generation timestamp, and sign-off/approval status**. Generated strictly inside the browser (CSV, JSON, styled print-PDF via `@media print`, SVG-to-PNG canvas conversion, and zero-dependency client-side ZIP assembly — zero external egress):

1. Daily QC report
2. Weekly QC summary
3. Monthly QC performance report
4. Levey-Jennings chart report (`PNG` / `PDF` / `CSV`)
5. Westgard violation report
6. Reagent lot history (incl. EP26 cumulative drift & quarantine logs)
7. QC material lot history (incl. target versions & limit establishments)
8. Calibration history
9. Equipment performance & maintenance report
10. Investigation & CAPA report (incl. patient-impact & RCV lookback)
11. Inventory, burn-rate & expiry report
12. Personnel activity & competency report
- **Plus:** Audit Ledger Extract (`CSV` / `JSON` w/ SHA-256 chain status) and **Inspection Pack (`ZIP`)** bundling signed weekly reviews, Levey-Jennings chart snapshots, calibration logs, lot/stock records, CAPA dossiers, and SHA-256 audit verification proof for any selected date range.

---

## 11. Centralized Notifications & 7 Idempotent Forge Scheduled Jobs

### 11.1 Notification Event Matrix & Zero-Egress Channel Interface

All notifications emit through an abstract `NotificationChannel` interface:
- **v1 Active Zero-Egress Adapters:** `InAppNotificationChannel` (writes `notifications` table — header bell, unread count, priority badge, read/unread toggle, history, deep link to exact record) + `JiraNotificationChannel` (posts comments/`@mentions` on linked Jira tickets where applicable) + `ConfluenceReviewChannel` (optional digest/report summary publishing).
- **Future v1.2+ Plug-In Adapters (interface ready, NOT wired externally in v1):** `EmailChannel`, `SmsChannel`, `WhatsAppChannel`.
- **Mute rules (`notification_prefs`):** Users can mute non-critical notifications; **QC failures, escalations, and weekly review reminders CANNOT be muted**.

| Event | Recipient(s) | Priority | v1 Channel(s) |
| :--- | :--- | :---: | :--- |
| Daily QC due in 15 min | Staff assigned to instrument (`instrument_staff`) | Normal | In-app |
| QC overdue (grace period passed) | Scientists+ on instrument + Senior Scientist | High | In-app + Jira Digest |
| QC failed | Performing scientist + Senior Scientist on duty | Critical | In-app *(unmutable)* |
| Retry limit reached | Performing scientist + Senior Scientist + Quality Mgr | Critical | In-app + Jira issue *(unmutable)* |
| Ticket created / assigned | Assignee | High | In-app + Jira `@mention` |
| Ticket unacknowledged (escalation hop) | Next level up (Sr Sci → Dep Dir → Dir) | Critical | In-app + Jira `@mention` *(unmutable)* |
| Ticket resolved / closed | Raiser (+ Dep Dir & Dir if Critical) | Normal | In-app + Jira comment |
| Calibration due in 3 days / overdue | Scientists+ for assay | Medium | In-app |
| Calibration failed | Quality Manager + Senior Scientist | High | In-app + Jira issue |
| Low stock (`25%`, `10%`, `< 7 days`) | Inventory Officer + Scientists+ + Sr Scientist | High | In-app |
| Batch expiring (`30`, `14`, `7` days) / `>80%` or `<=48h` open stability | Assigned staff + Inventory Officer | Medium/High | In-app |
| Batch expired / quarantined / no usable lot | Scientists+ + Senior Scientist + Inventory Officer | Critical | In-app + Jira Alert *(unmutable)* |
| Requisition submitted / approved / rejected / received | Requester + Approving Officer(s) | Normal | In-app |
| Weekly review ready / due soon / overdue | Director + Deputy Director + Quality Mgr | High | In-app *(unmutable)* |
| Person invited / role or capability changed | Affected user + Director | Normal | In-app |
| Daily Digest (`07:00` lab-local time) | Active staff (scoped to bench/role) | Info | In-app summary card |
| Audit hash chain check failure | Platform Admin + Directors | Critical | In-app *(unmutable)* |

### 11.2 Seven Idempotent Forge Scheduled Jobs (`scheduled_job_runs`)

Mapped strictly to Forge's allowed `scheduledTrigger` intervals (`fiveMinute`, `hour`, `day`) dispatching to `async-worker-fn`. Every job is **safe to run twice (idempotent)**, checks lab local timezone via `Intl.DateTimeFormat`, respects `labs.status === 'live'`, and logs `(job_name, lab_id, window_key, started_at, finished_at, status, summary_json)` in `scheduled_job_runs`:

| Forge Trigger | Job Name | Cadence | Exact Responsibility |
| :--- | :--- | :--- | :--- |
| `fiveMinute` | `generate-qc-events` | Every 5–15 min (idempotent slot key) | Creates `qc_events` for today's & next slots; marks `overdue` past grace & `missed` at lab-local end of day; skips `out_of_service`/`under_maintenance`/`retired` instruments |
| `fiveMinute` | `ticket-timers` | Every 5 min | Moves unacknowledged tickets up the escalation chain (`Sr Sci → Dep Dir → Dir`) when `now >= ack_due_at`, emits hop notifications |
| `hour` | `stock-watch` | Hourly | Recomputes ledger balances & 14-day burn rate; fires 25%/10%/<7d & 30/14/7d expiry & open-stability alerts; auto-marks expired lots; repeats unack low-stock daily & escalates after 3 days |
| `hour` | `calibration-watch` | Hourly | Marks calibrations `expired` when `now >= expires_at`; fires 3-day due-soon alerts |
| `hour` | `weekly-review-builder` | Hourly | When a lab crosses its local week boundary, generates `weekly_reviews` snapshot (even if 0 QC runs); flags overdue after `review_due_days` & sends reminders |
| `hour` | `daily-digest` | Hourly (fires once at lab-local `07:00`) | Generates single daily digest notification per active user summarizing today's due QC & open alerts |
| `hour` | `schema-watchdog` *(existing)* | Hourly | Short-circuits on `kvs.get('schema:v024')`; guarantees schema readiness |
| `day` | `audit-chain-check` | Daily | Replays full SHA-256 `audit_ledger` hash chain per lab; alerts Platform Admin & Directors immediately if tampering/break detected |

---

## 12. Forge SQL Additive Schema Blueprint (`v013`–`v024`, TiDB-Compliant)

### 12.1 Preservation & TiDB Rules

- **Do NOT alter or drop `v001`–`v012`.** Keep existing table names and data intact.
- Upgrade KVS schema marker from `schema:v012` → `schema:v024`.
- All new tables follow Forge SQL TiDB rules: `VARCHAR(36)` UUID PKs, **no `FOREIGN KEY` DDL**, **no multi-statement transactions**, UTC `DATETIME`/`TIMESTAMP` columns, `created_at`, `created_by`, `updated_at`, `lab_id VARCHAR(36) NOT NULL` (except global starter `analytes` where `lab_id` is nullable), and explicit secondary indexes on `(lab_id, ...)`.
- Zero PHI column names (`patient_name`, `patient_id`, `dob`, `ssn`, `mrn` forbidden — enforced by CI test `tests/schemaNoPhi.test.ts`).

### 12.2 Additive Migrations (`src/storage/migrations.ts`)

| Migration | Tables Created / Extended | Key Columns, Enums & Unique Indexes |
| :--- | :--- | :--- |
| **`v013_labs_and_platform_admins`** | `labs`, `platform_admins`, `lab_memberships`, `role_definitions`, `role_delegations`, `user_signoff_pins` | `labs` (profile, `timezone`, `week_start_day`, `settings_json`, `onboarding_state_json`, `status`, `support_access_enabled`, `support_access_expires_at`); `lab_memberships` unique `(lab_id, user_id)`, `role`, `status`, `assigned_benches_json`, `capability_overrides_json`; `role_delegations` (`from_user, to_user, scope, starts_at, ends_at`); `user_signoff_pins` (salted PBKDF2/scrypt `pin_hash, pin_salt, failed_attempts, locked_until`) |
| **`v014_departments_and_instruments`** | `lab_departments`, `instruments`, `instrument_slots`, `instrument_staff`, `instrument_events` | `instruments` (`equipment_code, manufacturer, model, serial_no, type, department, operating_days_json, status, status_reason, version`); `instrument_slots` (`label, due_time, grace_minutes`); `instrument_staff` unique `(lab_id, instrument_id, account_id)`; `instrument_events` (`kind, at, note`) |
| **`v015_analytes_and_panels`** | `analytes`, `test_panels`, `panel_analytes`, `assay_control_assignments` | `analytes` (`lab_id` nullable for global starter catalog, `code, name, default_unit, department, is_calculated`); `panel_analytes` unique `(panel_id, analyte_id)`; `assay_control_assignments` (`assay_id, level, control_lot_id, active_from, active_to`) |
| **`v016_extend_v001_v005_multi_tenant`** | Additive `ALTER TABLE` on existing `v001`–`v012` tables | Adds `lab_id VARCHAR(36) NOT NULL DEFAULT 'default-lab'` across existing operational tables + indexes; adds `instrument_id, analyte_id, method, analytical_principle, unit, decimals, range_low, range_high, calibration_interval_days, onboard_stability_days, max_retries_override, default_reagent_product_id, default_calibrator_product_id, reporting_status, active` to `lab_assays`; adds `opened_at, onboard_at, open_stability_days, open_expiry, status` to `qc_control_lots`; adds `target_status, source_range_basis, n_points, proposed_by, reason` to `qc_control_limit_versions`; adds `qc_event_id, session_id, attempt_no, parent_run_id, calibration_id, client_request_id (UNIQUE), trigger_kind, post_escalation_run, comment` to `qc_runs`; adds `opened_at, onboard_at, open_stability_days, open_expiry` to `reagent_lots` |
| **`v017_inventory_products_and_lots`** | `inventory_products`, `product_assays`, `inventory_lots` | `inventory_products` (`category, units_per_pack, unit_label, open_stability_days, alert_pct_1, alert_pct_2, alert_days, default_unit_cost, currency`); `product_assays` (`units_per_qc_level, units_per_calibration`); `inventory_lots` unique `(lab_id, product_id, lot_number)`, `expiry_date`, `opened_at`, `open_expiry`, `storage_unit_id`, `status`, `version` |
| **`v018_stock_ledger_and_alerts`** | `stock_ledger`, `stock_alerts` | `stock_ledger` (**append-only**: `lot_id, at, kind, delta_units, ref_type, ref_id, actor_account_id, reason, note`; unique idempotency index on `(lab_id, lot_id, ref_type, ref_id)` for auto-debits); `stock_alerts` (`lot_id, alert_type, threshold_key, acknowledged_by, acknowledged_at, escalation_count`) |
| **`v019_requisitions`** | `requisitions`, `requisition_lines` | `requisitions` (`number, status, ticket_id, requested_by, validated_by, approved_by, needed_by, supplier, urgency, justification, currency, total_estimated_cost, version`); `requisition_lines` (`product_id, packs_requested, packs_received, estimated_unit_cost`) |
| **`v020_calibrations`** | `calibration_schedules`, `calibrations` | `calibrations` (`assay_id, instrument_id, calibrator_lot_id, reagent_lot_id, performed_at, performed_by, reason, calibration_type, factor_or_slope, r_squared, values_json, acceptance_criteria, outcome, status, expires_at, reviewed_by, reviewed_at, remarks, attachments_json`) |
| **`v021_qc_events_and_values`** | `qc_events`, `qc_values` | `qc_events` unique `(assay_id, slot_id, event_date)` *(for scheduled events; nullable `slot_id` for triggered events)*, `trigger_kind, due_at, status, attempts_count, cleared_at, cleared_by`; `qc_values` (`run_id, level, control_lot_id, target_id, measured_value, z_score, exclude_from_stats, exclude_reason, void_reason, voided_by, voided_at`) |
| **`v022_tickets_and_capa_extensions`** | `tickets`, `ticket_comments`, `ticket_events`, `attachments` | `tickets` (`number, type, severity, status, title, assay_id, instrument_id, qc_event_id, lot_id, linked_capa_key, jira_issue_key, raised_by, assigned_to, escalation_level, ack_due_at, acknowledged_at, resolved_at, closed_at, checklist_json, suspected_root_cause, suspects_json, root_cause, corrective_action, preventive_action, preventive_owner, target_completion_date, effectiveness_verified, patient_impact_json, version`); `attachments` (Forge-stored metadata / Confluence / Jira attachment ref) |
| **`v023_weekly_reviews`** | `weekly_reviews`, `weekly_review_sections`, `weekly_review_amendments` | `weekly_reviews` unique `(lab_id, week_start)`, `status, due_at, snapshot_json, snapshot_hash, signed_by, signed_role, signed_at, meaning, pin_verified, comment, returned_to`; `weekly_review_sections` unique `(review_id, instrument_id, opened_by)`; `weekly_review_amendments` (`review_id, reason, payload_json, approved_by, approved_at`) |
| **`v024_notifications_and_jobs`** | `notifications`, `notification_prefs`, `scheduled_job_runs` | `notifications` (`recipient_account_id, type, priority, title, body, entity_type, entity_id, read_at`); `notification_prefs` (`account_id, event_type, muted`); `scheduled_job_runs` unique `(job_name, lab_id, window_key)` |

### 12.3 Mandatory `ScopedRepo(labId, actor)` Pattern

Every backend resolver and service **must** instantiate `createScopedRepo(labId, actor)` rather than executing raw SQL against tables:
1. Validates `labId` is non-empty and verifies `actor` holds an `active` membership in `labId` (or opt-in read-only `platform_admin` support access).
2. Automatically injects `WHERE lab_id = ?` on every `SELECT` / `UPDATE` and `lab_id` on every `INSERT`.
3. Checks `can(actor, capability, resource)` before any mutation and appends an audit entry (`audit_ledger` chained with SHA-256 `prev_hash` → `entry_hash`) including `actor_account_id`, `role_at_action`, `before_json`, `after_json`, `reason`, and `action`.
4. Uses `WHERE id = ? AND lab_id = ? AND version = ?` optimistic locking on mutable workflow records (`lab_assays`, `inventory_lots`, `tickets`, `capa_records`, `requisitions`).

---

## 13. Bench-Ready Clinical UX, Inline SVG Charts & Accessibility Specification

### 13.1 Visual Identity & Anti-AI-Template Rules

Extend `design/frontend-design.md` and `static/labvigil-ui/src/styles/tokens.css` (zero external CDNs, local system fonts + tabular monospace figures):
- **Calm, clinical, human aesthetic:** Warm pale-neutral canvas, clean white surfaces (plus true accessible dark mode via CSS custom properties), deep forest/charcoal ink, **one restrained brand hue**, and consistent semantic status colours (**Green** = Passed/Cleared, **Amber** = Warning/Awaiting Action, **Red** = Failed/Critical/Hold, **Blue** = Info/In Progress, **Grey** = Inactive/N/A).
- **Never colour alone:** Every status pairs **colour + word + icon**.
- **Explicitly banned:** Purple-to-blue gradients, glassmorphism, emoji as UI icons, rows of identical rounded stat cards filled with meaningless numbers, stock illustrations, and decorative blobs. Use one consistent SVG icon set (`Icons.tsx`); every pixel earns its place.
- **Plain language first:** Say what a screen is for (*"Today's quality checks"*, *"Not cleared for patients"*). Place a **"What does this mean?"** tap target next to every technical term (QC, Westgard, Levey-Jennings, 1-2s, 2-2s, R-4s, 4-1s, 10x, SD, CV%, Sigma, QGI, EP26, RCV, Calibration, Lot, Onboard Stability, CAPA) showing one everyday sentence (using Section 8.1 messages for rules).
- **One primary action per screen** always visible; after every action show the clear next step (*"Result saved. Next: ALT Level 2"*).
- **Educational empty states:** Explain what belongs there with the direct button to add it. No blank pages, no fake numbers.
- **Externalized copy:** Put all UI strings inside `static/labvigil-ui/src/i18n/en.ts` from day one (English only in v1).

### 13.2 Bench-Ready Responsiveness, Accessibility & Performance Targets

- **360 px mobile width verified** (desktop comprehensive management dashboards; phone prioritizes Daily QC, fast result entry, notifications, investigation updates, stock alerts, and approvals).
- **Glove-ready touch targets:** Minimum `44 × 44 px` interactive controls.
- **Keyboard-only QC entry:** `Enter` moves down/next across panel levels; clear focus rings; numeric keypad (`inputMode="decimal"`) on phones.
- **WCAG 2.2 AA contrast** (Lighthouse Accessibility score `>= 90`).
- **Units & timezone:** Display units next to every value; display every timestamp in the **laboratory's local timezone** (stored in UTC).
- **Free-text safety hint:** Under every free-text field render: *"Do not type patient names."*
- **Performance targets:**
  - Today board with **300 assays** loads in **`< 2 s`** on slow mobile connections.
  - QC submit evaluates and responds in **`< 500 ms`**.
  - Chart rendering **1,000 points per level** completes in **`< 300 ms`**.

### 13.3 Role-Adaptive Navigation Architecture

- **Desktop:** Clean left sidebar. **Phone (`<= 640 px`):** Sticky bottom tab bar (prioritizing Today, Charts, Stock, Tickets, Alerts/More).
- Visibility adapts strictly to server-verified capabilities (`can()`), while server APIs enforce every check regardless of UI visibility:
  1. **Overview / Today (Daily QC Bench)** — Traffic-light readiness board, fast panel entry drawer, my tasks, alert strip.
  2. **Charts & Analytics** — Levey-Jennings, Combined Z-Score, Youden Plot, Rolling 30-day Sigma/QGI, Historical Lot & Analyzer Comparison, EP26 Lot Drift.
  3. **Stock & Requisitions** — Tab 1: Active/Quarantined Lots, remaining bars, onboard stability countdowns, `"Log Patient Test Count"` quick-sync, Receive Lot; Tab 2: Stock Alerts & Requisition Pipeline (`draft → received`) with `"Receive Into Inventory"` prefill.
  4. **Calibrations** — Schedule & status list (valid, expiring, overdue, pending countersign), Record Calibration form, Review Queue, chronological history.
  5. **Investigations / Tickets** — Filterable queue (mine, open, severity, type), Ticket detail w/ Root-Cause Investigator panel, 6-category checklist, timeline, post-escalation QC entry, resolution + Patient-Impact / RCV Lookback, Jira link & 5-point gate.
  6. **Weekly Reviews** — Weekly packet list, 6-part packet viewer w/ section-open tracking, PIN/attestation sign-off, Amendments.
  7. **Director Dashboard** *(Quality Mgr / Dep Dir / Dir)* — Compliance KPIs, first-attempt pass %, Root-Cause Pareto SVG, At-Risk Assays, batch incidents.
  8. **Lab Readiness** *(preserved existing module)* — CLIA 2025 PT streaks, ISO 15189 Annex A POCT comparability, Cold-Chain Excursions, 6-Element Staff Competency.
  9. **Setup & Catalog** — 10-step Onboarding Checklist, Instruments & Slots, Maintenance Events, Panels, Analytes & Assays, Starter Presets, Control Lots & 20-Point Limit Establishment Wizard, CSV Bulk Imports.
  10. **People & Settings** *(Dep Dir / Dir / authorized QM)* — Personnel directory, Jira User Picker invites, role/capability editor, bench scoping, delegations, Lab Sign-Off PIN setup, retry caps, timers, alert thresholds, opt-in support access toggle.
  11. **Audit & Reports** — Searchable SHA-256 append-only audit log w/ `"Verify Hash Chain"`, **12 Downloadable Reports**, Confluence Evidence Pack publisher, and **Inspection Pack (ZIP)** exporter.
  12. **Platform Console** *(Platform Admins only)* — Tenant list, create lab & invite Director, status control, onboarding progress, read-only opt-in support access.

### 13.4 Pure Local Inline React SVG Chart Suite (Zero External CDN, `< 300 ms` at 1,000 pts)

Memoize SVG paths and decimate/cluster hover hit-targets cleanly so 1,000 points render in `< 300 ms`:
- **`LeveyJenningsSvg.tsx` (upgraded):**
  - X-axis toggle: **Run Time** vs. **Run Order**. Y-axis toggle: **Measured Value** vs. **Z-Score**.
  - Horizontal lines & shaded bands: Mean, `±1 SD`, `±2 SD`, `±3 SD`.
  - Modes: **One chart per control level** + **Combined Z-score chart** for all levels.
  - Point encodings: Accepted (**filled dot**), Warning (**amber dot**), Rejected (**red hollow ring**), Voided (**grey cross, hidden by default toggle**). **Retries connect to their initial failed attempt with a thin line.**
  - **Labelled vertical event markers:** Reagent lot change, control lot/vial change, calibration (`"post-calibration"` badge on first subsequent QC), instrument maintenance/lamp/service event, ticket opened/closed, target Mean/SD change. Clearly distinguish distinct control lot / target-version periods rather than misleadingly plotting unrelated populations together.
  - Controls: `7d`, `30d`, `90d`, `Lot Lifetime` presets; filters (date range, instrument, assay, QC material, QC lot, reagent lot, control level); events toggle; hover/tap tooltip (value, Z, rules fired, person, lots, attempt no., calibration ref); click point → full detail drawer; export `PNG`, `PDF`, `CSV`.
  - Side panel: `n`, observed mean, sample SD, CV%, bias%, Sigma, QGI, and list of rules fired.
- **`YoudenPlotSvg.tsx` (new, Agent 2):** Scatter plot of **Level 1 Z-score (X-axis)** vs. **Level 2 Z-score (Y-axis)** with `±2 SD` target box and `45°` systematic-shift diagonal to visually distinguish random error from systematic shift.
- **`HistoricalComparisonPanel.tsx` (new, Agent 1):** Side-by-side comparisons of (1) current reagent lot vs. previous reagent lots, (2) current QC material lot vs. previous QC lots, (3) QC before vs. after calibration, (4) performance across analyzers (`Selectra` vs. `AutoBio`), and (5) assay performance over time.
- **`RootCauseParetoSvg.tsx` (new, Agent 3):** Ordered bar + cumulative % line of confirmed ticket root-cause categories on the Director Dashboard.
- **Preserved & Upgraded:** `SigmaMatrixSvg.tsx` (w/ Goal Pack toggle + QGI pills + rolling 30-day table) and `Ep26DriftSvg.tsx` (pairwise vs. compounded cumulative drift).

---

## 14. Dual Deterministic Seed Cohorts, 12-Step Golden Path, Extra Rules & Definition of Done

### 14.1 Dual Selectable Seed Cohorts (Demo Data Lives Strictly in Seed Script)

Both cohorts load deterministically via one documented UI selector / async worker command — **zero hardcoded demo data in runtime app screens**:

1. **Cohort A — Codegeist Accreditation Cohort *(Preserved 100% Intact)*:**
   - Existing 7 central lab assays (`HBA1C`, `HGB`, `GLU`, `K`, `NA`, `AST`, `INR`) + `POCT-ICU-04`, `HBA1C` seeded at Run 9 `1_2s` warning ready for live Run 10 (`6.24, 9.72`) `2_2s` rejection, 4-lot EP26 `+5.86%` cumulative drift, 18 opaque RCV lookback accessions (`ACC-2026-0412`), `FRIDGE-CHEM-02` excursion, CMS-3355-F PT streaks, 4 staff competency profiles (`STF-MLS-02` overdue hold), and genesis-chained SHA-256 audit ledger.
2. **Cohort B — Selectra ProM + AutoBio 60-Day Diagnostic Cohort *(Agent 3 §12 + Agent 1 §18)*:**
   - Platform Admin + **Demo Diagnostics Lab** with staff covering every preset role (`Director`, `Deputy Director`, `Quality Manager`, `Senior Scientist`, `Scientist`, `New Scientist / Intern`, `Technician`, `Inventory Officer`).
   - Instruments: **Selectra ProM** (Chemistry: `LFT` & `FLP` panels + calculated analytes) and **AutoBio AutoLumo A2000** (Immunoassay: `TSH`, `fT4`, `fT3`).
   - Inventory: reagent lot per assay (**one at `8%` remaining**, **one expiring in `12 days`**), two control levels with targets, one calibrator lot.
   - **60 days of QC history from a fixed random seed with 3 planted diagnostic stories:**
     1. **Reagent shift:** A new reagent lot for `ALT` and `AST` shifts both levels by **`+1.5 SD`** from the day it is opened → **Expected top suspect: `Reagent`**.
     2. **Control deterioration:** A Level 2 control vial opened **`35 days` ago** (past its `30-day` onboard stability) drifts down across several analytes at Level 2 only → **Expected top suspect: `Control material`**.
     3. **Bad calibration:** A `Total Cholesterol` calibration is marked `failed` and QC shifts systematically afterwards → **Expected top suspect: `Calibration`**.
   - Operational state: 1 signed past weekly review, 1 week `pending_review`, 1 open escalation ticket, 1 low-stock alert (`8%`).

### 14.2 Mandatory 12-Step End-to-End Golden Path (Automated + Manual Verification)

Every step must work end-to-end against persisted Forge SQL (not disconnected mock screens):

1. Platform Admin creates a lab tenant and invites the initial Director.
2. Director completes the setup checklist, configures lab settings, and invites staff of every role. Verify a **Technician cannot open or submit the Requisition Approval action** (server-blocked + audit-logged).
3. Senior Scientist adds **Selectra ProM**, the **LFT panel**, and its assays (`ALT`, `AST`, `ALP`, etc. + calculated parameters skipped from QC).
4. Technician receives a reagent lot (`500 tests`) and a control lot (both enter `quarantine`); Scientist releases them; Senior Scientist enters provisional control targets.
5. New Scientist runs morning LFT QC. Everything passes and the Today board shows **`Cleared for patient testing`** (stock auto-decrements accurately).
6. Next day **ALT Level 2 reads `+3.3 SD`**. Banner says **`Not cleared — do not report patient results for this assay`** and the plain-language `1-3s` message appears. Technician attempts two retries (`max_retries = 2`) with mandatory corrective actions; both fail; **Escalate unlocks**.
7. Escalation creates a synced Ticket (and Jira CAPA if connected) assigned to Senior Scientist. **"Why Did It Fail?" Investigation Panel** ranks a suspect with plain-language evidence.
8. Senior Scientist records a calibration, re-runs recovery QC **from the ticket page** (passes — does not count against `max_retries`), resolves the ticket with confirmed root cause, CAPA, and patient-impact review; Director verifies & unlocks (if critical) — assay returns to **`Cleared`**.
9. Director opens the **Weekly Review**, opens **each instrument section** (confirming Sign stays disabled until all sections opened), and signs with attestation (+ PIN if enabled). Verify **the signed week is permanently locked** against edits.
10. Reagent lot is under `10%` (seeded at `8%`): Scientists are notified → Scientist taps **Escalate for Reorder** → Senior Scientist creates Requisition → Director approves → Technician clicks **Receive Into Inventory** (prefilled!) and receives new lot → `stock_request` ticket closes.
11. **Forbidden actions fail server-side and are audit-logged:** Technician approving a requisition, anyone editing/voiding their own failed QC attempt, user in Lab A opening Lab B's record URL/API.
12. Export the **Inspection Pack (`ZIP`)** for the week; verify the SHA-256 **audit ledger shows every single action above** with `CHAIN_INTACT`.

### 14.3 Seven Mandatory Extra Edge-Case Rules (Must Never Be Missed)

1. **Triggered QC:** Saving a calibration, transitioning a reagent lot to `in_use`, changing a control lot or vial, logging a maintenance event, or returning an instrument from `out_of_service` **automatically creates an unscheduled QC event** (`post_calibration`, `new_lot`, `post_maintenance`, `return_to_service`) for each affected assay and marks it **`Not cleared`** until passing QC.
2. **Expiry blocks use:** A lot past its printed `expiry_date` OR its `open_expiry` **cannot** be picked in the QC form; above **`80%`** of open stability displays an amber warning.
3. **Post-escalation runs:** Submitted **from the ticket page** by its assignee or a Senior Scientist+, numbered as the next sequential attempt, and **do NOT count against `max_retries`**.
4. **Two open reagent lots allowed:** One assay may have two `in_use` reagent lots simultaneously; the QC form explicitly asks which lot was used, and consumption debits that exact lot.
5. **Voiding semantics:** Voiding recalculates statistics and charts, marks the voided point (grey cross, hidden by default), and **never rewrites the saved historical status of other runs** (which record what was shown at the time).
6. **Forward-only target changes:** Changing target Mean/SD applies **going forward only**. Every historical observation permanently retains its pinned `target_id` / limit version.
7. **Zero-QC weeks:** Still generate a Weekly Review packet displaying the missed scheduled events.

### 14.4 Complete 15-Item Definition of Done Checklist

- [ ] **1.** 12-step Golden Path (Section 14.2) passes both as an automated test suite and by manual walkthrough.
- [ ] **2.** All **14 canonical Westgard test vectors** (Section 8.1) pass; `src/engine/` test coverage is **`>= 95%`**.
- [ ] **3.** Every row × role in the Section 3.5 RBAC matrix has an automated server-side test in `can()`.
- [ ] **4.** Multi-tenant isolation tests prove zero cross-lab reads or writes across **every** operational table via `ScopedRepo`.
- [ ] **5.** Every status enum and flow in Sections 3–10 is implemented with **no dead ends** (every state exposes a visible next action), including all **7 extra edge rules** (Section 14.3).
- [ ] **6.** Every mutation writes an audit entry; SHA-256 `audit-chain-check` passes from genesis.
- [ ] **7.** Every notification row in Section 11.1 fires properly; every one of the 7 scheduled jobs is idempotent.
- [ ] **8.** Responsive UI verified at **`360 px`** width; glove-ready `44 px` touch targets; keyboard-only QC grid entry; WCAG 2.2 AA contrast; Lighthouse Accessibility `>= 90`.
- [ ] **9.** Zero patient-identifying fields anywhere (`tests/schemaNoPhi.test.ts` passes + `phiGuard.ts` blocks all 18 Safe Harbor identifiers + `"Do not type patient names."` under free-text inputs).
- [ ] **10.** Plain-language messages (Section 8.1) and `"What does this mean?"` tap targets exist for every technical term.
- [ ] **11.** Strict `Runs on Atlassian` zero-egress compliance preserved (zero external fetch permissions, zero external CDNs, zero paid Forge modules).
- [ ] **12.** All existing Codegeist tests (EP26 drift, Sigma/QGI, RCV lookback, CLIA 2025 PT, POCT Annex A, Cold-Chain, Competency, Confluence Evidence Pack, Teamwork Graph, Rovo/MCP) pass with zero regressions.
- [ ] **13.** `README.md`, `.env.example` (if applicable), `docs/REPO_AUDIT.md`, `docs/DECISIONS.md`, and `docs/PROGRESS.md` are current and accurate.
- [ ] **14.** CI / verification gate green (`npm run typecheck && npm test && npm run build:ui && npm run lint`); zero `TODO`, `FIXME`, `lorem ipsum`, `"coming soon"` labels, dead controls, or console errors in the Golden Path.
- [ ] **15.** Visual design review passes Section 13.1 (calm, clinical, human — does **not** look like a generic AI template).

---

## 15. Hybrid Multi-Agent Workstreams, Ownership Boundaries & M0–M9 Execution Plan

### 15.1 Four Parallel Agent Workstreams (Non-Overlapping File Ownership)

When running a multi-agent team, **freeze TypeScript interface contracts first**, then run workstreams in parallel waves inside strict directory boundaries so agents never overwrite one another's files:

| Workstream | Role | Exclusive Owned Paths | Strict Boundary Rule |
| :--- | :--- | :--- | :--- |
| **Workstream A** | Core Clinical Engine Agent | `src/engine/**`, `tests/engine/**` | **ZERO `@forge/*`, React, DOM, or SQL imports.** Must ship pure TS + >=95% unit test coverage. |
| **Workstream B** | Forge Storage, RBAC, Services & Integration Agent | `src/storage/**`, `src/services/**` *(coordinate `seeder.ts` w/ D)*, `src/index.ts`, `manifest.yml`, `skills/**`, `agent-skills/**` | Strict TiDB single-statement SQL, `ScopedRepo`, `can()`, zero external egress, graceful Jira/Confluence fallback. |
| **Workstream C** | Clinical UI/UX & Inline SVG Charts Agent | `static/labvigil-ui/**`, `design/**` | Zero business logic in components; zero external CDNs; inline SVG only; `en.ts` externalized strings; 360 px & AA contrast. |
| **Workstream D** | QA, Security, Seeds & E2E Verification Agent | `tests/**` *(except `tests/engine/**`)*, `src/services/seeder.ts` *(Cohort B)*, `docs/PROGRESS.md` *(gate audit)* | Owns RBAC matrix test, cross-lab isolation test, no-PHI schema test, 3-story Cohort B seed verification, and 12-step Golden Path. |

### 15.2 Ten Sequential Milestone Gates (`M0` → `M9`)

**Do NOT start milestone `M(n+1)` until milestone `M(n)` passes `npm run typecheck && npm test && npm run build:ui && npm run lint`, updates `docs/PROGRESS.md`, and satisfies its acceptance line.**

| Milestone | Scope & SQL Migrations | Parallel Workstream Split | Hard Acceptance Gate |
| :--- | :--- | :--- | :--- |
| **M0 — Foundation & Repo Audit** | Repo audit, decision/progress logs, `ScopedRepo` skeleton, `tokens.css` light/dark base, `i18n/en.ts`, schema no-PHI test | **B:** `docs/REPO_AUDIT.md`, `DECISIONS.md`, `PROGRESS.md`, `ScopedRepo` stub · **C:** `tokens.css` dark/light + `en.ts` · **D:** `tests/schemaNoPhi.test.ts` + CI check verification | App builds & runs; existing 13 test suites green; `docs/` initialized; no-PHI test passes |
| **M1 — Multi-Tenancy, Onboarding & Unified RBAC** | `v013`, `v016` (additive `lab_id`), Platform Console, 10-step Onboarding Wizard, Jira User Picker invites, 9-role + 23-capability RBAC, delegations, Sign-Off PIN | **A:** `src/engine/rbac.ts` · **B:** `v013`+`v016`, `onboardingService.ts`, PIN PBKDF2/scrypt + `ScopedRepo` · **C:** Platform Console, Onboarding Wizard, People & Settings UI · **D:** Cross-lab isolation tests + full RBAC matrix tests | Platform Admin creates Lab A & Lab B; Director invites all roles; cross-lab access fails on every table; full permission matrix passes |
| **M2 — Equipment, Panels, Assays, Starter Catalog & CSV Import** | `v014`, `v015`, Departments, Selectra/AutoBio presets, slots, duty staff, maintenance events, `is_calculated`, bulk CSV import w/ row-error preview | **B:** `v014`+`v015`, catalog seed presets, bulk CSV resolver · **C:** Setup screens (Instruments, Slots, Panels, Assays, CSV Import Modal) · **D:** Preset clone & bad-CSV row-error tests | Selectra ProM with LFT & FLP set up through UI in `< 10 min`; calculated analytes excluded from QC; bad CSV rows listed with reasons |
| **M3 — Batch Inventory, Onboard Stability, Stock Ledger & Targets** | `v017`, `v018`, Product vs Lot, `quarantine → released → in_use`, dual expiry, append-only `stock_ledger`, patient-tally sync, provisional & 20-pt limit targets | **A:** `inventoryBurnRate.ts` + `establishLimits()` in `stats.ts` · **B:** `v017`+`v018`, `inventoryService.ts`, ledger idempotency, cold-chain link · **C:** Stock Lots tab, Receive modal, Patient-Tally quick-sync, Limit Wizard UI · **D:** Ledger debit, dual-expiry block, `>80%` warn & limit-wizard tests | Receiving 500-test lot, releasing, and logging QC/patient tally updates derived balance idempotently; expiry/quarantine blocks & 20-pt wizard pass |
| **M4 — Pure Westgard Engine (14 Vectors) & Daily QC Bench** | `v021`, upgraded `westgard.ts` + `stats.ts`, `qc_events`, Morning QC Readiness Board, Fast Panel Entry Drawer, offline draft queue, retry-to-lock, append-only voiding | **A:** `westgard.ts` (14 vectors, dual-stream, `7T`, plain messages) + `stats.ts` · **B:** `v021`, QC submit/retry/void service w/ `client_request_id` · **C:** Today/Bench board, Fast Panel Entry Drawer, offline indicator, upgraded `LeveyJenningsSvg` · **D:** 14-vector + `>=95%` coverage + retry-lock + voiding + Cohort A regression tests | All 14 vectors pass; `>=95%` engine coverage; offline draft & `client_request_id` idempotency verified; Demo Steps 5 & 6 work |
| **M5 — Calibration Management & Root-Cause Investigator** | `v020`, calibration recording & countersign, QC auto-linkage, triggered QC (`post_calibration`, `new_lot`, `post_maintenance`), `investigator.ts` weighted scoring + 4-FK + EP26/Cold-Chain | **A:** `investigator.ts` (`SUSPECT_RULES` config) · **B:** `v020`, `calibrationService.ts`, triggered QC hooks · **C:** Calibrations screen, `"Why Did It Fail?"` Investigation Panel, `YoudenPlotSvg`, `HistoricalComparisonPanel` · **D:** 3 planted diagnostic stories tests (Reagent / Control / Calibration top suspect) + cal countersign tests | Seeded Cohort B stories return expected Top #1 suspect; Tech calibration sits `pending_review`; triggered QC fires automatically |
| **M6 — Unified Tickets, Escalation SLA, CAPA Checklist & Atlassian Sync** | `v022`, tickets + comments + events, 60-min hop timers, 6-category checklist, patient-impact + RCV lookback, critical Director verification, Jira/Confluence/Rovo/MCP expansion | **B:** `v022`, `ticketService.ts`, Jira/Confluence/TWG sync, 4 new read-only Rovo/MCP actions · **C:** Tickets list/detail, 6-cat checklist, post-escalation QC form, resolution w/ patient-impact + RCV · **D:** Escalation hop, critical lock, self-void/self-close, Jira gate & Rovo `untrustedDataOnly` tests | Golden Path Steps 7 & 8 work; Jira unavailable fallback still resolves end-to-end; Rovo/MCP returns grounded read-only data |
| **M7 — Weekly Director Review, Cryptographic Sign-Off, Dashboard & 12 Reports** | `v023`, 6-part packet, section-open tracking, PIN/attestation SHA-256 `snapshot_hash`, locked week + Amendments, Director Dashboard + Pareto SVG, 12 reports + Inspection Pack ZIP | **B:** `v023`, `weeklyReviewService.ts`, immutable snapshot & amendments · **C:** Weekly Review portal, Director Dashboard + `RootCauseParetoSvg`, Audit & 12 Reports + client-side ZIP export · **D:** Zero-QC week, section-open gate, immutability, amendment, PIN rate-limit & ZIP export tests | Golden Path Step 9 works; signed week cannot be edited; all 12 reports & Inspection Pack ZIP export cleanly offline |
| **M8 — Stock-Out Requisition Loop, Notifications & 7 Scheduled Jobs** | `v019`, `v024`, Requisition pipeline (w/ optional costing & `"Receive Into Inventory"` prefill), Notification Center + `NotificationChannel` interface, 7 idempotent Forge `scheduledTrigger` jobs | **B:** `v019`+`v024`, requisition service, `notificationService.ts`, `jobRunner.ts`, `manifest.yml` triggers · **C:** Requisitions tab, Notification Bell/Center, Mute Preferences, Job Health panel · **D:** All §11.1 notification events + idempotent double-run tests on all 7 jobs | Golden Path Step 10 works; crossing low-stock threshold alerts → req → approve → prefilled receive → ticket closes; all 7 jobs idempotent |
| **M9 — Hardening, Dual Cohorts, Accessibility & Final Golden Path** | Cohort A + Cohort B deterministic seed polish, 360 px mobile pass, keyboard-only entry, WCAG 2.2 AA / Lighthouse ≥90, perf checks (`300 assays <2s`, `1000 pts <300ms`), docs update | **A/B/C:** Perf, contrast, responsive & polish fixes · **D:** Full 12-step Golden Path E2E suite, final regression across all tests, 15-item DoD verification | Demo Step 12 works; **every box in Section 14.4 ticked**; all commands green |

---

## 16. Ready-to-Use Agent Kickoff Prompts & Post-V1 Roadmap

### 16.1 Prompt 1 — Multi-Agent Orchestrator Kickoff Prompt

> Copy and paste this prompt to your lead orchestrator agent with `improvement.md` attached:

```text
You are the Principal Orchestrator for LabVigil (github.com/Aka4real/LabVigil-).
Read improvement.md completely before issuing any task.

Architecture rules (non-negotiable):
1. In-place Atlassian Forge upgrade (nodejs24.x, Forge SQL/TiDB, Jira, Confluence, Teamwork Graph, Rovo/MCP, Vite + React Custom UI). Strict Runs on Atlassian zero external egress.
2. Preserve 100% of existing working clinical/regulatory modules in src/engine/, Forge SQL v001–v012, and existing tests.
3. src/engine/ must have ZERO @forge/*, React, or DB imports.
4. Enforce multi-tenancy with lab_id + ScopedRepo(labId, actor) and RBAC with can(). No foreign keys or multi-statement SQL transactions in Forge SQL.
5. No hard deletes, no patient PHI, no external CDNs, no false compliance claims, no dead buttons or placeholder labels.

Coordinate 4 parallel specialist subagents using the strict directory boundaries in Section 15.1:
- Workstream A (Core Engine): src/engine/**, tests/engine/**
- Workstream B (Forge Storage/Services/Atlassian): src/storage/**, src/services/**, src/index.ts, manifest.yml, skills/**, agent-skills/**
- Workstream C (Clinical UI/Inline SVG): static/labvigil-ui/**, design/**
- Workstream D (QA/Security/Seeds/E2E): tests/** (non-engine), src/services/seeder.ts (Cohort B), docs/PROGRESS.md

Begin at Milestone M0: freeze TypeScript contracts before parallel execution, inspect the repo and write docs/REPO_AUDIT.md, docs/DECISIONS.md, and docs/PROGRESS.md, then advance sequentially M0 → M9. At the end of every milestone, require:
npm run typecheck && npm test && npm run build:ui && npm run lint
Do not advance until all checks pass and docs/PROGRESS.md is updated. Finish only when all 15 Definition of Done items in Section 14.4 are verified.
```

### 16.2 Prompt 2 — Per-Workstream Worker Prompts

**Workstream A — Core Clinical Engine Agent:**
```text
You own src/engine/** and tests/engine/** in LabVigil-. Read improvement.md Sections 1.3, 3.5–3.6, 5.4, and 8.
Strictly ZERO @forge/*, React, DOM, or SQL imports.
Implement/upgrade in order: rbac.ts (23 capabilities, 9 preset roles, last-Director/self-void/delegation checks), inventoryBurnRate.ts, stats.ts (summaryStats + 20-pt establishLimits wizard), westgard.ts (exact 6-decimal math, dual-stream 4-1s/10x, optional 7T, all 14 canonical test vectors, 6 plain-language messages while preserving existing anti-repeat and Sigma modes), and investigator.ts (exact SUSPECT_RULES weighted table + 4-FK triangulation + EP26/Cold-Chain/QGI).
Achieve >=95% test coverage across src/engine/ and pass npm run typecheck && npm test before handing off.
```

**Workstream B — Forge Storage, RBAC, Services & Integration Agent:**
```text
You own src/storage/**, src/services/**, src/index.ts, manifest.yml, skills/**, and agent-skills/** in LabVigil-. Read improvement.md Sections 1.2–1.3, 2.5, 3–7, 9–12.
Preserve v001–v012 intact. Add additive TiDB-compliant migrations v013–v024 (one SQL statement per .execute(), NO FOREIGN KEY DDL, NO multi-statement transactions, VARCHAR(36) UUIDs, optimistic locking, append-only stock_ledger with derived SUM balance, unique client_request_id).
Wrap all data access in ScopedRepo(labId, actor) calling can() and writing SHA-256 hash-chained audit_ledger entries. Add salted PBKDF2/scrypt Lab Sign-Off PIN support, zero-egress NotificationChannel adapters (InApp + Jira + Confluence), 7 idempotent Forge scheduledTrigger jobs, graceful Jira/Confluence fallback, and the 4 new read-only Rovo/MCP actions (get-calibration-status, get-inventory-burnrate, inspect-failure-suspects, get-weekly-review-status). Keep Runs on Atlassian zero egress intact.
```

**Workstream C — Clinical UI/UX & Inline SVG Charts Agent:**
```text
You own static/labvigil-ui/** and design/** in LabVigil-. Read improvement.md Sections 3–7, 9–10, and 13 plus design/frontend-design.md.
Keep Vite base: './', zero external CDNs, and ZERO business logic in React components.
Extend tokens.css (light & dark clinical palette, >=44 px glove-ready touch targets, 360 px mobile bottom tabs + desktop sidebar, anti-AI-template rules) and externalize copy to src/i18n/en.ts with "What does this mean?" help for every technical term and "Do not type patient names." under free-text inputs.
Build the Platform Console, 10-step Onboarding Wizard, Morning QC Readiness Board + Fast Panel Entry Drawer (w/ offline draft queue indicator), upgraded LeveyJenningsSvg (event markers, retries, void toggle, combined Z-score, <300 ms at 1,000 pts), YoudenPlotSvg, HistoricalComparisonPanel, RootCauseParetoSvg, Stock/Patient-Tally/Requisitions tabs, Calibrations, Tickets w/ Investigator Panel & 6-category checklist, Weekly Review w/ section-open gate & Sign-Off dialog, Director Dashboard, and 12 client-side reports + Inspection Pack ZIP exporter.
```

**Workstream D — QA, Security, Seeds & E2E Verification Agent:**
```text
You own tests/** (non-engine), Cohort B in src/services/seeder.ts, and gate sign-off in docs/PROGRESS.md. Read improvement.md Sections 1.3, 8.1, 11–12, and 14.
Implement: tests/schemaNoPhi.test.ts (fails on patient_name/patient_id/dob/ssn/mrn columns), full RBAC matrix tests (every capability × every role + last-Director/self-void/delegation/countersign), cross-tenant isolation tests across EVERY operational table via ScopedRepo, Cohort B deterministic 60-day Selectra ProM + AutoBio seed (with the 3 planted stories: Reagent shift, Control L2 deterioration, Bad calibration) alongside preserved Cohort A, idempotency tests for all 7 scheduled jobs and all §11.1 notifications, and the full 12-step Golden Path verification. Run npm run typecheck && npm test && npm run build:ui && npm run lint at every gate.
```

### 16.3 Prompt 3 — Solo Sequential Agent Kickoff Prompt

```text
Read improvement.md completely before editing any file.
You are the principal architect and full-stack engineer transforming the existing LabVigil Atlassian Forge app (github.com/Aka4real/LabVigil-) according to improvement.md.

Preserve the existing Atlassian Forge architecture (Runs on Atlassian zero egress, Forge SQL/TiDB, Jira, Confluence, Teamwork Graph, Rovo/MCP, Vite + React Custom UI) and all existing clinical modules in src/engine/ (zero @forge/* imports).

First: inspect the repo and write docs/REPO_AUDIT.md, docs/DECISIONS.md, and docs/PROGRESS.md (plan for M0 and M1).
Then work through Milestones M0 → M9 strictly in sequence (Section 15.2). At the end of every milestone:
1. Run: npm run typecheck && npm test && npm run build:ui && npm run lint
2. Fix all errors before advancing.
3. Update docs/PROGRESS.md (done, verified, next, known gaps) and log any judgment calls in docs/DECISIONS.md.
Stop to ask only if a choice is destructive or irreversible. Do not finish until every single box in Section 14.4 (Definition of Done) is verified and ticked.
```

### 16.4 Post-V1 Roadmap (Explicitly Deferred)

- **`v1.1` — Bench Ergonomics & Advanced Stats:** Bench-mode quick user switch with PIN, instrument printout CSV/OCR parser, CUSUM charts alongside Levey-Jennings, guided New-Reagent-Lot parallel verification wizard.
- **`v1.2` — Extended Channels & Multi-Site:** Plug-in `EmailChannel`, `SmsChannel`, and `WhatsAppChannel` adapters behind `NotificationChannel`, external proficiency testing / EQA archive expansion, multi-site laboratory group rollups.
- **`v2.0` — Connectivity & Standalone SaaS:** Verified ASTM / HL7 analyzer interface adapters (separately scoped & protocol-tested), extraction of zero-Forge `src/engine/` into a standalone multi-tenant PostgreSQL/Supabase SaaS deployment for non-Atlassian laboratories, anonymized peer-group comparison, public API & webhooks, subscription billing.
