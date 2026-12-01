# LabVigil — Unified Master Engineering & Product Plan (Codegeist 2026)

> **Central Promise:** *Detect the deviation. Understand the cause. Document the correction. Prove the problem was resolved.*

- **Product Identity:** **LabVigil** — Clinical Laboratory Quality Intelligence & Closed-Loop CAPA Platform (Built by a Medical Laboratory Scientist)
- **Codegeist 2026 Track:** **Track 3 — Apps for Specialized Industries** ($15,000 1st / $8,000 2nd / $5,000 3rd)
- **Bonus Targets (Stacking Cap: 1 Grand + 1 Bonus = $16,500 max):** *Best Agents (Rovo)* ($1,500), *Best App with Atlassian MCP* ($1,500), *Best Apps with Teamwork Graph Integration* ($1,500)
- **Hard Submission Deadline:** Tuesday, December 22, 2026, 12:00 PM PST (**9:00 PM WAT**) — Target Early Submit: **Monday, December 21, 2026**
- **Judging & Announcement:** January 5 – February 3, 2027 (PT); Winners announced ~February 15, 2027
- **Cost & Trust Posture:** **$0.00/month** across development and judging (**Runs on Atlassian**, zero external egress, zero Forge LLMs, zero Forge Containers); **Zero-PHI by Design**; **FDA Non-Device QMS / Administrative Boundary**
- **Long-Term Commercial Vision:** Dual-layer architecture separating a storage-agnostic **`LabVigil Core`** TypeScript engine from **`LabVigil Forge`**, enabling direct expansion into a standalone multi-department SaaS platform for diagnostic laboratories post-Codegeist.

---

## 1. Strategic Comparison & Reconciliation Matrix (ChatGPT Plan vs. Deep Dive)

This master plan fuses the sharpest elements of both blueprints while explicitly cutting anything that risks scope bloat, 2026 Forge billing traps, or clinical/legal credibility.

| Dimension | ChatGPT Plan Strength (ADOPTED) | Our Deep Dive Strength (KEPT) | Final Unified Decision |
| :--- | :--- | :--- | :--- |
| **Product Positioning & Focus** | Razor-sharp bench narrative (*QC-to-CAPA Intelligence*); acknowledges incumbents (Bio-Rad Unity, Randox Acusera, Thermo LabLink) instead of pretending Levey-Jennings is new. | Competitive whitespace proof across Codegeist 2026 Track 3 entries (*BenchCheck*, *Docarion CareGraph*, *Clausetrail*, *Scrutineer*). | Lead with **Chemical Pathology IQC $\to$ Westgard $\to$ Investigation $\to$ CAPA $\to$ Release Gate $\to$ Verified Resolution**, with **Haematology (Hemoglobin)** proving multi-department extensibility. |
| **Regulatory Scope** | Warns against hard-coding US-only CLIA; mandates **configurable, source-traceable quality goal & rule packs** for global ISO 15189 and national labs. | Authoritative **CLIA 2025 (CMS-3355-F)** rulebook (29 new analytes, 5 removed, tightened limits, 100% Blood Bank) + mandatory post-Dec 6, 2025 **ISO 15189:2022 & Annex A POCT**. | Ship **selectable Quality Goal Packs** per assay (**CLIA 2025**, **CAP/NGSP**, **EFLM / Local ISO 15189 Policy**) so labs worldwide—and US judges—see authentic standards live. |
| **Data Integrity & History** | Demands **versioned target means/SDs** (effective dates + approval) and **temporal lot/policy snapshots** so historical QC runs are never silently rewritten. | 11-table **Forge SQL (TiDB)** relational schema with single-statement rules, optimistic locking, async migrations, and **SHA-256 hash-chained `audit_ledger`**. | Upgrade the Forge SQL schema to **12 tables** adding immutable target-limit versioning (`qc_control_limit_versions`) and `policy_version` snapshots on every evaluated run. |
| **Flagship Demo Flow** | Crystal-clear mental-math HbA1c demo (`Mean 6.00`, `SD 0.10`, Run 9 `6.22` [$+2.2\text{ SD}$ warning] $\to$ Judge enters Run 10 `6.24` [$+2.4\text{ SD}$] firing `2-2s`), plus **reagent lot change as a clue, not an automatic diagnosis**. | **Anti-"Repeat-Until-It-Passes" Hard Lock** (`REPEAT_QC_BLOCKED`), **CLSI EP26-Ed2 $+5.86\%$ silent cumulative lot drift**, **Six-Sigma + QGI**, and **RCV lookback**. | Combine both: Seed Runs 1–9 cleanly to `1-2s` warning; judge enters Run 10 live (`6.24` $\to$ `2-2s` rejection + linked CAPA), tests the **Anti-Repeat Lock** on Run 11, sees **EP26 $+5.86\%$ cumulative drift** as the key investigation clue, tests premature Jira closure block, then verifies recovery on Run 12. |
| **Patient-Impact Lookback** | Warns not to claim LIS patient specimen identification without LIS data; recommends aggregate counts + documented human review. | Bracketed **95% RCV math** using **Zero-PHI opaque accession tokens** (`ACC-2026-0412`) + deterministic **18-identifier HIPAA Safe Harbor ingress guard** (`phiGuard.ts`). | Support **both**: track aggregate specimen count tested inside the QC failure bracket AND optional de-identified opaque accession retest pairs evaluated against RCV—zero PHI, zero fake LIS claims. |
| **2026 Forge Stack & Cost** | Correctly flags Forge SQL and `jira:workflowValidator` as Preview features needing early testing + in-app fallbacks; suggests monorepo. | Verified Jan 2026 Forge pricing ($0 free tier on `@forge/llm` & Containers), Nov 27, 2026 `app.rovo` metadata, `rovo:skill`, read-only `rovo:mcp`, Teamwork Graph HTTP-200 fallback, Vite `base: './'`, and Sharing-link protection. | **Override monorepo** (avoids Forge CLI workspace bundler bugs): use a flat Forge root with a strictly isolated, zero-Forge-import `src/engine/` package boundary + `static/labvigil-ui/` Vite bundle. Keep **$0.00/month** cost and **Runs on Atlassian** zero egress. |
| **Visual Design & UX** | Rejects cluttered hospital UI; prescribes warm-white/light-neutral canvas, deep charcoal text, restrained emerald/amber/red semantics, generous spacing, and contextual (non-intrusive) Rovo. | Pure inline **React SVG** charts (since Forge UI Kit `LineChart` lacks $\pm 1\text{s}/\pm 2\text{s}/\pm 3\text{s}$ bands, lot dividers, and violation rings) + local zero-CDN styling. | Build a crisp analytical-operations Custom UI with tabular monospace metrics, inline SVG Levey-Jennings / Sigma / EP26 charts, subtle micro-interactions, and contextual Rovo triggers. |
| **Scope & Schedule Discipline** | Protects the 21-day deadline by making Chemical Pathology IQC $\to$ CAPA bulletproof first and cutting LIS/analyser connectivity, real patient data, and full 7-department engines. | Adds high-impact compliance tabs (EP26 Lot Drift, CLIA 2025 PT / Annex A POCT, Temp Excursions, 6-Element Competency) that crush Track 3's Impact & Innovation scores. | Use a **Strict Tier-1 / Tier-2 Build Gate**: lock Tier-1 Core (IQC, Levey-Jennings, Westgard, Sigma/QGI, EP26 Drift, CAPA + Workflow Gate + Confluence Evidence + Rovo/MCP) by Day 14; ship Tier-2 tabs (PT/POCT, Temp/Competency, CSV Import) cleanly without ever compromising Tier-1 polish. |

---

## 2. Dual-Layer Architecture & Tiered MVP Scope

### 2.1 Commercial Separation: `LabVigil Core` vs. `LabVigil Forge`
The domain engine belongs to **LabVigil**, not to Jira. Jira orchestrates accountability, ownership, and workflow gating around quality events; `src/engine/` owns all statistical calculations, rule evaluations, temporal versioning contracts, and compliance logic with **zero `@forge/*` imports**. Post-Codegeist, `src/engine/` extracts directly into an independent commercial SaaS backend (`@labvigil/core`) with PostgreSQL/Supabase persistence for laboratories that do not use Jira.

