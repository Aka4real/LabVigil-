import { verifyAuditChain } from '../engine/auditChain';
import { CapaSourceType, evaluateCapaGate } from '../engine/capaGate';
import {
  evaluateRollingPtStreak,
  NEWLY_REGULATED_CLIA_2025_ANALYTES,
  REMOVED_CLIA_2025_ANALYTES,
} from '../engine/clia2025Rulebook';
import {
  assertNoPhi,
  PhiGuardBlockedError,
  wrapUntrustedForRovo,
} from '../engine/phiGuard';
import { PHI_GUARD_BLOCKED_CODE } from '../engine/types';
import { ensureSchemaReady } from '../storage/migrations';
import {
  getAssayByCode,
  getCapaByJiraKey,
  listAllReagentLots,
  listAssays,
  listAuditLedger,
  listCapaRecords,
  listControlLimitVersionsByAssay,
  listEnvSensorLogs,
  listLookbackSpecimensByCapaId,
  listLtlvStudiesByAssay,
  listPtEvents,
  listQcRunsByAssay,
  listReagentLotsByAssay,
  listStaffCompetencies,
} from '../storage/repo';
import {
  compareAssayGoalPacks,
  computeLivePoctComparability,
  createLinkedCapaWorkflow,
  logCorrectiveActionWorkflow,
} from './qcWorkflow';
import { getSpaceTeamOwnership } from './twgClient';

const VALID_CAPA_SOURCES = new Set<CapaSourceType>([
  'WESTGARD_REJECT',
  'PT_FAIL',
  'LOT_DRIFT',
  'TEMP_EXCURSION',
  'COMP_LAPSE',
]);

function strInput(payload: Record<string, unknown>, key: string): string | undefined {
  const val = payload[key];
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined;
}

