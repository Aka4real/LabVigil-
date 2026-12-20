# LabVigil Privacy Policy

**Effective Date:** December 20, 2026  
**App Owner:** Akaolisa Enwedo (`LabVigil`)  
**Contact:** enwedogift@gmail.com · https://github.com/Aka4real/LabVigil-/issues

---

## 1. Architecture & Data Residency (`Runs on Atlassian`)

LabVigil is built natively on **Atlassian Forge** and is eligible for the **Runs on Atlassian** program:

- **Zero External Servers or Third-Party Egress:** LabVigil does not transmit, copy, or store customer data on any external servers, third-party databases, or external AI endpoints.
- **Atlassian-Hosted Storage Only:** All application records reside exclusively within Atlassian-hosted **Forge SQL** and **Forge KVS** inside the customer's Atlassian Cloud site boundary.
- **Native Rovo Processing:** Conversational QA features use Atlassian's native `rovo:agent`, `rovo:skill`, and `rovo:mcp` modules governed by Atlassian's Cloud privacy and AI transparency policies.

---

## 2. Zero-PHI by Design (HIPAA Safe Harbor Perimeter)

LabVigil is an **administrative laboratory quality management system (QMS)** and is **not** designed to store Protected Health Information (PHI) or patient medical records:

- Every manual input, CSV batch upload, lookback accession, Rovo action input, and Jira/Confluence payload is deterministically scanned against all **18 HIPAA Safe Harbor identifier categories** (`45 CFR § 164.514(b)(2)`).
- Submissions containing suspected patient names, SSNs, MRNs, full dates of birth, phone numbers, email addresses, street addresses, or other prohibited identifiers are rejected (`PHI_GUARD_BLOCKED`) prior to persistence.
- Users must reference only opaque, de-identified laboratory accession tokens (e.g., `ACC-2026-0412`), assay codes, reagent/control lot numbers, and de-identified staff codes.

---

## 3. Data Stored Inside Atlassian Forge

Within the customer's Atlassian Cloud Forge storage, LabVigil stores only laboratory quality management metadata necessary to operate the app:

- Assay configurations, control lot & limit versions, internal QC runs, Westgard/Six-Sigma metrics, and reagent lot-to-lot (CLSI EP26) studies.
- Proficiency testing (PT) event summaries, cold-chain storage sensor readings, de-identified staff competency statuses, CAPA investigation records, opaque lookback accession tokens, and SHA-256 audit ledger entries.
- Atlassian Cloud `accountId` references (stored strictly within Atlassian-hosted Forge SQL/KVS) to record operator attribution, supervisory sign-off, and audit trail accountability. No additional personal profile data is copied outside Atlassian Cloud.

---

## 4. Permissions & Scopes

LabVigil requests only the Jira Cloud, Confluence Cloud, Forge Storage, and Teamwork Graph scopes declared in `manifest.yml` to create/validate CAPA issues, publish Quality Evidence Reports, and display Atlassian Team ownership. All interactive Teamwork Graph and Confluence calls execute strictly in the invoking user's own permission context (`api.asUser()`).

---

## 5. Data Deletion & Retention

- All data stored by LabVigil lives in the customer's Forge app installation and can be wiped at any time via the in-app **Reset Clean** control or by uninstalling the app from the Atlassian site.
- Statutory retention dates displayed in LabVigil (e.g., `42 CFR 493.1105`) are informational compliance metadata to assist laboratory quality teams with local record governance.

---

## 6. Contact

For privacy or security inquiries, contact **enwedogift@gmail.com** or open an issue at https://github.com/Aka4real/LabVigil-/issues.