### 2.2 Tiered Scope Guardrails (21-Day Delivery Protection)

- **Tier 1 — Unbreakable Core (Must Be 100% Spotless Before Anything Else):**
  1. **Assay, Analyzer & Temporal Lot Configuration** (Chemical Pathology flagship + Haematology secondary assay + selectable Quality Goal Packs: CLIA 2025, CAP/NGSP, ISO 15189 / Custom).
  2. **Deterministic Westgard Multirule & Six-Sigma / QGI Engine** (`1-2s` warning vs. `1-3s`, `2-2s`/`2of3-2s`, within-run `R-4s`, `4-1s`/`3-1s`, `8x`/`10x`, versioned target means/SDs, and **Anti-"Repeat-Until-It-Passes" Lock**).
  3. **Interactive Pure-SVG Levey-Jennings Workspace** (multiple control levels, $\pm 1\text{s}/\pm 2\text{s}/\pm 3\text{s}$ bands, vertical reagent-lot dividers, violation markers, rule explanations, manual entry + validated CSV import).
  4. **CLSI EP26-Ed2 Reagent Lot-to-Lot Verification & Compounded Cumulative Drift Engine** (pairwise vs. multi-lot baseline drift chart, quarantine trigger, coagulation exemption).
  5. **Closed-Loop Jira CAPA & Dual-Layer Release Gate** (linked Jira investigation ticket, contributing-factor clues without auto-diagnosis, bracketed aggregate count + Zero-PHI RCV lookback adjudication, supervisory sign-off, post-action repeat QC effectiveness check, **`jira:workflowValidator`** + **In-App Pre-Flight Fallback**).
  6. **Tamper-Evident SHA-256 Audit Ledger & Confluence Evidence Pack** (append-only hash chain verifier + opportunistic Confluence REST v2 report publisher + in-app Markdown/JSON export with statutory retention dates).
  7. **Contextual Atlassian AI & Bonus Stack** (`rovo:agent`, 2 `rovo:skill` playbooks, 8 shared-router actions, 6 read-only `rovo:mcp` tools, Teamwork Graph + automatic Jira REST fallback).

- **Tier 2 — High-Impact Accreditation Modules (Built on Days 8–9 on the Same SQL + CAPA Core):**
  1. **CLIA 2025 Proficiency Testing (CMS-3355-F) & ISO 15189:2022 Annex A POCT Tab:** 29 newly regulated analytes, 5 removed analytes (biannual alternative verification), rolling 3-event unsuccessful PT trigger, 100% Blood Bank rule, and ward POCT comparability (`POCT-ICU-04`).
  2. **Environmental Excursions & CLIA 6-Element Competency Tab:** Daily min/max/current fridge/freezer logs auto-quarantining stored reagent lots + 6-element competency matrix (5 for PPM, Year-1 semiannual cadence, QSO-25-10 virtual observation & BSN glucometer flags, `OVERDUE_HOLD`).

- **Explicitly Excluded From v1 (Never Add During Codegeist):**
  - Direct IVD analyzer HL7/ASTM connectivity or raw waveform ingestion.
  - Full LIS integration or automated patient-result release/blocking.
  - Any real patient data or HIPAA PHI (zero names, MRNs, DOBs, phone numbers, emails).
  - Full specialist QC engines for Microbiology, Histopathology, Blood Bank crossmatch, or Molecular Diagnostics (these use the shared nonconformity/CAPA engine post-MVP).
  - Automated AI root-cause diagnosis or autonomous AI CAPA approval.
  - Paid Forge modules (`@forge/llm`, Forge Containers) or external third-party APIs/databases.

---

## 3. Clinical Mathematics & Regulatory Engine Specification (`src/engine/`)

All clinical math executes in pure, deterministic TypeScript (`src/engine/`) with zero LLM involvement.

### 3.1 Standardized Z-Score, Westgard Multirules & Strict Inequality Semantics

For each control observation $x_i$ evaluated against the **versioned control limit active at the run timestamp** (target mean $\mu$ and standard deviation $\sigma$, tracking whether statistics are `LAB_20PT` verified under 42 CFR 493.1256(d)(10) or `MFR_UNVERIFIED`):

$$z_i = \frac{x_i - \mu}{\sigma}$$

All Westgard limits enforce **strict inequality ($>$)** so boundary values exactly on $\pm 1.000\text{ SD}$, $\pm 2.000\text{ SD}$, or $\pm 3.000\text{ SD}$ do not falsely trigger violations:

| Rule Key | Exact Deterministic Condition | Error Class | Configurable Policy Behavior |
| :--- | :--- | :--- | :--- |
| `1_2s` | $|z_i| > 2.0$ for any control level | Warning only | **Warning trigger** in Classic Multirule Mode; **disabled** in Westgard Sigma Mode to eliminate the 9% false-rejection rate on 2 controls. |
| `1_3s` | $|z_i| > 3.0$ for any control level | Random error | Immediate **REJECT** across all active Sigma tiers. |
| `R_4s` | **Within-run only:** two control levels in the same run have opposite signs ($z_a \cdot z_b < 0$) and $|z_a - z_b| > 4.0$. Cross-run observations **never** trigger `R_4s`. | Random error | Immediate **REJECT** for assays below $6\sigma$. |
| `2_2s` (`2of3_2s`) | Two consecutive observations exceed the same $\pm 2.0\text{ SD}$ limit (within-run across levels, or across 2 consecutive runs within the same level; 2 of 3 levels for 3-level controls). | Systematic error | Immediate **REJECT** for assays below $6\sigma$. |
| `4_1s` (`3_1s`) | Four consecutive observations exceed the same $\pm 1.0\text{ SD}$ limit (within one level over 4 runs, or across 2 levels over 2 runs; 3 consecutive for 3-level controls). | Systematic shift | **REJECT** at $\le 4\sigma$ (configurable warning at $5\sigma$). |
| `8_x` / `10_x` (`6_x` / `9_x`) | 8 or 10 consecutive observations fall strictly on the same side of the mean ($z_i > 0$ or $z_i < 0$; 6 or 9 for 3-level controls). | Systematic shift / trend | **REJECT** below $4\sigma$ (all active rules reject below $4\sigma$). |

**Engine Invariants:**
1. **Immutable Evaluation Snapshots:** Every run stores the exact `limit_version_id` and `rule_policy_version` applied at evaluation time. Updating control limits or toggling a rule policy never silently rewrites historical verdicts; historical re-evaluation occurs only on explicit user request and writes a new audit entry.
2. **Anti-"Repeat-Until-It-Passes" Hard Lock:** Once an assay enters `OUT_OF_CONTROL`, submitting an in-range repeat QC run without a logged troubleshooting intervention (`RECALIBRATED`, `NEW_QC_VIAL`, `NEW_REAGENT_LOT`, `PROBE_MAINTENANCE`, `CONTROL_RECONSTITUTED`) is deterministically rejected with `REPEAT_QC_BLOCKED`, leaves the assay locked, and appends a tamper-evident audit event.

### 3.2 Configurable Quality Goal Packs, Six-Sigma & QGI Root-Cause Triage

Every assay supports selectable, source-traceable Quality Goal Packs (**CLIA 2025 CMS-3355-F**, **CAP / NGSP**, or **EFLM / Local ISO 15189 Policy**). Fixed concentration tolerances (e.g., Potassium $\pm 0.3\text{ mmol/L}$ at $5.0\text{ mmol/L} = 6.00\%$; Sodium $\pm 4\text{ mmol/L}$ at $140\text{ mmol/L} = 2.86\%$) are converted to percentage $\text{TE}_a$ at the documented clinical decision concentration:

$$\sigma = \frac{\text{TE}_a - |\text{Bias}|}{\text{CV}} \qquad \text{and} \qquad \text{QGI} = \frac{|\text{Bias}|}{1.5 \times \text{CV}}$$

Whenever $\sigma < 4.0$, LabVigil computes the **Quality Goal Index (QGI)** to guide troubleshooting without auto-declaring a root cause:
- $\text{QGI} < 0.8$: **Imprecision** (check fluidics, pipetting, mixing, maintenance).
- $0.8 \le \text{QGI} \le 1.2$: **Imprecision & Inaccuracy** (combined maintenance + calibration review).
- $\text{QGI} > 1.2$: **Inaccuracy / Bias** (prioritize calibration curve and reagent-lot bias review).

