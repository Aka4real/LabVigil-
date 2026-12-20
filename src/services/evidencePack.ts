import {
  AuditChainVerificationResult,
  AuditLedgerEntry,
  verifyAuditChain,
} from '../engine/auditChain';
import {
  CapaGateResult,
  evaluateCapaGate,
} from '../engine/capaGate';
import {
  calculateStatutoryRetentionDate,
  StatutoryRetentionResult,
} from '../engine/clia2025Rulebook';
import { assertNoPhi } from '../engine/phiGuard';
import {
  CapaLookbackSpecimenRecord,
  CapaRecord,
  LabAssayRecord,
  QcRunRecord,
  ReagentLotRecord,
  ReagentLtlvStudyRecord,
} from '../storage/repo';

export interface BuildEvidencePackInput {
  readonly capa: CapaRecord;
  readonly assay: LabAssayRecord | null;
  readonly triggeringRun?: QcRunRecord | null;
  readonly recoveryRun?: QcRunRecord | null;
  readonly reagentLots?: readonly ReagentLotRecord[];
  readonly ltlvStudies?: readonly ReagentLtlvStudyRecord[];
  readonly lookbackSpecimens: readonly CapaLookbackSpecimenRecord[];
  readonly auditEntries: readonly AuditLedgerEntry[];
  readonly generatedAtIso?: string;
}

export interface CapaEvidencePack {
  readonly schemaVersion: 'labvigil.evidence.v1';
  readonly generatedAt: string;
  readonly jiraIssueKey: string;
  readonly assayCode: string;
  readonly title: string;
  readonly regulatoryBoundaryNotice: string;
  readonly retention: StatutoryRetentionResult;
  readonly gateResult: CapaGateResult;
  readonly auditChain: AuditChainVerificationResult;
  readonly markdown: string;
  readonly storageXhtml: string;
  readonly jsonPayload: Record<string, unknown>;
}

const REGULATORY_NOTICE =
  'Zero-PHI Administrative Quality Evidence Record. Non-Device QMS documentation per 21st Century Cures Act Section 3060; supports ISO 15189:2022 & CLIA 42 CFR Part 493 inspection readiness without Patient Health Information or automated LIS release.';

