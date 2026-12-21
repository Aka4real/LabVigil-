# LabVigil — Judge Evaluation Guide (`judge.md`)

> **Public Evaluation Credentials Notice:** The accounts below belong **strictly to an isolated, synthetic demo laboratory (`PrecisionPath Diagnostics`)** containing **zero patient data (Zero-PHI)** and **zero access to real laboratory tenants**. These credentials are never displayed inside the application UI and are provided exclusively for judging.

## 1. Access Link

Open LabVigil in Jira:

- **Production App URL:** https://enwedogift.atlassian.net/jira/apps/bbd73096-370e-44db-8390-b80fa34f5977/6b4573ba-175c-45ba-ac45-1a00e2f4abd9

When the app opens, you will see the clean **Sign In** screen (with zero demo banners or mock data buttons).

---

## 2. Demo Login Accounts (`PrecisionPath Diagnostics`)

Both accounts sign into the **same isolated laboratory (`PrecisionPath Diagnostics`)**, where **60 days of deterministic QC history** has already been recorded across both accounts and the rest of the 15-member staff roster.

| Profile | Role | Email | Password |
| :--- | :--- | :--- | :--- |
| **Judge Account 1 — Top Director** | Laboratory Director (`director`) | `director@precisionpath-demo.lab` | `PrecisionDir!2026` |
| **Judge Account 2 — Scientist** | Medical Laboratory Scientist (`scientist`) | `scientist@precisionpath-demo.lab` | `PrecisionSci!2026` |

*(You can sign out from the header profile menu at any time and sign in as the other account inside the same browser session to compare permissions and cross-user telemetry.)*

---

## 3. Laboratory Staff Roster (15 Members Across All 8 Roles)

| # | Name | Role | Department | Login Provided |
| :- | :--- | :--- | :--- | :--- |
| 1 | **Dr. Amaka Okafor** | Laboratory Director (`director`) | Leadership | **Yes (Judge #1)** |
| 2 | Dr. Chidi Eze | Deputy Laboratory Director (`deputy_director`) | Leadership | Roster |
| 3 | Ngozi Adeyemi | Quality Manager (`quality_manager`) | Quality | Roster |
| 4 | Tunde Balogun | Senior Medical Laboratory Scientist (`senior_scientist`) | Chemical Pathology | Roster |
| 5 | Kemi Lawal | Senior Medical Laboratory Scientist (`senior_scientist`) | Immunoassay | Roster |
| 6 | **Ayo Mensah** | Medical Laboratory Scientist (`scientist`) | Chemical Pathology | **Yes (Judge #2)** |
| 7 | Ibrahim Yusuf | Medical Laboratory Scientist (`scientist`) | Chemical Pathology | Roster |
| 8 | Grace Nwosu | Medical Laboratory Scientist (`scientist`) | Immunoassay | Roster |
| 9 | David Okonkwo | Medical Laboratory Scientist (`scientist`) | Chemical Pathology | Roster |
| 10 | Halima Bello | New Scientist / Intern (`new_scientist`) | Chemical Pathology | Roster |
| 11 | Samuel Osei | New Scientist / Intern (`new_scientist`) | Immunoassay | Roster |
| 12 | Femi Adeola | Laboratory Technician (`technician`) | Chemical Pathology | Roster |
| 13 | Blessing Uche | Laboratory Technician (`technician`) | Chemical Pathology | Roster |
| 14 | Emeka Obi | Laboratory Technician (`technician`) | Immunoassay | Roster |
| 15 | Zainab Danjuma | Laboratory Inventory Officer (`inventory_officer`) | Stores | Roster |

---

## 4. Recommended 5-Minute Judging Walkthrough

1. **Sign in as the Scientist (`scientist@precisionpath-demo.lab`):**
   - Notice the header profile badge shows **Ayo Mensah · Medical Laboratory Scientist · PrecisionPath Diagnostics**.
   - Open **Today (Bench QC)** and **Charts & Analytics** to inspect the 60-day history across **Selectra ProM** (`LFT`, `FLP`) and **AutoBio AutoLumo A2000** (`THYROID`).
   - Check the **Immutable QC Telemetry & Operator History** table — you will see runs attributed to **both** Ayo Mensah (`scientist`) and **Dr. Amaka Okafor** (`director`), plus colleagues, with timestamps, Z-scores, and pass/warning/reject verdicts.
   - Notice the 3 planted diagnostic stories:
     - **ALT / AST** reagent lot shift (`LOT-LFT-SHIFT-26`, opened Day 52)
     - **ALP / TBIL / ALB** expired L2 control vial (`SEL-CTL-L2-OLD`)
     - **CHOL** failed calibration on Day 55 (`r² = 0.965`)
     - Plus **ALP** reagent low stock alert (`8%` remaining)
   - Note that **People & Settings** and **Director Dashboard** are restricted for a `scientist`.

2. **Sign out → Sign in as the Laboratory Director (`director@precisionpath-demo.lab`):**
   - Verify the profile badge changes to **Dr. Amaka Okafor · Laboratory Director · PrecisionPath Diagnostics**.
   - Open **Director Dashboard**, **Weekly Reviews** (1 signed past week + 1 pending review), **People & Settings** (all 15 staff members, lab join code, **Pending Approvals**, **Generate Invite Link**), and **Audit & Reports** (SHA-256 tamper-evident ledger).
   - Confirm Dr. Amaka Okafor sees Ayo Mensah's QC runs and every role-restricted action is enforced server-side.

3. **Test Real Lab Self-Service Onboarding (Optional):**
   - Sign out and click **Register a New Lab**.
   - Create a brand-new lab (completely isolated and empty — zero demo data appears inside it).
   - Copy its **Lab Join Code** or generate a single-use **72-hour Invite Link** from **People & Settings**, then test joining as a new staff member and approving/assigning their role as Lab Administrator.

---

## 5. Architecture & Compliance Posture

- *Designed to support ISO 15189-style record keeping and review.*
- **Runs on Atlassian:** Zero external network egress, zero external CDNs, zero external email/SMTP dependencies.
- **Zero-PHI:** No patient identifiers stored in Forge SQL or audit ledger entries. Passwords are salted with `scryptSync` and verified via `timingSafeEqual` with 5-attempt lockout; session and invite tokens are stored solely as SHA-256 digests.