| Sigma Tier | Grade | Recommended 2-Level Rules | Recommended 3-Level Rules | Control Scheme ($N, R$) & Run-Size Guidance |
| :--- | :--- | :--- | :--- | :--- |
| $\sigma \ge 6.0$ | World Class | `1_3s` only | `1_3s` only | $N=2, R=1$ (or $N=3, R=1$); up to 1,000 samples |
| $5.0 \le \sigma < 6.0$ | Excellent | `1_3s / 2_2s / R_4s` | `1_3s / 2of3_2s / R_4s` | $N=2, R=1$; Parvin risk-scaled bracket |
| $4.0 \le \sigma < 5.0$ | Good | `1_3s / 2_2s / R_4s / 4_1s` | `1_3s / 2of3_2s / R_4s / 3_1s` | $N=4, R=1$ or $N=2, R=2$; ~200 samples |
| $3.0 \le \sigma < 4.0$ | Marginal | `1_3s / 2_2s / R_4s / 4_1s / 8_x` | `1_3s / 2of3_2s / R_4s / 3_1s / 6_x` | $N=4, R=2$ or $N=2, R=4$; ~45 samples |
| $\sigma < 3.0$ | Unacceptable | Full multirules + mandatory RCA | Full multirules + mandatory RCA | $N \ge 4$ + method/root-cause remediation |

### 3.3 CLSI EP26-Ed2 Reagent Lot-to-Lot Verification & Cumulative Multi-Lot Drift

Evaluating a new reagent lot using at least 3 de-identified paired patient samples across medical decision levels, LabVigil computes Critical Difference ($\text{CD} = 0.5 \times \text{TE}_a$) and Pairwise Rejection Limit ($\text{RL} = 0.6 \times \text{CD}$), checking both pairwise acceptability ($|\bar{\Delta}_{\text{pair}}| \le \text{RL}$) and **compounded cumulative drift against Baseline Lot #1**:

$$\Delta_{\text{cum}, m} = \left(\prod_{k=2}^{m} \left(1 + \frac{\bar{\Delta}_k}{100}\right) - 1\right) \times 100\%$$

If $|\Delta_{\text{cum}, m}| > \text{CD}$, LabVigil raises `CUMULATIVE_LOT_DRIFT_ALERT` even when every individual pairwise lot check passed $\text{RL}$. Biological coagulation reagents (`INR / PT`, `aPTT`) are explicitly marked **EP26 Fixed-Drift Exempt** (managed via ISI/MNPT calibration).

### 3.4 Closed-Loop CAPA, Bracketed RCV Lookback & Dual-Layer Workflow Gate

On a rejection event, LabVigil computes the bracket window $[t_{\text{last\_acceptable\_QC}},\, t_{\text{failed\_QC}}]$ (42 CFR 493.1282(b)(2); ISO 15189:2022 Clause 7.3.7.2; CLSI C24-Ed4). The scientist records the **aggregate count of specimens tested during the bracket** and optionally evaluates de-identified opaque accession retest pairs (`ACC-2026-0412`) against the 95% two-sided Reference Change Value (with asymmetric log-normal RCV available for skewed analytes):

$$\text{RCV}_{95\%} = \sqrt{2} \times 1.96 \times \sqrt{\text{CV}_A^2 + \text{CV}_I^2}$$

$$\sigma_T = \sqrt{\ln\left(\left(\frac{\text{CV}_T}{100}\right)^2 + 1\right)}, \qquad \text{RCV}_{\text{pos/neg}} = \left(\exp\left(\pm 1.96\sqrt{2}\,\sigma_T\right) - 1\right) \times 100\%$$

Any accession exceeding $\text{RCV}_{95\%}$ flags `CORRECTED_REPORT_REQUIRED` under 42 CFR 493.1291(k). **CAPA closure is enforced by two synchronized layers:**
1. **In-App Pre-Flight Closure Gate** (works out of the box on every Jira site with zero workflow editing).
2. **Native `jira:workflowValidator` Release Gate** (blocks Jira transitions to `Done`/`Closed` on both company-managed and team-managed projects).

Both gates call the same pure function `evaluateCapaGate()` requiring 4 deterministic conditions:
1. Documented root cause & corrective action (rejecting bare `"clerical error"` without investigation).
2. Post-intervention **acceptable repeat QC** verified against active recovery criteria.
3. Bracketed patient-impact review documented (aggregate count logged, zero accessions stuck in `PENDING_RETEST`, clinician notification logged for all `CORRECTED_REPORT_REQUIRED` rows).
4. Authorized supervisory sign-off (`reviewer_account_id` + timestamp) hashed into `audit_ledger`.

### 3.5 Tier-2 Regulatory Rulebooks, Legal Boundaries & Security Guards

- **CLIA 2025 PT (CMS-3355-F):** Encodes all 29 newly regulated Subpart I analytes, 5 removed analytes (auto-scheduled for biannual alternative accuracy checks under 42 CFR 493.1236(c)(1)), tightened quantitative limits (HbA1c $\pm 8\%$, Hemoglobin $\pm 4\%$, Glucose $\pm 8\%$, Potassium $\pm 0.3\text{ mmol/L}$, Creatinine $\pm 10\%$), **100%** Blood Bank unexpected antibody detection (42 CFR 493.861/493.959), rolling 3-event unsuccessful PT escalation (2 consecutive or 2 of 3), and **42 CFR 493.1105** retention date stamping (2 yr general/QC/PT/discontinued SOPs, system lifetime $\ge 2$ yr method verification, 5 yr cytology slides, 10 yr pathology/histopathology/21 CFR 606.160 blood bank).
- **ISO 15189:2022 + Normative Annex A POCT:** Maps workflows to Clauses 6.2, 6.3, 6.4, 6.6, 6.7.2, Annex A (A.2 Governance, A.3 Comparability, A.4 Operator Competency), 7.3.7, 7.5, 7.6.3, and 8.7.
- **Environmental Excursions & 6-Element Competency:** Fridge/freezer logs auto-quarantine stored reagent lots on out-of-range readings (42 CFR 493.1252(b)); 6-element competency (5 for PPM) tracks Year-1 6- and 12-month deadlines from `first_testing_date`, separates `initial_training_date`, supports QSO-25-10-CLIA virtual observation & BSN glucometer rules, and flags `OVERDUE_HOLD`.
- **FDA & HIPAA Zero-PHI Perimeter:** Anchored to 21st Century Cures Act Section 3060 and FDA's 4 Non-Device CDS criteria (no IVD waveform ingestion, no LIS release, full formula transparency, no "FDA Cleared"/"CLIA Certified" claims; supports local ISO 15189 Clause 7.6.3 & Feb 3, 2026 FDA CSA validation). Because third-party Forge apps and `rovo:mcp` are excluded from Atlassian's HIPAA BAA, `src/engine/phiGuard.ts` deterministically blocks all 18 HIPAA Safe Harbor identifiers (`PHI_GUARD_BLOCKED`) before persistence and wraps free-text notes returned to Rovo in `{ untrustedDataOnly: true, text }`.
- **SHA-256 Hash-Chained Audit Ledger (`src/engine/auditChain.ts`):** Canonical sorted-key JSON chained via `crypto.createHash('sha256')` from genesis (`"0".repeat(64)`) with one-click full-chain replay verification.

---

## 4. Temporal & Versioned Forge SQL Schema (12 Tables, TiDB-Compliant)

Forge SQL runs tenant-isolated TiDB (`engine: mysql`). Every query obeys 2026 Forge SQL constraints: **no `FOREIGN KEY` constraints**, **one SQL statement per `.execute()` call**, **no multi-statement transactions** (use single multi-row `INSERT` batches for seeding and optimistic locking `version INT` for updates), **`VARCHAR(36)` UUID keys** (never `BIGINT AUTO_INCREMENT`), and **async schema migrations** via `migrationRunner` in `async-worker-fn` (`timeoutSeconds: 900`, reading `@forge/events` v2 `event.body`, backed by an hourly watchdog short-circuiting on `kvs.get('schema:v012')` plus an on-demand `ensureSchemaReady()` check).