function escapeXml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtSigned(value: number | null | undefined, digits = 2, suffix = ''): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'N/A';
  }
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(digits)}${suffix}`;
}

/**
 * Generates an ISO 15189:2022 / CLIA 2025 closed-loop CAPA Evidence Pack in
 * Markdown, Confluence Storage XHTML, and canonical JSON, stamped with
 * 42 CFR 493.1105 statutory retention metadata and live SHA-256 chain proof.
 */
export function buildCapaEvidencePack(input: BuildEvidencePackInput): CapaEvidencePack {
  const generatedAt = input.generatedAtIso ?? new Date().toISOString();
  const assayCode = input.assay?.code ?? input.capa.assayId ?? 'GENERAL';
  const retentionCategory =
    assayCode === 'UNEXPECTED_ANTIBODY' || input.assay?.department === 'Immunohematology'
      ? 'BLOOD_BANK_21CFR606'
      : 'GENERAL_QC_PT_SOP';
  const retention = calculateStatutoryRetentionDate(retentionCategory, input.capa.createdAt);

  const gateResult = evaluateCapaGate({
    jiraIssueKey: input.capa.jiraIssueKey,
    sourceType: input.capa.sourceType,
    rootCause: input.capa.rootCause,
    correctiveAction: input.capa.correctiveAction,
    repeatQcVerified: input.capa.repeatQcVerified,
    repeatQcRunId: input.capa.repeatQcRunId,
    lookbackCompleted: input.capa.lookbackCompleted,
    aggregateSpecimenCount: input.capa.aggregateSpecimenCount,
    lookbackAccessions: input.lookbackSpecimens.map((s) => ({
      accessionToken: s.accessionToken,
      exceedsRcv: s.exceedsRcv,
      disposition: s.disposition,
      clinicianNotifiedAt: s.clinicianNotifiedAt,
    })),
    reviewerAccountId: input.capa.reviewerAccountId,
    reviewerSignedAt: input.capa.reviewerSignedAt,
  });

  const auditChain = verifyAuditChain(input.auditEntries);
  const title = `LabVigil CAPA Evidence Report — ${input.capa.jiraIssueKey} (${assayCode})`;

  const { confluencePageUrl: _systemConfluenceUrl, ...capaPhiCheckFields } = input.capa;

  assertNoPhi(
    {
      title,
      capa: capaPhiCheckFields,
      specimens: input.lookbackSpecimens,
      triggeringRun: input.triggeringRun ?? null,
      recoveryRun: input.recoveryRun ?? null,
    },
    'evidencePack',
  );

  const latestLtlv =
    input.ltlvStudies && input.ltlvStudies.length > 0
      ? input.ltlvStudies[input.ltlvStudies.length - 1]
      : null;

  const rcvBreaches = input.lookbackSpecimens.filter((s) => s.exceedsRcv);

  // Build Markdown document
  const mdLines: string[] = [
    `# ${title}`,
    '',
    `> **Regulatory Posture:** ${REGULATORY_NOTICE}`,
    '',
    '## 1. Investigation Metadata & Citations',
    '| Field | Value |',
    '| :--- | :--- |',
    `| Jira CAPA Key | \`${input.capa.jiraIssueKey}\` (ID \`${input.capa.jiraIssueId}\`) |`,
    `| Nonconformity Source | \`${input.capa.sourceType}\` |`,
    `| Assay / Analyzer | \`${assayCode}\` — ${input.assay?.name ?? 'Clinical Assay'} (${input.assay?.analyzerId ?? 'N/A'}) |`,
    `| Quality Goal Pack & Sigma | \`${input.assay?.goalPack ?? 'N/A'}\` | TEa \`${input.assay?.teaPct ?? 'N/A'}%\` | σ = \`${input.assay?.sigmaScore ?? 'N/A'}\` | QGI = \`${input.assay?.qgiScore ?? 'N/A'}\` |`,
    `| ISO 15189:2022 Clause | ${input.capa.isoClause} |`,
    `| CLIA / CFR Citation | ${input.capa.cliaCitation} |`,
    `| Statutory Retention | Retain until **\`${retention.retainUntilDate}\`** (${retention.citation}) |`,
    `| Generated Timestamp | \`${generatedAt}\` |`,
    '',
    '## 2. Contributing Investigation Clues & Chronology',
    ...(input.capa.suspectedFactors.length > 0
      ? input.capa.suspectedFactors.map((clue) => `- ${clue}`)
      : ['- No external contributing factor clues attached.']),
    '',
    ...(input.triggeringRun
      ? [
          `- **Triggering QC Run #${input.triggeringRun.runSeq} (\`${input.triggeringRun.runTimestamp}\`):** L1 \`${input.triggeringRun.l1Value}\` (${fmtSigned(input.triggeringRun.l1Z, 2, ' SD')}), L2 \`${input.triggeringRun.l2Value}\` (${fmtSigned(input.triggeringRun.l2Z, 2, ' SD')}) → Verdict \`${input.triggeringRun.verdict}\` (${[...input.triggeringRun.rejections, ...input.triggeringRun.warnings].map((f) => f.rule).join(', ') || 'None'}).`,
        ]
      : []),
    ...(latestLtlv
      ? [
          `- **Latest CLSI EP26-Ed2 Study:** Pairwise mean bias \`${fmtSigned(latestLtlv.meanBiasPct, 2, '%')}\` (limit \`±${latestLtlv.rejectionLimitPct.toFixed(2)}%\`, ${latestLtlv.pairwisePass ? 'PASS' : 'FAIL'}); Compounded cumulative drift vs Lot #1 \`${fmtSigned(latestLtlv.cumulativeDriftPct, 2, '%')}\` (CD \`±${latestLtlv.criticalDiffPct.toFixed(2)}%\`, ${latestLtlv.cumulativePass ? 'PASS' : 'EXCEEDED'}).`,
        ]
      : []),
    ...(input.recoveryRun
      ? [
          `- **Post-Action Recovery QC Run #${input.recoveryRun.runSeq} (\`${input.recoveryRun.runTimestamp}\`):** L1 \`${input.recoveryRun.l1Value}\` (${fmtSigned(input.recoveryRun.l1Z, 2, ' SD')}), L2 \`${input.recoveryRun.l2Value}\` (${fmtSigned(input.recoveryRun.l2Z, 2, ' SD')}) → Action \`${input.recoveryRun.correctiveActionCode ?? 'DOCUMENTED'}\`, Verdict \`${input.recoveryRun.verdict}\`.`,
        ]
      : []),
    '',
    '## 3. Root Cause, Corrective Action & Release Gate',
    `- **Root Cause Analysis (Human Verified):** ${input.capa.rootCause ?? '_Pending investigation_'}`,
    `- **Corrective Action Taken:** ${input.capa.correctiveAction ?? '_Pending corrective action_'}`,
    `- **Supervisory Sign-Off:** ${input.capa.reviewerAccountId ? `\`${input.capa.reviewerAccountId}\` at \`${input.capa.reviewerSignedAt}\`` : '_Pending supervisory sign-off_'}`,
    `- **Release Gate Verdict:** **${gateResult.allowed ? 'ALLOWED (All 4 Prerequisites Satisfied)' : 'BLOCKED (Closure Prohibited)'}**`,
    '',
    '| Gate Prerequisite | Status | Detail | Citation |',
    '| :--- | :---: | :--- | :--- |',
    ...gateResult.checklist.map(
      (item) => `| ${item.label} | **${item.passed ? 'PASS' : 'BLOCK'}** | ${item.detail} | ${item.citation} |`,
    ),
    '',
    '## 4. Bracketed Patient-Impact Lookback Review (42 CFR 493.1282 & 493.1291(k))',
    `- **Bracket Window:** \`${input.capa.bracketStartTs ?? 'N/A'}\` → \`${input.capa.bracketEndTs ?? 'N/A'}\``,
    `- **Aggregate Specimen Count in Bracket:** \`${input.capa.aggregateSpecimenCount}\``,
    `- **De-Identified Opaque Accession Pairs Evaluated:** \`${input.lookbackSpecimens.length}\` (**${rcvBreaches.length}** exceeding 95% RCV)`,
    '',
    ...(input.lookbackSpecimens.length > 0
      ? [
          '| Accession Token | Original | Retest | % Shift | 95% RCV Limit | Disposition | Clinician Notified |',
          '| :--- | ---: | ---: | ---: | ---: | :--- | :--- |',
          ...input.lookbackSpecimens.map(
            (s) =>
              `| \`${s.accessionToken}\` | ${s.originalValue} | ${s.retestValue ?? 'Pending'} | ${fmtSigned(s.pctShift, 2, '%')} | ±${s.rcvThresholdPct.toFixed(2)}% | \`${s.disposition}\` | ${s.clinicianNotifiedAt ?? '—'} |`,
          ),
        ]
      : ['_No individual accession retest rows recorded; aggregate lookback review logged._']),
    '',
    '## 5. Tamper-Evident SHA-256 Audit Chain Verification',
    `- **Integrity Status:** **\`${auditChain.status}\`** (${auditChain.verifiedCount} verified event(s))`,
    `- **Latest Sequence & Hash:** seq \`#${auditChain.latestSeqNo}\` | \`${auditChain.latestHash}\``,
    '',
  ];

  const markdown = mdLines.join('\n');

  // Build valid Confluence Storage XHTML
  const statusColor = gateResult.allowed ? 'Green' : 'Red';
  const statusTitle = gateResult.allowed ? 'GATE READY' : 'CLOSURE BLOCKED';
  const chainColor = auditChain.intact ? 'Green' : 'Red';

  const storageXhtml = [
    `<ac:structured-macro ac:name="info"><ac:rich-text-body><p><strong>LabVigil Zero-PHI Evidence Record</strong> — ${escapeXml(REGULATORY_NOTICE)}</p></ac:rich-text-body></ac:structured-macro>`,
    `<h2>1. CAPA Overview &amp; Regulatory Citations</h2>`,
    `<table><tbody>`,
    `<tr><th>Jira Issue Key</th><td><code>${escapeXml(input.capa.jiraIssueKey)}</code></td><th>Gate Status</th><td><ac:structured-macro ac:name="status"><ac:parameter ac:name="colour">${statusColor}</ac:parameter><ac:parameter ac:name="title">${statusTitle}</ac:parameter></ac:structured-macro></td></tr>`,
    `<tr><th>Assay / Analyzer</th><td>${escapeXml(assayCode)} (${escapeXml(input.assay?.analyzerId ?? 'N/A')})</td><th>Goal Pack / Sigma</th><td>${escapeXml(input.assay?.goalPack ?? 'N/A')} | &sigma;=${escapeXml(input.assay?.sigmaScore ?? 'N/A')} | QGI=${escapeXml(input.assay?.qgiScore ?? 'N/A')}</td></tr>`,
    `<tr><th>ISO 15189 Clause</th><td>${escapeXml(input.capa.isoClause)}</td><th>CLIA Citation</th><td>${escapeXml(input.capa.cliaCitation)}</td></tr>`,
    `<tr><th>Retention Horizon</th><td><code>${escapeXml(retention.retainUntilDate)}</code></td><th>Audit Chain</th><td><ac:structured-macro ac:name="status"><ac:parameter ac:name="colour">${chainColor}</ac:parameter><ac:parameter ac:name="title">${escapeXml(auditChain.status)}</ac:parameter></ac:structured-macro> (${auditChain.verifiedCount} entries)</td></tr>`,
    `</tbody></table>`,
    `<h2>2. Contributing Clues &amp; Investigation Summary</h2>`,
    `<ul>${(input.capa.suspectedFactors.length > 0 ? input.capa.suspectedFactors : ['No contributing factor clues logged.']).map((f) => `<li>${escapeXml(f)}</li>`).join('')}</ul>`,
    `<p><strong>Root Cause Analysis:</strong> ${escapeXml(input.capa.rootCause ?? 'Pending investigation')}</p>`,
    `<p><strong>Corrective Action:</strong> ${escapeXml(input.capa.correctiveAction ?? 'Pending corrective action')}</p>`,
    `<p><strong>Supervisory Sign-Off:</strong> ${escapeXml(input.capa.reviewerAccountId ? `${input.capa.reviewerAccountId} (${input.capa.reviewerSignedAt})` : 'Pending supervisory sign-off')}</p>`,
    `<h2>3. 4-Prerequisite Deterministic Release Gate</h2>`,
    `<table><thead><tr><th>Prerequisite</th><th>Status</th><th>Detail</th><th>Citation</th></tr></thead><tbody>`,
    ...gateResult.checklist.map(
      (item) =>
        `<tr><td>${escapeXml(item.label)}</td><td><strong>${item.passed ? 'PASS' : 'BLOCK'}</strong></td><td>${escapeXml(item.detail)}</td><td>${escapeXml(item.citation)}</td></tr>`,
    ),
    `</tbody></table>`,
    `<h2>4. Bracketed Patient-Impact Lookback (${input.capa.aggregateSpecimenCount} Specimens)</h2>`,
    `<p>Bracket window: <code>${escapeXml(input.capa.bracketStartTs ?? 'N/A')}</code> to <code>${escapeXml(input.capa.bracketEndTs ?? 'N/A')}</code>. Exceeds 95% RCV: <strong>${rcvBreaches.length}</strong> accession(s).</p>`,
    ...(input.lookbackSpecimens.length > 0
      ? [
          `<table><thead><tr><th>Accession Token</th><th>Original</th><th>Retest</th><th>% Shift</th><th>95% RCV</th><th>Disposition</th><th>Notified</th></tr></thead><tbody>`,
          ...input.lookbackSpecimens.map(
            (s) =>
              `<tr><td><code>${escapeXml(s.accessionToken)}</code></td><td>${escapeXml(s.originalValue)}</td><td>${escapeXml(s.retestValue ?? 'Pending')}</td><td>${escapeXml(fmtSigned(s.pctShift, 2, '%'))}</td><td>&plusmn;${escapeXml(s.rcvThresholdPct.toFixed(2))}%</td><td>${escapeXml(s.disposition)}</td><td>${escapeXml(s.clinicianNotifiedAt ?? '—')}</td></tr>`,
          ),
          `</tbody></table>`,
        ]
      : []),
    `<h2>5. Tamper-Evident SHA-256 Digest</h2>`,
    `<p>Chain Status: <strong>${escapeXml(auditChain.status)}</strong> | Verified Entries: ${auditChain.verifiedCount} | Head Hash (#${auditChain.latestSeqNo}): <code>${escapeXml(auditChain.latestHash)}</code></p>`,
  ].join('\n');

  const jsonPayload: Record<string, unknown> = {
    schemaVersion: 'labvigil.evidence.v1',
    generatedAt,
    title,
    regulatoryBoundaryNotice: REGULATORY_NOTICE,
    retention,
    capa: input.capa,
    assay: input.assay,
    triggeringRun: input.triggeringRun ?? null,
    recoveryRun: input.recoveryRun ?? null,
    latestEp26Study: latestLtlv,
    gateResult,
    lookbackSummary: {
      aggregateSpecimenCount: input.capa.aggregateSpecimenCount,
      evaluatedAccessionCount: input.lookbackSpecimens.length,
      rcvBreachCount: rcvBreaches.length,
      specimens: input.lookbackSpecimens,
    },
    auditChain,
  };

  return {
    schemaVersion: 'labvigil.evidence.v1',
    generatedAt,
    jiraIssueKey: input.capa.jiraIssueKey,
    assayCode,
    title,
    regulatoryBoundaryNotice: REGULATORY_NOTICE,
    retention,
    gateResult,
    auditChain,
    markdown,
    storageXhtml,
    jsonPayload,
  };
}
