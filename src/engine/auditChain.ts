import { createHash } from 'node:crypto';
import { assertNoPhi } from './phiGuard';

export const GENESIS_HASH = '0'.repeat(64);

export interface AuditLedgerEntryInput {
  seqNo: number;
  eventId: string;
  eventTs: string;
  actorAccountId: string;
  eventType: string;
  entityRef: string;
  payload: Record<string, unknown>;
}

export interface AuditLedgerEntry {
  seqNo: number;
  eventId: string;
  eventTs: string;
  actorAccountId: string;
  eventType: string;
  entityRef: string;
  payloadJson: string;
  prevHash: string;
  entryHash: string;
}

export interface AuditChainVerificationResult {
  intact: boolean;
  status: 'CHAIN_INTACT' | 'CHAIN_TAMPERED' | 'EMPTY';
  verifiedCount: number;
  latestSeqNo: number;
  latestHash: string;
  brokenAtSeqNo: number | null;
  reason: string;
}

/**
 * Deterministic canonical JSON serializer with lexicographically sorted object keys
 * so SHA-256 digests are invariant to JavaScript property insertion order.
 */
export function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalJsonStringify(item))).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const sortedKeys = Object.keys(obj)
    .filter((key) => obj[key] !== undefined)
    .sort();
  const pairs = sortedKeys.map(
    (key) => `${JSON.stringify(key)}:${canonicalJsonStringify(obj[key])}`,
  );
  return `{${pairs.join(',')}}`;
}

/**
 * Computes the SHA-256 hex digest over the canonical JSON representation of a ledger entry.
 */
export function computeAuditEntryHash(entry: Omit<AuditLedgerEntry, 'entryHash'>): string {
  const canonical = canonicalJsonStringify({
    actorAccountId: entry.actorAccountId,
    entityRef: entry.entityRef,
    eventId: entry.eventId,
    eventTs: entry.eventTs,
    eventType: entry.eventType,
    payloadJson: entry.payloadJson,
    prevHash: entry.prevHash,
    seqNo: entry.seqNo,
  });
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Creates a tamper-evident SHA-256 hash-chained `audit_ledger` entry after enforcing
 * Zero-PHI Safe Harbor validation on the payload and metadata.
 */
export function createAuditLedgerEntry(
  input: AuditLedgerEntryInput,
  prevHash: string = GENESIS_HASH,
): AuditLedgerEntry {
  if (!Number.isInteger(input.seqNo) || input.seqNo < 1) {
    throw new RangeError(`seqNo must be a positive integer >= 1, received ${input.seqNo}.`);
  }
  if (!/^[0-9a-f]{64}$/i.test(prevHash)) {
    throw new RangeError('prevHash must be a 64-character hexadecimal SHA-256 string.');
  }

  assertNoPhi(
    {
      eventType: input.eventType,
      entityRef: input.entityRef,
      payload: input.payload,
    },
    'auditLedgerEntry',
  );

  const payloadJson = canonicalJsonStringify(input.payload);
  const unsignedEntry: Omit<AuditLedgerEntry, 'entryHash'> = {
    seqNo: input.seqNo,
    eventId: input.eventId,
    eventTs: input.eventTs,
    actorAccountId: input.actorAccountId,
    eventType: input.eventType,
    entityRef: input.entityRef,
    payloadJson,
    prevHash: prevHash.toLowerCase(),
  };

  return {
    ...unsignedEntry,
    entryHash: computeAuditEntryHash(unsignedEntry),
  };
}

/**
 * Replays and verifies the full SHA-256 hash chain from genesis (`"0".repeat(64)`).
 * Detects any 1-byte payload mutation, hash forgery, missing sequence number, or reordering.
 */
export function verifyAuditChain(
  entries: readonly AuditLedgerEntry[],
): AuditChainVerificationResult {
  if (entries.length === 0) {
    return {
      intact: true,
      status: 'EMPTY',
      verifiedCount: 0,
      latestSeqNo: 0,
      latestHash: GENESIS_HASH,
      brokenAtSeqNo: null,
      reason: 'Audit ledger is empty (no entries recorded yet).',
    };
  }

  const ordered = entries.slice().sort((a, b) => a.seqNo - b.seqNo);
  let expectedPrevHash = GENESIS_HASH;
  let expectedSeqNo = 1;

  for (const entry of ordered) {
    if (entry.seqNo !== expectedSeqNo) {
      return {
        intact: false,
        status: 'CHAIN_TAMPERED',
        verifiedCount: expectedSeqNo - 1,
        latestSeqNo: ordered[ordered.length - 1]!.seqNo,
        latestHash: ordered[ordered.length - 1]!.entryHash,
        brokenAtSeqNo: entry.seqNo,
        reason: `Sequence gap or duplicate detected: expected seq_no ${expectedSeqNo}, found ${entry.seqNo}.`,
      };
    }

    if (entry.prevHash.toLowerCase() !== expectedPrevHash.toLowerCase()) {
      return {
        intact: false,
        status: 'CHAIN_TAMPERED',
        verifiedCount: expectedSeqNo - 1,
        latestSeqNo: ordered[ordered.length - 1]!.seqNo,
        latestHash: ordered[ordered.length - 1]!.entryHash,
        brokenAtSeqNo: entry.seqNo,
        reason: `Chain link mismatch at seq_no ${entry.seqNo}: prev_hash does not match preceding entry_hash.`,
      };
    }

    const recomputed = computeAuditEntryHash({
      seqNo: entry.seqNo,
      eventId: entry.eventId,
      eventTs: entry.eventTs,
      actorAccountId: entry.actorAccountId,
      eventType: entry.eventType,
      entityRef: entry.entityRef,
      payloadJson: entry.payloadJson,
      prevHash: entry.prevHash,
    });

    if (recomputed !== entry.entryHash.toLowerCase()) {
      return {
        intact: false,
        status: 'CHAIN_TAMPERED',
        verifiedCount: expectedSeqNo - 1,
        latestSeqNo: ordered[ordered.length - 1]!.seqNo,
        latestHash: ordered[ordered.length - 1]!.entryHash,
        brokenAtSeqNo: entry.seqNo,
        reason: `SHA-256 digest mismatch at seq_no ${entry.seqNo} (event ${entry.eventId}): payload or metadata was modified.`,
      };
    }

    expectedPrevHash = recomputed;
    expectedSeqNo += 1;
  }

  const last = ordered[ordered.length - 1]!;
  return {
    intact: true,
    status: 'CHAIN_INTACT',
    verifiedCount: ordered.length,
    latestSeqNo: last.seqNo,
    latestHash: last.entryHash,
    brokenAtSeqNo: null,
    reason: `CHAIN INTACT: All ${ordered.length} audit_ledger entries verified from genesis via SHA-256.`,
  };
}