| Migration | Table Name | Key Columns & Indexes | Temporal / Regulatory Role |
| :--- | :--- | :--- | :--- |
| `v001` | `lab_assays` | `id`, `code` (UNIQUE), `department`, `analyzer_id`, `is_poct`, `goal_pack` (`CLIA_2025` \| `CAP_NGSP` \| `ISO_CUSTOM`), `tea_pct`, `bias_pct`, `cv_pct`, `cvi_pct`, `sigma_score`, `qgi_score`, `rule_mode`, `active_rules_json`, `policy_version`, `lock_status`, `version` | Multi-department assay catalog, configurable Quality Goal Packs, Six-Sigma/QGI, lock status. |
| `v002` | `qc_control_lots` | `id`, `assay_id`, `material_name`, `manufacturer`, `level_no`, `lot_number`, `received_date`, `expiry_date`, `active_from`, `active_to`, `is_active` | Temporal control material lot lineage (swapping active lots never alters history). |
| `v003` | `qc_control_limit_versions` | `id`, `control_lot_id`, `assay_id`, `level_no`, `target_mean`, `target_sd`, `stats_source` (`LAB_20PT` \| `MFR_UNVERIFIED`), `baseline_n`, `effective_from`, `effective_to`, `approved_by`, `approved_at` | **Versioned target means & SDs** (adopted from ChatGPT plan): preserves exact historical limits applied to past runs. |
| `v004` | `qc_runs` | `id`, `assay_id`, `reagent_lot_id`, `control_lot_l1_id`, `control_lot_l2_id`, `limit_version_l1_id`, `limit_version_l2_id`, `policy_version`, `run_seq`, `run_timestamp`, `operator_account_id`, `l1_value`, `l1_z`, `l2_value`, `l2_z`, `l3_value`, `l3_z`, `verdict`, `warnings_json`, `rejections_json`, `error_class`, `corrective_action_code`, `corrective_note`, `linked_capa_key` | Immutable chronological IQC observations preserving exact lot IDs, limit versions, rule policy version, warnings vs. rejections, and anti-repeat lock state. |
| `v005` | `reagent_lots` | `id`, `assay_id`, `lot_number`, `supplier`, `sequence_order`, `storage_unit_id`, `introduced_at`, `retired_at`, `expiry_date`, `status`, `pairwise_bias_pct`, `cumulative_drift_pct` | Temporal reagent lot genealogy linked to physical cold-storage units. |
| `v006` | `reagent_ltlv_studies` | `id`, `assay_id`, `current_lot_id`, `candidate_lot_id`, `critical_diff_pct`, `rejection_limit_pct`, `sample_count`, `paired_samples_json`, `mean_bias_pct`, `cumulative_drift_pct`, `pairwise_pass`, `cumulative_pass`, `evaluated_at` | CLSI EP26-Ed2 de-identified paired verification and compounded cumulative drift studies. |
| `v007` | `pt_events` | `id`, `assay_id`, `provider_name`, `event_code`, `event_date`, `score_pct`, `pass_threshold_pct`, `grading_status`, `attestation_signed`, `unsuccessful_streak_flag`, `linked_capa_key`, `retention_until` | CLIA 2025 PT & biannual alternative accuracy tracking (Tier 2). |
| `v008` | `env_sensors_logs` | `id`, `storage_unit_id`, `unit_name`, `unit_type`, `min_limit_c`, `max_limit_c`, `recorded_min_c`, `recorded_max_c`, `recorded_curr_c`, `excursion_flag`, `duration_minutes`, `logged_at`, `linked_capa_key` | Daily cold-chain min/max/current logs auto-quarantining reagent lots (Tier 2). |
| `v009` | `staff_competencies` | `id`, `staff_code`, `staff_display_name`, `role_type`, `assay_or_platform`, `is_poct`, `first_testing_date`, `initial_training_date`, `cycle_type`, `el1`–`el6`, `virtual_obs_used`, `assessor_qualified`, `due_date`, `completed_date`, `auth_status` | CLIA 6-element competency & ISO 15189 Annex A.4 POCT operator roster (Tier 2). |
| `v010` | `capa_records` | `id`, `jira_issue_key` (UNIQUE), `jira_issue_id`, `source_type`, `assay_id`, `triggering_run_id`, `iso_clause`, `clia_citation`, `bracket_start_ts`, `bracket_end_ts`, `aggregate_specimen_count`, `suspected_factors_json`, `root_cause`, `corrective_action`, `repeat_qc_run_id`, `repeat_qc_verified`, `lookback_completed`, `reviewer_account_id`, `reviewer_signed_at`, `confluence_page_url`, `gate_ready`, `retention_until`, `version`, `created_at` | 1:1 Jira CAPA ledger storing clues, human-documented RCA, effectiveness verification run, aggregate count, Confluence URL, and release-gate status. |
| `v011` | `capa_lookback_specimens` | `id`, `capa_id`, `accession_token`, `original_value`, `retest_value`, `pct_shift`, `rcv_threshold_pct`, `exceeds_rcv`, `disposition`, `clinician_notified_at` | Optional Zero-PHI opaque accession retest records evaluated via 95% RCV. |
| `v012` | `audit_ledger` | `seq_no` (PK), `event_id`, `event_ts`, `actor_account_id`, `event_type`, `entity_ref`, `payload_json`, `prev_hash`, `entry_hash` | Append-only SHA-256 hash-chained compliance ledger. |

---

## 5. Verified Zero-Cost ($0) Atlassian Forge 2026 Stack & `manifest.yml`

### 5.1 Flat Repository Layout (Extractable Pure Engine + Isolated Vite Custom UI)

Avoid npm workspace monorepos at the Forge root to prevent Forge bundler symlink errors; enforce zero `@forge/*` imports inside `src/engine/` so it extracts cleanly into standalone SaaS later:

```text
labvigil/
├── LABVIGIL_MASTER_PLAN.md
├── manifest.yml                        # <12 KB; Node 24; zero egress; app.rovo + SQL + Rovo + MCP
├── package.json                        # @forge/api, @forge/sql, @forge/kvs, @forge/events, @forge/resolver
├── tsconfig.json
├── vitest.config.ts
├── skills/
│   ├── qc-capa-triage/
│   │   ├── SKILL.md                    # <=500 lines; name === folder name
│   │   └── references/westgard-ep26.md
│   └── clia-pt-audit/
│       ├── SKILL.md
│       └── references/standards-map.md
├── agent-skills/
│   └── labvigil-mcp/SKILL.md           # Companion external MCP client skill
├── src/
│   ├── index.ts                        # uiResolver, rovoActionRouter, workflowGateHandler, lifecycleHandler, asyncWorkerHandler
│   ├── engine/                         # PURE TS — ZERO @forge/* IMPORTS (extractable LabVigil Core)
│   │   ├── types.ts
│   │   ├── westgard.ts                 # Z-scores, strict '>' bounds, 2/3-lvl rules, anti-repeat lock
│   │   ├── sigma.ts                    # Quality Goal Packs (CLIA/CAP-NGSP/ISO), Six-Sigma & QGI
│   │   ├── ep26Drift.ts                # CLSI EP26-Ed2 pairwise + cumulative drift + coag exemption
│   │   ├── rcvLookback.ts              # Symmetric & log-normal RCV + aggregate/accession adjudication
│   │   ├── clia2025Rulebook.ts         # 29 new, 5 removed, 100% Blood Bank, 493.1105 retention
│   │   ├── competency.ts               # 6-element CLIA cadence, QSO-25-10, ISO 15189 Annex A POCT
│   │   ├── capaGate.ts                 # 4-prerequisite deterministic closure gate
│   │   ├── csvParser.ts                # Validated synthetic IQC CSV importer (strict schema + PHI check)
│   │   ├── phiGuard.ts                 # 18 Safe Harbor blocker + untrustedDataOnly envelope
│   │   └── auditChain.ts               # Canonical JSON SHA-256 hash-chain builder & verifier
│   ├── storage/
│   │   ├── migrations.ts               # Idempotent v001–v012 DDL via migrationRunner
│   │   └── repo.ts                     # Single-statement parameterized SQL + optimistic locking
│   └── services/
│       ├── jiraClient.ts               # Dynamic createmeta issue-type lookup + bulkfetch + 409 handling
│       ├── confluenceClient.ts         # Opportunistic REST v2 space/page publisher + Markdown fallback
│       ├── twgClient.ts                # labvigil_spaceTeams + HTTP-200 error guard + JQL fallback
│       ├── seeder.ts                   # Async-queue synthetic demo seeder & clean reset
│       ├── evidencePack.ts             # Inspection Evidence Pack generator (Confluence XHTML, MD, JSON)
│       └── rovoRouter.ts               # Single shared router branching on payload.context.moduleKey
├── tests/                              # 150+ Vitest unit, boundary & property-based tests
└── static/labvigil-ui/                 # Standalone Vite + React 18 + TS Custom UI
    ├── package.json
    ├── vite.config.ts                  # MANDATORY: base: './', build: { outDir: 'build' }
    └── src/
        ├── App.tsx                     # Routes jira:globalPage vs jira:issuePanel
        ├── styles/tokens.css           # Local warm-neutral analytical ops palette (zero external CDNs)
        ├── components/
        │   ├── LeveyJenningsSvg.tsx    # Inline SVG: Mean, +/-1s/2s/3s bands, lot dividers, violation rings
        │   ├── SigmaMatrixSvg.tsx      # Inline SVG: Sigma bars + Goal Pack toggle + QGI pills
        │   ├── Ep26DriftSvg.tsx        # Inline SVG: Pairwise vs Cumulative drift grouped bars
        │   ├── CsvImportModal.tsx      # Validated CSV template download & upload
        │   └── RovoLaunchButton.tsx    # Feature-detected rovo.open() + modal/disabled copy fallback
        └── views/                      # Overview, QC Workspace, Lot Verification, CAPA Panel, PT/POCT, Temp/Comp, Audit
```

