/**
 * Externalized English UI copy, plain-language Westgard rule explanations,
 * and "What does this mean?" glossary definitions for LabVigil.
 * All UI strings live here from M0 onward (English only in v1).
 */

export const EN_COPY = {
  appName: 'LabVigil',
  appTagline: 'Laboratory quality control, lot traceability, and investigation workspace.',
  compliancePosture:
    'Designed to support ISO 15189-style record keeping and review. Zero patient identifiers stored.',
  freeTextSafetyHint: 'Do not type patient names.',
  whatDoesThisMean: 'What does this mean?',
  closeLabel: 'Close',
  offlineStates: {
    saved: 'Saved',
    saving: 'Saving',
    offline: 'Offline — will send',
    signedOutDraftSaved: 'You were signed out. Your draft is saved.',
  },
  nav: {
    overview: 'Today',
    charts: 'Charts & Analytics',
    stock: 'Stock & Requisitions',
    calibrations: 'Calibrations',
    tickets: 'Investigations',
    reviews: 'Weekly Reviews',
    director: 'Director Dashboard',
    readiness: 'Lab Readiness',
    setup: 'Setup & Catalog',
    people: 'People & Settings',
    audit: 'Audit & Reports',
    platform: 'Platform Console',
  },
  status: {
    cleared: 'Cleared for patient testing',
    notCleared: 'Not cleared — do not report patient results for this assay',
    warning: 'Accepted with warning',
    due: 'Pending / Due',
    overdue: 'Overdue',
    retrying: 'Retry required',
    blocked: 'Blocked',
    passedAfterRetry: 'Passed after retry',
    noValidCalibration: 'No valid calibration',
    estimateLabel: 'Estimate',
    suspectedNotConfirmed: 'Investigation lead only — not a confirmed root cause.',
  },
  westgardPlainMessages: {
    '1-2s': 'One result is a little far from the target. It is accepted, but keep an eye on it.',
    '1-3s':
      'One result is very far from the target. This is usually a one-off problem: a bubble, a mixing or pipetting slip, or a bad vial. Re-mix and run again.',
    '2-2s':
      'Two results are too high (or too low) on the same side. That usually means a steady shift, such as calibration, reagent or control material.',
    'R-4s':
      'One control is too high and another too low in the same run. That usually means random scatter: mixing, pipetting or a bubble.',
    '4-1s':
      'Four results in a row sit on the same side of the target and fairly far from it. A slow shift is starting.',
    '10x':
      'Ten results in a row are on the same side of the target. A small but steady shift has built up.',
    '7T':
      'Seven results in a row are steadily climbing or falling. Watch for a developing drift.',
  } as Record<string, string>,
  dashboardQuestions: {
    dueToday: 'What needs to be done today?',
    anythingFailing: 'Is anything failing?',
    atRisk: 'Is any equipment or material at risk?',
    needsApproval: 'Does management need to approve anything?',
  },
  glossary: {
    QC: 'A daily check sample with a known target value run before patient testing to verify the analyser is accurate.',
    Westgard:
      'A standard set of simple pass, warning, and stop rules that spot sudden errors or slow drift in daily QC.',
    'Levey-Jennings':
      'A line chart plotting each QC result against the target average and spread limits so shifts are easy to spot.',
    '1-2s': 'One result is a little far from the target (beyond 2 SD). It is accepted, but keep an eye on it.',
    '1-3s':
      'One result is very far from the target (beyond 3 SD). Usually a one-off slip such as a bubble or pipetting error.',
    '2-2s':
      'Two results in a row (or two levels together) are too far on the same side of target. Usually a steady shift.',
    'R-4s':
      'In the same run, one control is far above target and another far below it. Usually random scatter or mixing.',
    '4-1s':
      'Four results in a row sit moderately far on the same side of target, warning that a slow shift is starting.',
    '10x':
      'Ten results in a row fall on the same side of target, showing a small but persistent bias has built up.',
    SD: 'Standard deviation — measures how spread out normal repeat QC results are around the target average.',
    'CV%':
      'Coefficient of variation — measures day-to-day wobble as a percentage of the target average. Lower is steadier.',
    Sigma:
      'A performance score comparing how much error is allowed against your actual bias and wobble. Higher is safer.',
    QGI: 'Quality Goal Index — when Sigma is low, hints whether the main issue is wobble (imprecision), offset (bias), or both.',
    EP26: 'A structured side-by-side comparison checking whether a new reagent lot gives the same results as the old lot.',
    RCV: 'Reference Change Value — tells you whether a difference between an original and retest result is larger than normal variation.',
    Calibration:
      'Teaching the analyser how to convert raw signals into exact concentration readings using known calibrator standards.',
    Lot: 'A single factory manufacturing batch of reagent, control, or calibrator tracked from arrival until finished or expired.',
    'Onboard Stability':
      'How long a reagent or control remains reliable after opening or loading on the analyser — often much shorter than sealed expiry.',
    CAPA: 'Corrective and Preventive Action — the documented steps taken to fix a problem and stop it from happening again.',
  } as Record<string, string>,
  theme: {
    light: 'Light theme',
    dark: 'Dark theme',
  },
} as const;

export type GlossaryTermKey = keyof typeof EN_COPY.glossary;
