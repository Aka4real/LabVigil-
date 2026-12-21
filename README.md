# LabVigil — Clinical Laboratory Quality Intelligence & Closed-Loop CAPA Platform

**LabVigil** is a clinical diagnostic laboratory quality management system (QMS) and closed-loop CAPA governance platform built for **Atlassian Forge** (`Runs on Atlassian`), integrating **Jira Cloud**, **Confluence Cloud**, **Atlassian Teamwork Graph**, and **Rovo AI** (`rovo:agent`, `rovo:skill`, `rovo:mcp`).

LabVigil replaces fragmented paper QC binders and spreadsheet logs with deterministic clinical biostatistics, temporal control-limit versioning, zero-PHI safeguard filtering, and Jira workflow enforcement backed by an immutable SHA-256 audit hash chain in Forge SQL.

---

## Architecture Overview

LabVigil enforces strict decoupling between portable regulatory/statistical logic and Atlassian Forge runtime infrastructure:

```text
LabVigil/
├── src/
│   ├── engine/                # LabVigil Core (Zero @forge/* imports — 100% pure TypeScript)
│   │   ├── types.ts           # Canonical domain contracts (QC, Sigma, EP26, RCV, PT, Competency, CAPA)
│   │   ├── westgard.ts        # Versioned Westgard Multirule & Sigma engine + Anti-Repeat lock
│   │   ├── sigma.ts           # Quality Goal Packs (CLIA_2025, CAP_NGSP, CUSTOM_EFLM) + QGI triage
│   │   ├── phiGuard.ts        # HIPAA 18 Safe Harbor blocker + untrustedDataOnly Rovo wrapper
│   │   ├── csvParser.ts       # Strict schema + Zero-PHI CSV batch IQC validator
│   │   ├── clia2025Rulebook.ts# CMS-3355-F (29 new, 5 removed w/ 6-mo alt checks, 100% Blood Bank)
│   │   ├── ep26Drift.ts       # CLSI EP26-Ed2 pairwise & compounded multi-lot drift + coag exemption
│   │   ├── rcvLookback.ts     # 95% Symmetric & Asymmetric Log-Normal RCV + 42 CFR 493.1291(k)
│   │   ├── competency.ts      # CLIA 6-element (5 for PPM), Year-1 cadences, QSO-25-10-CLIA, ISO Annex A & cold-chain
│   │   ├── capaGate.ts        # Deterministic 5-Point Jira CAPA Release Gate
│   │   └── auditChain.ts      # Canonical sorted-key JSON SHA-256 hash chain verifier
│   ├── storage/
│   │   ├── migrations.ts      # Idempotent 12-table Forge SQL schema setup
│   │   └── repo.ts            # Single-statement parameterized SQL + optimistic locking
│   ├── services/
│   │   ├── qcWorkflow.ts      # End-to-end orchestration across IQC, EP26, CAPA, PT, Env, Competency
│   │   ├── seeder.ts          # Idempotent synthetic demo cohort loader & clean reset (async worker)
│   │   ├── jiraClient.ts      # Dynamic createmeta discovery + bulkfetch Jira Cloud REST v3 client
│   │   ├── confluenceClient.ts# Confluence Cloud v2 Storage XHTML publisher with graceful fallback
│   │   ├── evidencePack.ts    # Zero-PHI CAPA Evidence Pack generator (Markdown, XHTML, Canonical JSON)
│   │   ├── twgClient.ts       # Atlassian Teamwork Graph dual queries (teams + space work items) w/ Jira fallback
│   │   └── rovoRouter.ts      # Rovo QA Director actions + MCP tool handlers
│   └── index.ts               # Forge UI resolvers, workflow validator, lifecycle triggers, async worker
├── static/labvigil-ui/        # React + TypeScript Custom UI (bundled via Vite, zero external CDNs)
├── skills/                    # Rovo in-app skills (qc-capa-triage, clia-pt-audit)
├── agent-skills/labvigil-mcp/ # External MCP companion skill for the 6 read-only rovo:mcp tools
└── tests/                     # Vitest suite covering engine math, workflows, repo, and UI helpers
```

---

## Core Regulatory & Statistical Capabilities