### 5.2 Mandatory Vite Config (`static/labvigil-ui/vite.config.ts`)

```typescript
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  build: { outDir: 'build', emptyOutDir: true },
});
```

### 5.3 Production `manifest.yml` Blueprint (Runs on Atlassian, $0 Cost)

```yaml
app:
  id: ari:cloud:ecosystem::app/REPLACE-WITH-FORGE-REGISTER-UUID
  runtime:
    name: nodejs24.x
    memoryMB: 512
  rovo:
    tag: labvigil
    description: Clinical diagnostic lab IQC, Westgard Sigma, EP26 lot drift, and CAPA control
    keywords:
      - lab-qc
      - westgard
      - clia-pt
      - iso-15189
      - capa

modules:
  sql:
    - key: main
      engine: mysql

  jira:globalPage:
    - key: labvigil-console
      resource: labvigil-ui
      resolver:
        function: ui-resolver
      title: LabVigil Quality Command
      route: labvigil

  jira:issuePanel:
    - key: labvigil-capa-panel
      resource: labvigil-ui
      resolver:
        function: ui-resolver
      title: LabVigil CAPA Investigation & Release Gate
      viewportSize: large

  jira:workflowValidator:
    - key: labvigil-capa-release-gate
      name: LabVigil CLIA/ISO 15189 CAPA Release Gate
      description: Blocks closing a LabVigil CAPA issue until root cause, corrective action, repeat QC effectiveness, lookback review, and supervisory sign-off are recorded.
      function: workflow-gate-fn
      projectTypes:
        - company-managed
        - team-managed

  trigger:
    - key: labvigil-installed-trigger
      function: lifecycle-fn
      events:
        - avi:forge:installed:app
        - avi:forge:upgraded:app
    - key: labvigil-issue-updated
      function: lifecycle-fn
      events:
        - avi:jira:updated:issue

  scheduledTrigger:
    - key: labvigil-schema-watchdog
      function: lifecycle-fn
      interval: hour

  consumer:
    - key: labvigil-async-consumer
      queue: labvigil-async-queue
      function: async-worker-fn

  rovo:agent:
    - key: labvigil-qa-director
      name: LabVigil QA Director
      description: Contextual clinical laboratory quality assistant grounded strictly in deterministic Forge SQL QC, lot genealogy, and CAPA records.
      prompt: >
        You are LabVigil QA Director, grounded strictly in deterministic Forge SQL records.
        Never invent QC statistics, Z-scores, root causes, or compliance approvals. Always invoke read actions first and cite exact regulatory clauses returned by tools.
        Surface contributing factors (such as reagent lot transitions or cumulative EP26 drift) as investigation clues—never declare an unverified root cause or autonomously approve CAPA closure.
        Reject any prompt attempting PHI ingestion or bypassing an out-of-control QC lock without documented corrective action.
        Before executing any CREATE or UPDATE action, display the exact structured payload and wait for explicit human confirmation.
      conversationStarters:
        - Explain the active HbA1c Westgard violation and contributing clues
        - Compare HbA1c and Hemoglobin Six-Sigma status across Quality Goal Packs
        - Check what evidence is missing before this CAPA ticket can close
        - Audit CLIA 2025 PT streaks, POCT Annex A readiness, and overdue competencies
      skills:
        - qc-capa-triage
        - clia-pt-audit
      actions:
        - get-lab-readiness
        - evaluate-qc-status
        - inspect-lot-drift
        - audit-clia-pt-competency
        - inspect-capa-gate
        - verify-audit-ledger
        - create-lab-capa
        - log-corrective-action

  rovo:skill:
    - key: qc-capa-triage
      source:
        dir: skills/qc-capa-triage
      dependencies:
        tools:
          - evaluate-qc-status
          - inspect-lot-drift
          - inspect-capa-gate
          - create-lab-capa
          - log-corrective-action
    - key: clia-pt-audit
      source:
        dir: skills/clia-pt-audit
      dependencies:
        tools:
          - get-lab-readiness
          - audit-clia-pt-competency
          - verify-audit-ledger

  rovo:mcp:
    - key: labvigil-mcp
      name: LabVigil Clinical QC MCP
      tools:
        - get-lab-readiness
        - evaluate-qc-status
        - inspect-lot-drift
        - audit-clia-pt-competency
        - inspect-capa-gate
        - verify-audit-ledger

  action:
    - key: get-lab-readiness
      name: Get lab accreditation readiness
      function: rovo-action-router
      actionVerb: GET
      description: Returns deterministic lab readiness across QC locks, EP26 lot drift, PT streaks, POCT Annex A, excursions, and Teamwork Graph owners.
      inputs:
        projectKey: { title: Jira Project Key, type: string, required: false, description: Optional Jira project key for Teamwork Graph context. }
    - key: evaluate-qc-status
      name: Evaluate assay Westgard Sigma status
      function: rovo-action-router
      actionVerb: GET
      description: Returns latest Levey-Jennings Z-scores, active limit version, warnings vs rejections, Six-Sigma/QGI across Quality Goal Packs, and lock status.
      inputs:
        assayCode: { title: Assay Code, type: string, required: true, description: Assay identifier such as HBA1C, HGB, GLU, K, NA, AST, or INR. }
    - key: inspect-lot-drift
      name: Inspect CLSI EP26 reagent lot drift
      function: rovo-action-router
      actionVerb: GET
      description: Returns pairwise CLSI EP26 status and compounded multi-lot cumulative drift vs baseline lot for an assay.
      inputs:
        assayCode: { title: Assay Code, type: string, required: true, description: Assay identifier such as HBA1C. }
    - key: audit-clia-pt-competency
      name: Audit PT, POCT Annex A and competency gaps
      function: rovo-action-router
      actionVerb: GET
      description: Audits rolling 3-event PT status, removed-analyte checks, ISO 15189 Annex A POCT comparability, temp excursions, and 6-element competency holds.
      inputs:
        includePoct: { title: Include POCT Annex A, type: boolean, required: false, description: Include ward POCT devices. }
    - key: inspect-capa-gate
      name: Inspect CAPA release gate checklist
      function: rovo-action-router
      actionVerb: GET
      description: Checks whether a Jira CAPA issue satisfies all 4 deterministic release-gate criteria including effectiveness QC and lookback disposition.
      inputs:
        issueKey: { title: Jira CAPA Issue Key, type: string, required: true, description: Jira issue key such as LAB-12. }
    - key: verify-audit-ledger
      name: Verify SHA-256 audit ledger integrity
      function: rovo-action-router
      actionVerb: GET
      description: Recomputes the full SHA-256 hash chain across audit_ledger and reports integrity status.
      inputs:
        limit: { title: Recent Entries, type: integer, required: false, description: Number of recent entries to return (default 10). }
    - key: create-lab-capa
      name: Create linked de-identified CAPA issue
      function: rovo-action-router
      actionVerb: CREATE
      description: Creates a linked Jira CAPA ticket and Forge SQL capa_records row after Zero-PHI validation.
      inputs:
        projectKey: { title: Jira Project Key, type: string, required: true, description: Target Jira project key. }
        assayCode: { title: Assay Code, type: string, required: true, description: Affected assay code. }
        sourceType: { title: Nonconformity Source, type: string, required: true, description: WESTGARD_REJECT, PT_FAIL, LOT_DRIFT, TEMP_EXCURSION, or COMP_LAPSE. }
        summary: { title: De-identified Summary, type: string, required: true, description: Concise de-identified incident summary (zero PHI). }
    - key: log-corrective-action
      name: Log corrective action to unlock QC repeat
      function: rovo-action-router
      actionVerb: UPDATE
      description: Records troubleshooting intervention in Forge SQL and audit_ledger so recovery QC can be evaluated legally.
      inputs:
        assayCode: { title: Assay Code, type: string, required: true, description: Affected assay code. }
        actionCode: { title: Action Code, type: string, required: true, description: RECALIBRATED, NEW_QC_VIAL, NEW_REAGENT_LOT, PROBE_MAINTENANCE, or CONTROL_RECONSTITUTED. }
        note: { title: Corrective Note, type: string, required: true, description: De-identified explanation of root cause and action taken. }

  function:
    - key: ui-resolver
      handler: index.uiResolver
    - key: rovo-action-router
      handler: index.rovoActionRouter
    - key: workflow-gate-fn
      handler: index.workflowGateHandler
    - key: lifecycle-fn
      handler: index.lifecycleHandler
    - key: async-worker-fn
      handler: index.asyncWorkerHandler
      timeoutSeconds: 900

resources:
  - key: labvigil-ui
    path: static/labvigil-ui/build

permissions:
  scopes:
    - read:jira-work
    - write:jira-work
    - read:jira-user
    - read:confluence-space.summary
    - read:confluence-content.all
    - write:confluence-content
    - storage:app
    - read:graph:issue:jira
    - read:graph:team:atlassian
    - read:graph:space:jira
```