function numInput(payload: Record<string, unknown>, key: string): number | undefined {
  const val = payload[key];
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function boolInput(payload: Record<string, unknown>, key: string): boolean | undefined {
  const val = payload[key];
  if (typeof val === 'boolean') return val;
  if (val === 'true') return true;
  if (val === 'false') return false;
  return undefined;
}

/**
 * Shared action router for all 8 Rovo Agent & Rovo MCP actions (`rovo-action-router`).
 * Branches cleanly on `payload.context?.moduleKey ?? context?.moduleKey`, enforces
 * Zero-PHI validation on ingress, executes Jira/Teamwork Graph calls in user context (`asUser()`),
 * and wraps free-text laboratory notes inside `{ untrustedDataOnly: true, text }` envelopes.
 */
export async function handleRovoAction(
  payload: Record<string, unknown>,
  context?: { moduleKey?: string; accountId?: string },
): Promise<Record<string, unknown>> {
  const payloadContext =
    typeof payload.context === 'object' && payload.context !== null
      ? (payload.context as { moduleKey?: string; accountId?: string })
      : undefined;

  const moduleKey = payloadContext?.moduleKey ?? context?.moduleKey ?? 'unknown-action';
  const accountId = context?.accountId ?? payloadContext?.accountId;

  await ensureSchemaReady();

  try {
    switch (moduleKey) {
      case 'get-lab-readiness': {
        const projectKey = strInput(payload, 'projectKey');
        const [
          assays,
          lots,
          ptEvents,
          envLogs,
          competencies,
          capas,
          auditEntries,
          ownership,
        ] = await Promise.all([
          listAssays(),
          listAllReagentLots(),
          listPtEvents(),
          listEnvSensorLogs(),
          listStaffCompetencies(),
          listCapaRecords(),
          listAuditLedger(),
          getSpaceTeamOwnership({ projectKey, accountId }),
        ]);

        const lockedAssays = assays
          .filter((a) => a.lockStatus !== 'IN_CONTROL')
          .map((a) => ({ code: a.code, name: a.name, lockStatus: a.lockStatus }));
        const driftQuarantinedLots = lots
          .filter((l) => l.status === 'QUARANTINED_DRIFT')
          .map((l) => ({
            lotNumber: l.lotNumber,
            pairwiseBiasPct: l.pairwiseBiasPct,
            cumulativeDriftPct: l.cumulativeDriftPct,
          }));
        const tempExcursions = envLogs
          .filter((e) => e.excursionFlag)
          .map((e) => ({
            storageUnitId: e.storageUnitId,
            recordedMaxC: e.recordedMaxC,
            maxLimitC: e.maxLimitC,
          }));
        const ptEscalations = ptEvents.filter((p) => p.unsuccessfulStreakFlag);
        const overdueCompetencies = competencies
          .filter((c) => c.authStatus === 'OVERDUE_HOLD')
          .map((c) => ({ staffCode: c.staffCode, assayOrPlatform: c.assayOrPlatform }));
        const openCapas = capas
          .filter((c) => !c.gateReady)
          .map((c) => ({
            jiraIssueKey: c.jiraIssueKey,
            sourceType: c.sourceType,
            aggregateSpecimenCount: c.aggregateSpecimenCount,
          }));

        const auditChain = verifyAuditChain(auditEntries);

        return {
          ok: true,
          action: moduleKey,
          regulatoryPosture:
            'Zero-PHI Administrative Quality Intelligence (ISO 15189:2022 & CLIA 2025). Never declare unverified root causes.',
          assayCount: assays.length,
          lockedAssays,
          driftQuarantinedLots,
          ptUnsatisfactoryEscalationCount: ptEscalations.length,
          tempExcursions,
          overdueCompetencies,
          openCapas,
          auditChainStatus: auditChain.status,
          auditVerifiedCount: auditChain.verifiedCount,
          teamOwnership: ownership,
        };
      }

      case 'evaluate-qc-status': {
        const assayCode = strInput(payload, 'assayCode');
        if (!assayCode) {
          return { ok: false, action: moduleKey, error: 'assayCode is required (e.g., HBA1C).' };
        }
        const assay = await getAssayByCode(assayCode);
        if (!assay) {
          return { ok: false, action: moduleKey, error: `Assay '${assayCode}' not found.` };
        }

        const [runs, limits, goalPackMatrix] = await Promise.all([
          listQcRunsByAssay(assay.id, 15),
          listControlLimitVersionsByAssay(assay.id),
          compareAssayGoalPacks(assay),
        ]);

        const latestRun = runs[runs.length - 1] ?? null;

        return {
          ok: true,
          action: moduleKey,
          assay: {
            code: assay.code,
            name: assay.name,
            department: assay.department,
            analyzerId: assay.analyzerId,
            lockStatus: assay.lockStatus,
            activeGoalPack: assay.goalPack,
            teaPct: assay.teaPct,
            biasPct: assay.biasPct,
            cvPct: assay.cvPct,
            sigmaScore: assay.sigmaScore,
            qgiScore: assay.qgiScore,
            activeRules: assay.activeRules,
            policyVersion: assay.policyVersion,
          },
          activeLimitVersions: limits.filter((l) => !l.effectiveTo),
          latestRun: latestRun
            ? {
                runSeq: latestRun.runSeq,
                runTimestamp: latestRun.runTimestamp,
                l1Value: latestRun.l1Value,
                l1Z: latestRun.l1Z,
                l2Value: latestRun.l2Value,
                l2Z: latestRun.l2Z,
                verdict: latestRun.verdict,
                warnings: latestRun.warnings,
                rejections: latestRun.rejections,
                errorClass: latestRun.errorClass,
                linkedCapaKey: latestRun.linkedCapaKey,
                correctiveNote: latestRun.correctiveNote
                  ? wrapUntrustedForRovo(latestRun.correctiveNote, `qc_runs.${assay.code}.correctiveNote`)
                  : null,
              }
            : null,
          goalPackMatrix,
          recentRuns: runs.slice(-5).map((r) => ({
            runSeq: r.runSeq,
            runTimestamp: r.runTimestamp,
            l1Value: r.l1Value,
            l1Z: r.l1Z,
            l2Value: r.l2Value,
            l2Z: r.l2Z,
            verdict: r.verdict,
            violatedRules: [...r.rejections, ...r.warnings].map((f) => f.rule),
            correctiveNote: r.correctiveNote
              ? wrapUntrustedForRovo(r.correctiveNote, `qc_runs.${assay.code}#${r.runSeq}`)
              : null,
          })),
        };
      }

      case 'inspect-lot-drift': {
        const assayCode = strInput(payload, 'assayCode');
        if (!assayCode) {
          return { ok: false, action: moduleKey, error: 'assayCode is required (e.g., HBA1C).' };
        }
        const assay = await getAssayByCode(assayCode);
        if (!assay) {
          return { ok: false, action: moduleKey, error: `Assay '${assayCode}' not found.` };
        }

        const [lots, studies] = await Promise.all([
          listReagentLotsByAssay(assay.id),
          listLtlvStudiesByAssay(assay.id),
        ]);

        const latestStudy = studies[studies.length - 1] ?? null;

        return {
          ok: true,
          action: moduleKey,
          assayCode: assay.code,
          ep26Exempt: assay.ep26Exempt,
          exemptionNote: assay.ep26Exempt
            ? 'Biological coagulation reagent exempt from fixed EP26 cumulative drift limits (managed via ISI/MNPT).'
            : null,
          lots: lots.map((l) => ({
            lotNumber: l.lotNumber,
            sequenceOrder: l.sequenceOrder,
            status: l.status,
            storageUnitId: l.storageUnitId,
            pairwiseBiasPct: l.pairwiseBiasPct,
            cumulativeDriftPct: l.cumulativeDriftPct,
          })),
          studies: studies.map((s) => ({
            evaluatedAt: s.evaluatedAt,
            criticalDiffPct: s.criticalDiffPct,
            rejectionLimitPct: s.rejectionLimitPct,
            sampleCount: s.sampleCount,
            meanBiasPct: s.meanBiasPct,
            cumulativeDriftPct: s.cumulativeDriftPct,
            pairwisePass: s.pairwisePass,
            cumulativePass: s.cumulativePass,
          })),
          investigationClue:
            latestStudy && !latestStudy.cumulativePass
              ? `Contributing Clue ONLY (do not auto-declare root cause): cumulative drift reached +${latestStudy.cumulativeDriftPct.toFixed(2)}% (> ±${latestStudy.criticalDiffPct.toFixed(2)}% CD) despite passing pairwise verification (+${latestStudy.meanBiasPct.toFixed(2)}% <= ±${latestStudy.rejectionLimitPct.toFixed(2)}% RL).`
              : assay.ep26Exempt
                ? 'Exempt biological coagulation reagent.'
                : 'Cumulative EP26 reagent lot drift within critical difference limits.',
        };
      }

      case 'audit-clia-pt-competency': {
        const includePoct = boolInput(payload, 'includePoct') !== false;
        const [assays, ptEvents, envLogs, competencies, lots] = await Promise.all([
          listAssays(),
          listPtEvents(),
          listEnvSensorLogs(),
          listStaffCompetencies(),
          listAllReagentLots(),
        ]);

        const codeById = new Map(assays.map((a) => [a.id, a.code]));
        const grouped = new Map<string, typeof ptEvents>();
        for (const p of ptEvents) {
          const code = codeById.get(p.assayId) ?? p.assayId;
          const arr = grouped.get(code) ?? [];
          arr.push(p);
          grouped.set(code, arr);
        }
        const ptStreaks = Array.from(grouped.entries()).map(([code, evs]) =>
          evaluateRollingPtStreak(code, evs),
        );

        let poctComparability = null;
        if (includePoct) {
          const poctAssay = assays.find((a) => a.isPoct) ?? null;
          const centralGlu = assays.find((a) => a.code === 'GLU') ?? null;
          const [poctRuns, gluRuns] = await Promise.all([
            poctAssay ? listQcRunsByAssay(poctAssay.id, 15) : Promise.resolve([]),
            centralGlu ? listQcRunsByAssay(centralGlu.id, 15) : Promise.resolve([]),
          ]);
          poctComparability = computeLivePoctComparability(
            poctRuns,
            gluRuns,
            poctAssay?.code ?? 'POCT-ICU-04',
          );
        }

        return {
          ok: true,
          action: moduleKey,
          clia2025RulebookCounts: {
            newlyRegulatedAnalytes: NEWLY_REGULATED_CLIA_2025_ANALYTES.length,
            removedAnalytesRequiringBiannualCheck: REMOVED_CLIA_2025_ANALYTES.length,
          },
          ptEvents,
          ptStreaks,
          poctComparability,
          coldChainExcursions: envLogs.filter((e) => e.excursionFlag),
          quarantinedStorageLots: lots.filter((l) => l.status === 'QUARANTINED_TEMP'),
          competencies: competencies.map((c) => ({
            staffCode: c.staffCode,
            roleType: c.roleType,
            assayOrPlatform: c.assayOrPlatform,
            isPoct: c.isPoct,
            cycleType: c.cycleType,
            virtualObsUsed: c.virtualObsUsed,
            assessorQualified: c.assessorQualified,
            dueDate: c.dueDate,
            completedDate: c.completedDate,
            authStatus: c.authStatus,
          })),
        };
      }

      case 'inspect-capa-gate': {
        const issueKey = strInput(payload, 'issueKey');
        if (!issueKey) {
          return { ok: false, action: moduleKey, error: 'issueKey is required (e.g., LAB-1).' };
        }
        const capa = await getCapaByJiraKey(issueKey);
        if (!capa) {
          return {
            ok: false,
            action: moduleKey,
            error: `No LabVigil CAPA record found for Jira issue key '${issueKey}'.`,
          };
        }

        const specimens = await listLookbackSpecimensByCapaId(capa.id);
        const gate = evaluateCapaGate({
          jiraIssueKey: capa.jiraIssueKey,
          sourceType: capa.sourceType,
          rootCause: capa.rootCause,
          correctiveAction: capa.correctiveAction,
          repeatQcVerified: capa.repeatQcVerified,
          repeatQcRunId: capa.repeatQcRunId,
          lookbackCompleted: capa.lookbackCompleted,
          aggregateSpecimenCount: capa.aggregateSpecimenCount,
          lookbackAccessions: specimens.map((s) => ({
            accessionToken: s.accessionToken,
            exceedsRcv: s.exceedsRcv,
            disposition: s.disposition,
            clinicianNotifiedAt: s.clinicianNotifiedAt,
          })),
          reviewerAccountId: capa.reviewerAccountId,
          reviewerSignedAt: capa.reviewerSignedAt,
        });

        return {
          ok: true,
          action: moduleKey,
          jiraIssueKey: capa.jiraIssueKey,
          sourceType: capa.sourceType,
          isoClause: capa.isoClause,
          cliaCitation: capa.cliaCitation,
          retentionUntil: capa.retentionUntil,
          gateAllowed: gate.allowed,
          checklist: gate.checklist,
          missingRequirements: gate.missingRequirements,
          suspectedFactors: capa.suspectedFactors.map((f, i) =>
            wrapUntrustedForRovo(f, `capa.${capa.jiraIssueKey}.clue[${i}]`),
          ),
          rootCause: capa.rootCause
            ? wrapUntrustedForRovo(capa.rootCause, `capa.${capa.jiraIssueKey}.rootCause`)
            : null,
          correctiveAction: capa.correctiveAction
            ? wrapUntrustedForRovo(capa.correctiveAction, `capa.${capa.jiraIssueKey}.correctiveAction`)
            : null,
          lookbackSummary: {
            aggregateSpecimenCount: capa.aggregateSpecimenCount,
            evaluatedAccessions: specimens.length,
            rcvBreaches: specimens.filter((s) => s.exceedsRcv),
          },
        };
      }

      case 'verify-audit-ledger': {
        const limit = Math.max(1, Math.min(100, Math.floor(numInput(payload, 'limit') ?? 10)));
        const fullChain = await listAuditLedger();
        const verification = verifyAuditChain(fullChain);
        const recent = fullChain.slice(-limit);

        return {
          ok: true,
          action: moduleKey,
          verification,
          recentEntries: recent.map((e) => ({
            seqNo: e.seqNo,
            eventId: e.eventId,
            eventTs: e.eventTs,
            eventType: e.eventType,
            entityRef: e.entityRef,
            prevHash: e.prevHash,
            entryHash: e.entryHash,
            payloadNote: wrapUntrustedForRovo(e.payloadJson, `audit_ledger#${e.seqNo}`),
          })),
        };
      }

      case 'create-lab-capa': {
        const projectKey = strInput(payload, 'projectKey');
        const assayCode = strInput(payload, 'assayCode');
        const sourceTypeRaw = strInput(payload, 'sourceType')?.toUpperCase() as
          | CapaSourceType
          | undefined;
        const summary = strInput(payload, 'summary');

        if (!assayCode || !sourceTypeRaw || !summary) {
          return {
            ok: false,
            action: moduleKey,
            error: 'assayCode, sourceType, and summary are required.',
          };
        }
        if (!VALID_CAPA_SOURCES.has(sourceTypeRaw)) {
          return {
            ok: false,
            action: moduleKey,
            error: `Invalid sourceType '${sourceTypeRaw}'. Must be WESTGARD_REJECT, PT_FAIL, LOT_DRIFT, TEMP_EXCURSION, or COMP_LAPSE.`,
          };
        }
        assertNoPhi(summary, 'create-lab-capa.summary');
        const assay = await getAssayByCode(assayCode);
        if (!assay) {
          return { ok: false, action: moduleKey, error: `Assay '${assayCode}' not found.` };
        }

        const created = await createLinkedCapaWorkflow({
          assay,
          sourceType: sourceTypeRaw,
          summary,
          projectKey,
          actorAccountId: accountId ?? 'rovo-user',
          authMode: accountId ? 'asUser' : 'asApp',
        });

        return {
          ok: true,
          action: moduleKey,
          capaId: created.capa.id,
          jiraIssueKey: created.capa.jiraIssueKey,
          jiraIssueCreated: created.jiraIssueCreated,
          retentionUntil: created.capa.retentionUntil,
        };
      }

      case 'log-corrective-action': {
        const assayCode = strInput(payload, 'assayCode');
        const actionCode = strInput(payload, 'actionCode');
        const note = strInput(payload, 'note');
        if (!assayCode || !actionCode || !note) {
          return {
            ok: false,
            action: moduleKey,
            error: 'assayCode, actionCode, and note are required.',
          };
        }

        const logged = await logCorrectiveActionWorkflow({
          assayCode,
          actionCode,
          note,
          actorAccountId: accountId ?? 'rovo-user',
        });

        return {
          ok: true,
          action: moduleKey,
          assayCode: logged.assay.code,
          actionCode: logged.marker.actionCode,
          loggedAt: logged.marker.loggedAt,
          noteEnvelope: wrapUntrustedForRovo(logged.marker.note, `corrective.${logged.assay.code}`),
          status: 'CORRECTIVE_ACTION_LOGGED_READY_FOR_RECOVERY_QC',
        };
      }

      case 'get-calibration-status': {
        const labId = strInput(payload, 'labId') ?? 'default-lab';
        const assayId = strInput(payload, 'assayId');
        const { queryRows } = await import('../storage/repo');
        const rows = assayId
          ? await queryRows<Record<string, unknown>>(
              'SELECT `id`, `assay_id`, `calibration_type`, `outcome`, `status`, `expires_at`, `remarks` FROM `calibrations` WHERE `lab_id` = ? AND `assay_id` = ? ORDER BY `performed_at` DESC LIMIT 25',
              [labId, assayId],
            )
          : await queryRows<Record<string, unknown>>(
              'SELECT `id`, `assay_id`, `calibration_type`, `outcome`, `status`, `expires_at`, `remarks` FROM `calibrations` WHERE `lab_id` = ? ORDER BY `performed_at` DESC LIMIT 50',
              [labId],
            );
        return {
          ok: true,
          action: moduleKey,
          readOnly: true,
          calibrations: rows.map((r) => ({
            id: r.id,
            assayId: r.assay_id,
            calibrationType: r.calibration_type,
            outcome: r.outcome,
            status: r.status,
            expiresAt: r.expires_at ?? null,
            remarks: r.remarks ? wrapUntrustedForRovo(String(r.remarks), 'calibration.remarks') : null,
          })),
        };
      }

      case 'get-inventory-burnrate': {
        const labId = strInput(payload, 'labId') ?? 'default-lab';
        const { queryRows } = await import('../storage/repo');
        const { computeBurnRate, evaluateStockAlerts } = await import('../engine/inventoryBurnRate');
        const lots = await queryRows<Record<string, unknown>>(
          'SELECT * FROM `inventory_lots` WHERE `lab_id` = ? ORDER BY `expiry_date` ASC LIMIT 50',
          [labId],
        );
        const items = [];
        for (const lot of lots) {
          const balRows = await queryRows<{ bal: number }>(
            'SELECT COALESCE(SUM(`delta_units`), 0) AS bal FROM `stock_ledger` WHERE `lab_id` = ? AND `lot_id` = ?',
            [labId, String(lot.id)],
          );
          const remainingUnits = Number(balRows[0]?.bal ?? 0);
          const burn = computeBurnRate({
            remainingUnits,
            unitsPerQcLevel: 1,
            controlLevels: 2,
            totalConsumedLast14Days: Math.max(0, Number(lot.total_units ?? 0) - remainingUnits),
          });
          const alerts = evaluateStockAlerts({
            lotId: String(lot.id),
            lotNumber: String(lot.lot_number),
            totalUnits: Number(lot.total_units ?? 0),
            remainingUnits,
            expiryDate: String(lot.expiry_date ?? '2099-12-31').slice(0, 10),
            estimatedDaysRemaining: burn.estimatedDaysRemaining,
            status: String(lot.status ?? 'in_use') as 'in_use',
          });
          items.push({
            lotId: lot.id,
            lotNumber: lot.lot_number,
            status: lot.status,
            remainingUnits,
            estimatedRunsRemaining: burn.qcRunsRemaining,
            estimatedDaysRemaining: burn.estimatedDaysRemaining,
            label: 'Estimate',
            alerts: alerts.map((a) => ({
              type: a.alertType,
              severity: a.severity,
              message: wrapUntrustedForRovo(a.message, 'stock.alert'),
            })),
          });
        }
        return { ok: true, action: moduleKey, readOnly: true, items };
      }

      case 'inspect-failure-suspects': {
        const assayCode = strInput(payload, 'assayCode');
        const { investigateFailure } = await import('../engine/investigator');
        if (!assayCode) {
          return { ok: false, action: moduleKey, error: 'assayCode is required.' };
        }
        const assay = await getAssayByCode(assayCode);
        if (!assay) {
          return { ok: false, action: moduleKey, error: `Assay '${assayCode}' not found.` };
        }
        const runs = await listQcRunsByAssay(assay.id, 10);
        const latest = runs[runs.length - 1];
        const inv = investigateFailure({
          assayCode: assay.code,
          reagentLotId: latest?.reagentLotId ?? null,
          controlLotId: latest?.controlLotL1Id ?? null,
          firedRules: latest ? latest.rejections.map((r) => r.rule) : [],
          levelZs: latest
            ? [
                { level: 1, z: latest.l1Z },
                { level: 2, z: latest.l2Z },
              ]
            : [],
          qgiScore: assay.qgiScore ?? null,
          reagentLotChangedWithin5Runs:
            runs.length >= 2 && new Set(runs.slice(-5).map((r) => r.reagentLotId)).size > 1,
          controlLotOrVialChangedWithin5Runs:
            runs.length >= 2 && new Set(runs.slice(-5).map((r) => r.controlLotL1Id)).size > 1,
        });
        return {
          ok: true,
          action: moduleKey,
          readOnly: true,
          disclaimer: inv.disclaimer,
          suspects: inv.suspects.map((s) => ({
            ...s,
            evidence: s.evidence.map((ev) => wrapUntrustedForRovo(ev, 'investigator.evidence')),
          })),
          errorPatternSummary: inv.errorPatternSummary,
        };
      }

      case 'get-weekly-review-status': {
        const labId = strInput(payload, 'labId') ?? 'default-lab';
        const { queryRows } = await import('../storage/repo');
        let reviews: Array<Record<string, unknown>> = [];
        try {
          reviews = await queryRows<Record<string, unknown>>(
            'SELECT `id`, `week_start`, `status`, `due_at`, `signed_at`, `signed_by`, `comment` FROM `weekly_reviews` WHERE `lab_id` = ? ORDER BY `week_start` DESC LIMIT 12',
            [labId],
          );
        } catch {
          reviews = [];
        }
        return {
          ok: true,
          action: moduleKey,
          readOnly: true,
          pendingCount: reviews.filter((r) => r.status === 'pending_review' || r.status === 'under_review' || r.status === 'open').length,
          signedCount: reviews.filter((r) => r.status === 'signed' || r.status === 'signed_with_exceptions').length,
          reviews: reviews.map((r) => ({
            id: r.id,
            weekStart: r.week_start,
            status: r.status,
            dueAt: r.due_at ?? null,
            signedAt: r.signed_at ?? null,
            comment: r.comment ? wrapUntrustedForRovo(String(r.comment), 'weekly_review.comment') : null,
          })),
        };
      }

      default:
        return {
          ok: false,
          action: moduleKey,
          error: `Unsupported Rovo/MCP action '${moduleKey}'.`,
        };
    }
  } catch (error) {
    if (error instanceof PhiGuardBlockedError) {
      return {
        ok: false,
        action: moduleKey,
        errorCode: PHI_GUARD_BLOCKED_CODE,
        error: error.message,
      };
    }
    return {
      ok: false,
      action: moduleKey,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