1. **Deterministic Westgard Multirule & Anti-Repeat Lock (`42 CFR 493.1256`)**
   - IEEE-754 6-decimal rounded Z-scores using strict `>` rule boundaries (`1_2s`, `1_3s`, `R_4s` within-run only, `2_2s`, `2of3_2s`, `4_1s`, `3_1s`, `6_x`–`12_x`).
   - Switches cleanly between `CLASSIC_MULTIRULE` (retaining `1_2s` early warning) and `WESTGARD_SIGMA` rule sets.
   - **Temporal Control Limit Versioning (`qc_control_limit_versions`)**: Creating a new `LAB_20PT` or `MFR_UNVERIFIED` target Mean/1s or rotating control material closes prior effective intervals without altering historical QC runs, and surfaces an advisory whenever evaluating against unverified package-insert limits (`42 CFR 493.1256(d)(10)`).
   - **Hard Anti-Repeat Governance (`BLOCKED_REPEAT`)**: Locks failed assays until a corrective intervention (`RECALIBRATED`, `NEW_QC_VIAL`, `NEW_REAGENT_LOT`, `PROBE_MAINTENANCE`, `CONTROL_RECONSTITUTED`) is recorded.

2. **Six-Sigma & Quality Goal Index (`QGI`) Matrix**
   - Instant recalculation across **CLIA 2025 (CMS-3355-F)**, **CAP / NGSP**, and **EFLM Biological Variation** packs, converting fixed-unit TEa limits (e.g., `K` ±0.3 mmol/L, `Na` ±4 mmol/L) into percentage limits at decision concentration.
   - Computes `Sigma = (TEa% - |Bias%|) / CV%` and diagnoses assays `< 4.0σ` via `QGI = Bias / (1.5 × CV)` (`< 0.8` Imprecision, `0.8–1.2` Both, `> 1.2` Inaccuracy).

3. **CLSI EP26-Ed2 Reagent Lot-to-Lot Verification & Multi-Lot Drift**
   - Evaluates de-identified patient pair comparisons (`n >= 3`) against Critical Difference (`CD = 0.5 × TEa`) and Rejection Limit (`RL = 0.6 × CD`), tracks compounded drift back to Baseline Lot #1, and explicitly exempts biological coagulation reagents (`INR` / PT / aPTT).

4. **Zero-PHI HIPAA Safe Harbor Guard**
   - Deterministically blocks SSNs, MRNs, full DOBs, phone numbers, emails, and patient names (`PHI_GUARD_BLOCKED`) across manual inputs, batch CSV IQC imports, RCV lookback accessions, and Rovo actions, while wrapping free-text notes in `{ untrustedDataOnly: true }`.

5. **Jira Closed-Loop CAPA Release Gate (`jira:workflowValidator`)**
   - Prevents transition to **Done** (`CAPA_GATE_BLOCKED`) unless all 5 checks pass:
     1. Substantive Root Cause Analysis & Corrective Action (`>= 12` chars via `MIN_SUBSTANTIVE_LENGTH = 12`, explicitly rejects bare `"clerical error"` / `"user error"`).
     2. Verified Passing Recovery / Repeat QC linked to the failure.
     3. Patient-Impact Lookback Adjudication (`95%` Symmetric or Asymmetric Log-Normal RCV + clinician notification when exceeded per `42 CFR 493.1291(k)`).
     4. Supervisory Sign-Off timestamp & identity.
     5. Zero-PHI Safe Harbor Perimeter verification across the CAPA payload.
   - Interactive flows (`submitQcRun`, CSV import, lot quarantine, PT/Env escalation, demo seeding) resolve Jira projects and create real CAPA tickets via `api.asUser()` first, falling back cleanly to `api.asApp()` and synthetic keys only when Jira REST is unavailable.

6. **CLIA 2025 Rulebook, POCT ISO 15189 Annex A, Cold-Chain & 6-Element Competency**
   - Encodes CMS-3355-F (`29` newly regulated analytes, `5` removed analytes w/ automatic 6-month alternative accuracy schedules, `100%` Immunohematology Unexpected Antibody Detection, tightened quantitative limits, rolling 3-event `2-of-3` PT escalation with auto-CAPA creation, and 2–10 year `42 CFR 493.1105` retention dates).
   - Evaluates cold-chain excursions (`FRIDGE-CHEM-02`) with automatic affected reagent lot quarantine + `TEMP_EXCURSION` CAPA creation.
   - Enforces `trainingPrecedesTesting`, Year-1 6-month & 12-month cadences from `firstTestingDate`, 6-element / 5-element (`PPM_PROVIDER`) competency grading, QSO-25-10-CLIA RN BSN glucometer & virtual observation rules, and ISO 15189:2022 Annex A POCT comparability.