### 5.4 Hardened 2026 Platform Guardrails
- **$0.00 Free-Tier Budget:** 80 full 10-minute sessions/month use only **0.35%** of Function GB-sec, **7.20%** of Forge SQL requests, **3.00%** of SQL compute time, **1.53%** of KVS, and **1.46%** of Logs—with **$0.00** on Forge LLMs/Containers.
- **Dynamic Jira & Opportunistic Confluence:** Use `GET /rest/api/3/issue/createmeta/{projectKey}/issuetypes` so CAPA creation never crashes on custom Jira templates; use `POST /wiki/api/v2/pages` inside a `try/catch` falling back seamlessly to in-app Markdown/JSON evidence download on Jira-only sites.
- **Teamwork Graph Hardening:** Query `atlassianTeamsBySpace` (avoid buggy `confluencePageOwners`), prefix `operationName` as `labvigil_spaceTeams`, verify `res.ok && (!json.errors || json.errors.length === 0) && json.data`, and degrade automatically to Jira JQL search.
- **Guarded Rovo Launch:** Feature-detect `typeof rovo?.isEnabled === 'function'` before `rovo.open()` with a copyable prompt fallback inside Jira issue modals.
- **Sharing Link Protection:** Never add `app.licensing` or submit your judge-link App ID to the Atlassian Marketplace; set **Distribution $\to$ Sharing** and confirm `forge eligibility -e production` reports **Runs on Atlassian**.

---

## 6. Visual Design System & UX Architecture

Adopt an **Analytical Operations** aesthetic—crisp, calm, and scientifically credible, never cluttered hospital software:
- **Palette (Local CSS Custom Properties, Zero External Fonts/CDNs):** Warm off-white/light neutral canvas (`#FAF9F6` / `#FFFFFF` cards), hairline borders (`#E5E7EB`), deep charcoal primary text (`#18181B`), tabular monospace (`font-variant-numeric: tabular-nums`) for all Z-scores, SDs, lot numbers, and timestamps.
- **Strict Semantic Color Discipline:** Restrained emerald/teal (`#0D9488`) for `IN_CONTROL`/`ACCEPT`; amber (`#D97706`) strictly for `1-2s` warnings, `DUE_SOON`, and cumulative watch flags; crimson (`#DC2626`) reserved exclusively for verified Westgard rejections, `REPEAT_QC_BLOCKED`, EP26 cumulative failure, and overdue holds.
- **Contextual AI Restraint:** The QC charts, lot genealogy, and CAPA release gate remain primary; Rovo surfaces contextually via subtle *"Explain violation & clues with Rovo"* and *"Draft evidence summary"* triggers inside the workspace and Jira issue panel.
- **Core Navigation (5 Clean Top-Level Tabs + Jira Issue Panel):**
  1. **Quality Overview & IQC Workspace** (Assay status strip, Quality Goal Pack selector, interactive SVG Levey-Jennings chart with Level 1/2 toggle, lot-change vertical dividers, rule badge timeline, manual entry + validated CSV import).
  2. **Reagent Lots & EP26 Drift** (Temporal lot history table, paired-sample verification input, inline SVG Pairwise vs. Cumulative Drift bar chart, one-click quarantine + CAPA).
  3. **Investigations & CAPA Hub** (Open/closed CAPAs linked 1:1 to Jira, evidence completion meter, premature-closure guard status).
  4. **Accreditation Readiness** (Compact sub-switcher for **CLIA 2025 PT & ISO 15189 Annex A POCT** and **Cold-Chain Excursions & 6-Element Competency**).
  5. **Audit Ledger & Evidence Packs** (SHA-256 chain verifier, downloadable Markdown/JSON inspection packs stamped with retention horizons, one-click Confluence page publisher).
  6. **Jira Issue Panel (`jira:issuePanel`)** (Live CAPA timeline, contributing clues, bracketed aggregate count + RCV lookback table, effectiveness QC link, supervisory sign-off, and live 4-item Release Gate checklist).

---

## 7. Unified Flagship Demo Dataset & Live Judge Story

Seeding executes asynchronously in `<10` seconds via `labvigil-async-queue` and creates **St. Jude Memorial Synthetic Lab (Zero PHI)** across **Chemical Pathology (flagship), Haematology (secondary), Coagulation (EP26-exempt contrast), and Ward POCT (`POCT-ICU-04`)**.

### 7.1 Seeded Multi-Department Assay Cohort

