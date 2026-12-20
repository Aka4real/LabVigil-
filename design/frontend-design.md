# LabVigil frontend design direction

## Product intent
LabVigil is a laboratory quality workspace, not a laboratory information system. Help bench staff, quality officers, supervisors and non-specialist managers answer: Is the process safe to continue? What needs attention? What action or evidence is required next?

Keep the deterministic QC engine, Forge SQL model, Jira workflows, Confluence evidence publishing and Rovo actions intact. This is a presentation and interaction redesign, not a change to clinical decision logic.

## Design principles
- Plain language first. Pair everyday explanations with technical labels; never make users decode an acronym before understanding a status.
- Action before analytics. Lead with what is safe, what is blocked, who owns the next step and what evidence is missing.
- Clinical restraint. Warm pale-green canvas, white surfaces, deep forest text and restrained green accent. Amber means caution; red means stop/rejection. No gradients, glass effects, neon or decorative AI-looking charts.
- Progressive disclosure. Short explanation first; formulas, rule IDs, citations and raw evidence remain available in detail views.
- Respect the operator. Readable controls, clear labels, visible focus, predictable navigation, helpful empty states and safe confirmations.
- Never turn missing or unknown data into a green pass.

## Information architecture
1. **Quality control** — assay selector, current status, latest run, Levey–Jennings chart, plain-language rule explanation, QC entry and corrective action.
2. **Reagent lots** — active/candidate lots, lot comparison, cumulative drift, quarantine state and verification evidence.
3. **Investigations** — open CAPAs, owner, age, trigger, next required step and four release-gate checks.
4. **Lab readiness** — PT performance, POCT comparability, competency, cold-chain excursions and accreditation gaps.
5. **Records & reports** — audit integrity, evidence packs, exports and Confluence publishing.

## Dashboard hierarchy
1. Page title and one-sentence description.
2. A prominent "Needs attention" summary only when real holds or overdue actions exist.
3. Four or five operational metrics: assays in control, assays on hold, open investigations, quarantined lots and overdue competencies.
4. Prioritized action list with owner and next step.
5. Assay and trend detail below the operational summary.

Keep regulatory acronyms, schema status and cryptographic implementation details out of the main headline. Place them in relevant detail or audit screens.

## Plain-language terminology
| Technical label | User-facing label |
|---|---|
| IQC | Daily quality control |
| Westgard rejection | Quality control failed |
| 1_2s | Early warning (rule ID in details) |
| 2_2s | Repeated high/low results — investigate |
| OUT_OF_CONTROL | On hold — do not release affected results |
| EP26 | Reagent lot comparison |
| Cumulative drift | Gradual change across reagent lots |
| CAPA | Investigation and corrective action |
| RCV lookback | Check whether earlier patient reports may be affected |
| Sigma / QGI | Assay performance (technical detail available) |
| SHA-256 audit chain | Audit record integrity |

Preserve exact technical values in secondary text or detail views. Plain language explains the result; it does not replace the deterministic rule.

## Core interactions
- QC entry clearly labels Level 1 and Level 2, units, active lot and the Evaluate results action. Provide input examples and inline validation.
- Results have three distinct outcomes: **Accept** (continue routine work), **Warning** (review trend; follow local policy), or **Stop and investigate** (show the lock and next permitted action).
- When blocked, explain what is blocked, why, what the operator may do and what remains prohibited. Logging a corrective action must not imply that recovery has been proven.
- Every action has a visible outcome: saved, pending, failed or not saved. Technical error codes may be shown secondarily.
- Demo reset is separated from routine work and requires confirmation.
- Tables support detailed review but are never the only way to understand status.

## Responsive behaviour
- Desktop: max content width about 1480px; use two columns only when both remain readable.
- Tablet: collapse two-column views before cards and forms become cramped.
- Mobile: scroll section navigation horizontally; stack cards; use full-width primary actions; use bottom-aligned modal sheets; keep tables horizontally scrollable rather than shrinking text.
- Aim for 44px touch targets. Essential information must never depend on hover.

## Accessibility and trust
- Body text is 14px minimum where practical.
- Keyboard focus is visible; tabs expose selected state.
- Statuses include text and visual cues, never color alone.
- Charts include a text summary of the trend and reference limits.
- Keep zero-PHI safeguards visible in context without turning every screen into a compliance warning.
- Do not claim "accreditation-ready" unless the displayed evidence supports that conclusion.

## Visual system
- Canvas #F5F7F6; surfaces #FFFFFF; primary text #172923; secondary text #52645C.
- Forest accent #176B52; borders #DFE7E3.
- Muted amber for warnings; restrained red for rejection.
- 9–14px corners, subtle borders, minimal shadows.
- System sans-serif typography; tabular numerals for measurements and timestamps.

## Implementation boundaries
- Preserve React, TypeScript, Vite and Forge Bridge.
- Preserve API calls, resolver contracts, types, data ownership and deterministic engine behaviour.
- Improve copy, hierarchy, responsive layout and accessibility incrementally.
- Add no runtime dependencies or external CDNs.
- Run UI build, typecheck and the existing Vitest suite after implementation.