7. **Rovo AI, Teamwork Graph & MCP Integration**
   - Declares `app.rovo` discovery metadata (`tag: labvigil`), the **LabVigil QA Director** `rovo:agent`, two domain skills (`qc-capa-triage`, `clia-pt-audit`), and `rovo:mcp` read-only tools.
   - Executes dual curated **Atlassian Teamwork Graph** queries (`atlassianTeamsBySpace` + `jiraSpaceWorkItems`) with `api.asUser()`, HTTP-200 GraphQL error detection, and automatic Jira REST + JQL fallback.

8. **Genesis-Chained SHA-256 Audit Ledger & Confluence Evidence Packs**
   - Canonical sorted-key JSON SHA-256 hashing chained from `0000...0000` across every mutation, plus downloadable/publishable Evidence Packs in Markdown, Confluence Storage XHTML, and Canonical JSON.

---

## Judge Quickstart — 2-Minute End-to-End Verification

1. **Install & Open:** Install LabVigil onto your Jira Cloud (+ optional Confluence Cloud) site via the Forge Distribution link, then open **Apps → LabVigil Quality Command**.
2. **Seed Synthetic Cohort:** Click **Seed Demo Dataset** (or switch dataset in the top-right header) to load the zero-PHI clinical lab cohort asynchronously in Forge SQL and pre-create a real linked Jira CAPA ticket via your user context.
3. **Trigger `2_2s` Lock & Recovery:** On **Overview & Daily QC**, select `HBA1C` (seeded at Run 9 `1_2s` warning) and submit Run 10 (`L1 = 6.24`, `L2 = 9.72`). Confirm `2_2s` rejection, `OUT_OF_CONTROL` anti-repeat lock (`BLOCKED_REPEAT` if you repeat immediately), and auto-created CAPA with the `+5.86%` EP26 drift clue. Log a corrective action and submit recovery Run 12 (`L1 = 6.02`, `L2 = 9.51`) to clear the lock.
4. **Open Real Jira CAPA & Workflow Validator:** Switch to **CAPA & Lookback**, inspect the **Teamwork Graph** ownership/space work items footer (and toggle **Test Jira REST Fallback**), then click **Open** to launch the real Jira ticket. Optionally attach **"LabVigil CLIA/ISO 15189 CAPA Release Gate"** as a workflow validator on your project's **Done** transition (*Project Settings → Workflows*) to verify premature closure is blocked until all 5 checks pass.
5. **Publish Confluence Evidence Pack:** Adjudicate `ACC-2026-0412`, save substantive RCA (`>= 12` chars) + sign-off, and click **Publish to Confluence** (falls back cleanly to downloadable Markdown / Storage XHTML / JSON if Confluence isn't licensed).
6. **Rovo QA Director & MCP:** Click **Ask QA Director** (or open Rovo Chat) to run grounded read-only triage across QC locks, EP26 drift, CLIA 2025 PT streaks, and `rovo:mcp` tools.
7. **SHA-256 Audit Verification:** Open **Audit & Evidence** and click **Verify Hash Chain** to confirm `CHAIN_INTACT` from genesis `0000...0000` across every mutation.

---

## Development & Verification Commands

```bash
# 1. Install dependencies (root + Custom UI)
npm install
npm --prefix static/labvigil-ui install

# 2. Strict TypeScript check
npm run typecheck

# 3. Run full Vitest suite
npm test

# 4. Build Custom UI production bundle (zero external URLs/CDNs)
npm run build:ui

# 5. Validate Forge manifest & lint modules (requires Forge CLI auth for remote deploy)
npm run lint
forge deploy
```

---

## Included Deterministic Demo Cohort

Seeding populates an accreditation-ready clinical scenario without any patient identifiers:

- **7 Central Lab Assays (`HBA1C`, `HGB`, `GLU`, `K`, `NA`, `AST`, `INR`) + `POCT-ICU-04`**:
  - `HBA1C` seeded through Runs 1–9 cleanly up to a Run 9 `1_2s` warning — enter Run 10 (`L1=6.24, L2=9.72`) to trigger live `2_2s` systematic rejection, `OUT_OF_CONTROL` anti-repeat lock, and auto-linked Jira CAPA creation.
- **4-Lot EP26 Cumulative Drift Sequence (`LOT-HBA1C-01` → `LOT-HBA1C-04`)**: `+5.86%` compounded positive drift aligned cleanly with HbA1c QC upward bias.
- **18 Opaque Lookback Accessions** (`ACC-2026-0412` flagged for `CORRECTED_REPORT_REQUIRED` RCV breach), **`FRIDGE-CHEM-02` Cold-Chain Excursion**, **CMS-3355-F PT History**, **4 CLIA Competency Profiles** (including `STF-MLS-02` overdue hold ready for remediation), and **12 Genesis-Chained SHA-256 Audit Ledger Entries**.