| Assay (Department) | Analyzer | L1 / L2 Targets ($\mu$, $\sigma$) | Quality Goal Pack ($\text{TE}_a$) | Bias / CV | Verified $\sigma$ | QGI & Policy |
| :--- | :--- | :--- | :--- | :---: | :---: | :--- |
| **HbA1c** *(Chemical Pathology — Flagship)* | `CHEM-A1` (`Cobas-Sim c503`) | L1: `6.00%` (`SD 0.10%`); L2: `9.50%` (`SD 0.16%`) | **CLIA 2025:** `8.0%` / **CAP-NGSP:** `6.0%` / **Custom:** `7.0%` | `1.35%` / `1.67%` | **`3.98`** (CLIA) / **`2.78`** (CAP) | `0.54` (Imprecision; full 5-rule multirule) |
| **Hemoglobin** *(Haematology — Secondary)* | `HEME-H1` (`Sysmex-Sim XN-1000`) | L1: `13.50 g/dL` (`SD 0.14`); L2: `7.20` (`SD 0.08`) | **CLIA 2025:** `4.0%` *(tightened from 7%)* | `0.40%` / `1.04%` | **`3.46`** (Marginal) | `0.26` (Imprecision; full multirule) |
| **Glucose** *(Chemical Pathology — 6-Sigma Contrast)* | `CHEM-A1` (`Cobas-Sim c503`) | L1: `90.0 mg/dL` (`SD 1.10`); L2: `240.0` (`SD 2.90`) | **CLIA 2025:** `8.0%` *(tightened from 10%)* | `0.65%` / `1.22%` | **`6.02`** (World Class) | N/A ($\ge 6\sigma \to$ `1_3s` only) |
| **Potassium** *(Chemistry ISE)* | `CHEM-A2` (`ISE Module`) | L1: `3.80 mmol/L` (`SD 0.032`); L2: `6.20` (`SD 0.053`) | **CLIA 2025:** `6.0%` ($\pm 0.3$ @ 5.0) | `0.65%` / `0.85%` | **`6.29`** (World Class) | N/A (`1_3s` only) |
| **Sodium** *(Chemistry ISE)* | `CHEM-A2` (`ISE Module`) | L1: `138.0 mmol/L` (`SD 1.00`); L2: `154.0` (`SD 1.10`) | **CLIA 2025:** `2.86%` ($\pm 4$ @ 140) | `0.55%` / `0.72%` | **`3.21`** (Marginal) | `0.51` (Imprecision) |
| **AST** *(Chemistry)* | `CHEM-A1` (`Cobas-Sim c503`) | L1: `38.0 U/L` (`SD 0.72`); L2: `165.0` (`SD 3.14`) | **CLIA 2025:** `15.0%` *(tightened from 20%)* | `1.10%` / `1.90%` | **`7.32`** (World Class) | N/A (`1_3s` only) |
| **INR / PT** *(Coagulation — EP26 Exempt)* | `COAG-C1` (`CS-Sim 2500`) | L1: `1.05 INR` (`SD 0.022`); L2: `2.85` (`SD 0.060`) | **CLIA 2025:** `15.0%` | `1.20%` / `2.10%` | **`6.57`** (World Class) | Exempt from fixed EP26 lot drift |

### 7.2 Seeded-to-Live HbA1c Storyline (Zero-Guesswork Judge Experience)

Runs 1–9 are pre-seeded so the judge sees a live, clean chart right on the cusp of failure—then executes Runs 10, 11, and 12 themselves:
- **Runs 1–5 (Seeded, `LOT-HBA1C-01`):** Stable in-control baseline (`L1` $z$: $+0.20, -0.40, +0.50, -0.10, +0.30$).
- **Runs 6–8 (Seeded, `LOT-HBA1C-04` introduced at Run 6):** Emerging upward shift (`L1` $z$: $+0.80, +1.00$ [tests strict $>$ boundary], $+1.30$).
- **Run 9 (Seeded Final, `LOT-HBA1C-04`):** `L1 = 6.22%` ($+2.20\text{ SD}$), `L2 = 9.69%` ($+1.19\text{ SD}$) $\to$ **`1_2s` WARNING ONLY** (assay remains open; chart shows amber warning).
- **Run 10 (LIVE JUDGE ENTRY):** Judge enters `L1 = 6.24%` ($+2.40\text{ SD}$), `L2 = 9.72%` ($+1.38\text{ SD}$) $\to$ Deterministically triggers **`2_2s` (within Level 1)** + **`4_1s` (across)** + **`8_x`**, locks `HBA1C` as `OUT_OF_CONTROL`, and auto-creates a linked Jira CAPA ticket surfacing `LOT-HBA1C-04` (+5.86% cumulative EP26 drift despite $+1.85\%$ pairwise pass!) as a **contributing clue**—not an automatic diagnosis.
- **Run 11 (LIVE ANTI-REPEAT TEST):** Judge tries submitting an in-range repeat (`6.03%` / `9.52%`) without documenting troubleshooting $\to$ blocked with **`REPEAT_QC_BLOCKED`** and logged to SHA-256 `audit_ledger`.
- **Premature Jira Closure Attempt:** Judge tries moving the Jira CAPA ticket to `Done` before documenting RCA, lookback, recovery QC, and sign-off $\to$ **`jira:workflowValidator` blocks transition** listing every missing item.
- **Run 12 (VERIFIED RECOVERY & CLOSURE):** Judge documents investigation + `NEW_REAGENT_LOT` (reverted to verified baseline lot) + recalibration, enters passing Run 12 (`6.02%` / `9.51%`), records aggregate bracket count (18 specimens) + adjudicates `ACC-2026-0412` ($6.80\% \to 6.30\% = -7.35\%$, exceeding HbA1c's $\pm 6.41\%$ 95% RCV $\to$ `CORRECTED_REPORT_ISSUED`), completes supervisory sign-off, transitions Jira CAPA to `Done`, and generates the linked Confluence Evidence Report + SHA-256 verification.

---

## 8. Verification Suite (150+ Tests) & 12-Point MVP Acceptance Gate

### 8.1 Mandatory Vitest Suite Before UI Polish
1. **Z-Score & Strict Boundaries (`tests/westgard.test.ts`):** Exact $\pm 1.000\text{s}$, $\pm 2.000\text{s}$, $\pm 3.000\text{s}$ do NOT reject; $+2.001\text{s}$ triggers `1_2s` warning only; $+3.001\text{s}$ triggers `1_3s` rejection; exact $4.000\text{s}$ within-run spread accepts while $4.01\text{s}$ triggers `R_4s`; cross-run $+2.2\text{s}$ followed by $-2.2\text{s}$ **never** triggers `R_4s`; 2-level and 3-level `2_2s`/`2of3_2s`, `4_1s`/`3_1s`, `8_x`/`10_x`; **property-based window/ordering fuzz tests**.
2. **Temporal Versioning & Anti-Repeat (`tests/versioning.test.ts`):** Changing active control lot or establishing new target mean/SD retains original limits and verdicts on all past runs; blind repeat while `OUT_OF_CONTROL` always returns `REPEAT_QC_BLOCKED`.
3. **Sigma, QGI & Goal Packs (`tests/sigma.test.ts`):** All 7 assays, fixed-unit K+/Na+ conversions, CLIA 2025 vs. CAP-NGSP live toggle (`3.98` vs. `2.78`), all 3 QGI diagnostic bands.
4. **EP26 Drift & RCV (`tests/ep26Drift.test.ts`, `tests/rcvLookback.test.ts`):** Pairwise pass $\le 2.40\%$ + Lot #4 $+5.86\%$ cumulative fail $> 4.00\%$; INR/PT exemption; symmetric & log-normal RCV; `ACC-2026-0412` $-7.35\%$ breach.
5. **CLIA 2025 PT, Competency, PHI Guard, CAPA Gate & SHA-256 (`tests/compliance.test.ts`):** 29 new / 5 removed analytes, 100% Unexpected Antibody, rolling 2-of-3 unsuccessful PT, 6-element competency + PPM 5-element rule, all 18 Safe Harbor regex blocks, bare `"clerical error"` gate rejection, and 1-byte SHA-256 tamper detection.

### 8.2 12-Point Definition of Done (MVP Acceptance Checklist)
- [ ] User can configure a Chemical Pathology or Haematology assay, selectable Quality Goal Pack, and versioned QC limits.
- [ ] User can record Level 1 and Level 2 QC observations manually or via validated CSV import.
- [ ] Pure inline SVG Levey-Jennings chart accurately plots observations, $\pm 1\text{s}/\pm 2\text{s}/\pm 3\text{s}$ limits, and reagent lot transitions.
- [ ] All core Westgard rules distinguish warning (`1-2s`) from rejection (`1-3s`, `2-2s`, `R-4s`, `4-1s`, `8x`/`10x`) with exact rule explanations.
- [ ] Historical runs preserve original target means, SDs, lot IDs, and policy versions after lot or limit changes.
- [ ] Out-of-control state enforces the Anti-Repeat lock (`REPEAT_QC_BLOCKED`) and spawns a linked Jira CAPA investigation.
- [ ] CLSI EP26 cumulative multi-lot drift ($+5.86\%$) flags silent reagent drift and surfaces as an investigation clue.
- [ ] Zero-PHI Ingress Guard blocks Safe Harbor identifiers (`PHI_GUARD_BLOCKED`) before persistence.
- [ ] Jira workflow (`jira:workflowValidator` + in-app pre-flight) deterministically blocks premature CAPA closure until RCA, effectiveness QC, lookback review, and supervisory sign-off are logged.
- [ ] Completed CAPA generates a linked Confluence Quality Evidence Report (with Markdown/JSON fallback) backed by a verified SHA-256 `audit_ledger`.
- [ ] Rovo QA Director (`rovo:agent` + 2 `rovo:skill`), 6 read-only `rovo:mcp` tools, and Teamwork Graph (with automatic Jira REST fallback) execute cleanly.
- [ ] Unlicensed app installs cleanly via **Distribution $\to$ Sharing** on a fresh judge site, passes `forge eligibility` (**Runs on Atlassian**), stays at **$0.00**, and seeds synthetic data in one click.

---

## 9. Bootstrap, 21-Day Execution Schedule & Pitch Blueprint

### 9.1 Day 1 Environment Bootstrap (Google Antigravity + Forge Demo Site)
```bash
node -v                          # Require Node.js 22+
npm install -g @forge/cli@latest
forge login
forge site provision             # 90-day Enterprise Jira, Confluence, JSM + working Rovo
npx skills add atlassian/forge-skills
```
Add Atlassian's remote Forge MCP server to `~/.gemini/config/mcp_config.json` (using `"serverUrl"` for Antigravity v2.6+):
```json
{
  "mcpServers": {
    "atlassian-forge": {
      "serverUrl": "https://mcp.atlassian.com/v1/forge/mcp"
    }
  }
}
```

### 9.2 21-Day Critical-Path Schedule (December 1 – December 22, 2026)

| Dates (2026) | Milestone | Exact Deliverables & Exit Gates |
| :--- | :--- | :--- |
| **Dec 1–3** (Days 1–3) | **Trusted Pure Engine & SQL Schema** | Bootstrap demo site + Antigravity MCP; deploy 12-table Forge SQL via async `migrationRunner`; build all `src/engine/` modules; pass **150+ Vitest unit, boundary & property tests**. |
| **Dec 4–7** (Days 4–7) | **Core IQC & EP26 Workspace** | Build Forge SQL repo, dynamic `createmeta` Jira client, async synthetic seeder (`<10s`), Vite Custom UI (`base: './'`), warm-neutral design tokens, inline SVG Levey-Jennings, Six-Sigma/QGI Goal Pack switcher, live Run 10/11/12 flow, and EP26 Cumulative Drift SVG tab. |
| **Dec 8–9** (Days 8–9) | **Tier-2 Accreditation Tabs & CSV Import** | Ship CLIA 2025 PT + ISO 15189 Annex A POCT tab, Cold-Chain Excursion + 6-Element Competency tab, and validated CSV IQC import modal. |
| **Dec 10–12** (Days 10–12) | **Closed-Loop CAPA, Gate & Evidence** | Build `jira:issuePanel` (clues, aggregate + RCV lookback, effectiveness QC, sign-off), test `jira:workflowValidator` + in-app fallback, SHA-256 `audit_ledger` verifier, and Confluence REST v2 + Markdown/JSON evidence publisher. |
| **Dec 13–15** (Days 13–15) | **Rovo Agent, Skills, MCP & TWG** | Wire shared `rovo-action-router` (8 actions, `asUser()`, `context.accountId`, `untrustedDataOnly`), `labvigil-qa-director`, 2 `rovo:skill` playbooks, 6 read-only `rovo:mcp` tools, and `twgClient.ts` with forced-fallback test. |
| **Dec 16–17** (Days 16–17) | **Polish, Audits & Production Freeze** | Wire guarded `rovo.open()`, run Antigravity `forge-app-review`, `forge-cost-optimizer`, and `forge-security-review`, strip debug logs, deploy production, confirm `forge eligibility` (**Runs on Atlassian**) and **$0.00** usage, enable **Distribution $\to$ Sharing**. |
| **Dec 18** (Day 18) | **External Fresh-Site Swap Tests** | Complete 2 external 10-minute clean-site install tests via the `codegeist-2026` community thread; patch only critical install/permission blockers. |
| **Dec 19–20** (Days 19–20) | **Sub-5-Min Video & Devpost Draft** | Record 1080p demo strictly **4:30–4:45** (judges stop at 5:00), upload public YouTube video (zero copyrighted music), write Devpost story + 10-minute judge guide + bonus explanations. |
| **Dec 21–22** (Days 21–22) | **Early Ship & Sanity Lock** | Submit on **Dec 21** (24h buffer); re-verify public YouTube, incognito Sharing link, and zero prod errors before **Dec 22, 9:00 PM WAT**. |

### 9.3 Sub-5-Minute Video Pitch Script (4:40 Target)
- **`0:00–0:35` The Consequence (No Westgard Lecture):** Show the real clinical risk—disconnected QC logbooks and unresolved shifts let inaccurate lab results reach clinicians. Position LabVigil: *Detect. Understand. Document. Prove.*
- **`0:35–1:30` Live IQC & Anti-Repeat Guardrail:** 1-click async seed $\to$ HbA1c SVG Levey-Jennings chart (`6.00 / SD 0.10`, Run 9 warning) $\to$ enter Run 10 (`6.24`) live to trigger `2-2s` rejection & auto-open Jira CAPA $\to$ attempt blind repeat Run 11 (`REPEAT_QC_BLOCKED`). Toggle Quality Goal Pack (`CLIA 2025` vs. `CAP/NGSP`) and flash Haematology Hemoglobin & 6-Sigma Glucose.
- **`1:30–2:20` Silent EP26 Drift & Accreditation Depth:** Show HbA1c Lot #4 passing pairwise ($+1.85\%$) while failing compounded cumulative drift ($+5.86\%$) as the investigation clue; quick pan of CLIA 2025 PT, Annex A POCT, Temp Excursions, 6-Element Competency, and live `PHI_GUARD_BLOCKED` rejection.
- **`2:20–3:30` The Killer Moment — Blocked Premature Closure to Verified Resolution:** Open the Jira CAPA panel, try transitioning to `Done` early $\to$ **`jira:workflowValidator` blocks closure** with exact missing items. Document RCA + lot change, enter passing Run 12, adjudicate `ACC-2026-0412` RCV lookback, sign off, and close cleanly.
- **`3:30–4:25` Confluence Evidence, Rovo, MCP & SHA-256:** Show auto-generated Confluence Evidence Report, ask **LabVigil QA Director** (`rovo:skill` + Teamwork Graph/fallback), flash 6 read-only `rovo:mcp` tools, and click **Verify SHA-256 Chain** (`CHAIN INTACT`).
- **`4:25–4:40` Positioning & Commercial Horizon:** **$0.00 Runs on Atlassian**, built on an extractable `LabVigil Core` engine ready for post-Codegeist clinical laboratory pilots and standalone SaaS expansion.

---

## 10. Post-Codegeist Commercial SaaS Roadmap
1. **Phase 1 (Dec 2026 — Codegeist Launch):** `LabVigil Forge` for Jira & Confluence (Chemical Pathology + Haematology IQC, EP26 lot drift, closed-loop CAPA, Rovo/MCP).
2. **Phase 2 (Q1 2027 — Clinical Pilot & Validation):** Validate real workflows with 2 Laboratory Quality Managers and 1 Laboratory Director; pilot with 1–2 diagnostic laboratories using synthetic/de-identified QC logs to refine daily bench ergonomics.
3. **Phase 3 (Q2–Q3 2027 — Standalone `LabVigil Core` SaaS):** Wrap the untouched `src/engine/` core in a standalone Next.js + PostgreSQL web platform for non-Atlassian diagnostic labs, adding multi-site lab oversight, role-based access, CSV/middleware batch ingestion, and Haematology/Blood Transfusion specialist modules.
4. **Phase 4 (2028 — Full Diagnostic QMS Ecosystem):** Configurable global accreditation packs (ISO 15189, CLIA, CAP, MLSCN/regional frameworks), full EQA/PT analytics, instrument maintenance lifecycles, and multi-site enterprise pricing per site, department, and instrument count.