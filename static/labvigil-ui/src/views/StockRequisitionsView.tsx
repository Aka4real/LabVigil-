import { useCallback, useEffect, useState } from 'react';
import { GlossaryTooltip } from '../components/GlossaryTooltip';
import { EN_COPY } from '../i18n/en';
import { qmsApi } from '../qmsApi';

interface StockRequisitionsViewProps {
  labId: string;
  requisitionsSlot?: React.ReactNode;
}

export function StockRequisitionsView({ labId, requisitionsSlot }: StockRequisitionsViewProps) {
  const [subTab, setSubTab] = useState<'lots' | 'requisitions'>('lots');
  const [products, setProducts] = useState<Record<string, unknown>[]>([]);
  const [lots, setLots] = useState<Array<{
    id: string; productId: string; lotType: string; lotNumber: string; totalUnits: number; remainingUnits: number;
    expiryDate: string; openExpiry: string | null; status: string; qcRunsRemaining: number; dailyBurnRate: number;
    estimatedDaysRemaining: number | null; isEstimate: true; alerts: Array<{ alertType: string; severity: string; message: string }>;
  }>>([]);
  const [receiveForm, setReceiveForm] = useState({
    productId: '',
    lotType: 'reagent',
    lotNumber: '',
    packsReceived: 1,
    unitsPerPack: 500,
    expiryDate: '2027-12-31',
    openStabilityDays: 28,
    supplier: '',
  });
  const [tallyLotId, setTallyLotId] = useState<string | null>(null);
  const [tallyCount, setTallyCount] = useState('25');
  const [requisitions, setRequisitions] = useState<Array<Record<string, unknown>>>([]);
  const [reqProductId, setReqProductId] = useState('');
  const [reqPacks, setReqPacks] = useState('2');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [res, reqRes] = await Promise.all([
        qmsApi.listInventoryOverview(labId),
        qmsApi.listRequisitions(labId).catch(() => ({ ok: true as const, requisitions: [] })),
      ]);
      setProducts(res.products);
      setLots(res.lots);
      setRequisitions(reqRes.requisitions);
      if (!receiveForm.productId && res.products[0]?.id) {
        setReceiveForm((prev) => ({ ...prev, productId: String(res.products[0]!.id) }));
      }
      if (!reqProductId && res.products[0]?.id) {
        setReqProductId(String(res.products[0]!.id));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [labId, receiveForm.productId, reqProductId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const res = await qmsApi.receiveInventoryLot({
        labId,
        ...receiveForm,
        packsReceived: Number(receiveForm.packsReceived),
        unitsPerPack: Number(receiveForm.unitsPerPack),
        openStabilityDays: Number(receiveForm.openStabilityDays),
      });
      setNotice(`Received lot ${receiveForm.lotNumber} (${res.lot.totalUnits} units) into quarantine.`);
      setReceiveForm((p) => ({ ...p, lotNumber: '' }));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRelease = async (lotId: string) => {
    setError(null);
    try {
      await qmsApi.releaseInventoryLot(labId, lotId);
      setNotice('Lot released for laboratory use.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleQuarantine = async (lotId: string) => {
    setError(null);
    try {
      await qmsApi.quarantineInventoryLot(labId, lotId, 'Manual quality quarantine pending investigation');
      setNotice('Lot moved to quarantine.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleLogTally = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tallyLotId) return;
    setError(null);
    try {
      const res = await qmsApi.logPatientTestTally(labId, tallyLotId, Number(tallyCount));
      setNotice(`Patient-test tally logged (zero patient data). Derived remaining: ${res.remainingUnits} units.`);
      setTallyLotId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <section className="lv-stack" aria-label="Stock, Lots and Requisitions">
      <div className="lv-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 className="lv-section-title">
            Stock & Batch Traceability <GlossaryTooltip term="Lot" />
          </h2>
          <p className="lv-muted">
            Separate shelf expiry from opened onboard stability <GlossaryTooltip term="Onboard Stability" />. Live balances are derived strictly from the append-only stock ledger.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className={`lv-btn lv-btn-sm lv-touch-target ${subTab === 'lots' ? 'lv-btn-primary' : ''}`} onClick={() => setSubTab('lots')}>
            Lots & Ledger
          </button>
          <button type="button" className={`lv-btn lv-btn-sm lv-touch-target ${subTab === 'requisitions' ? 'lv-btn-primary' : ''}`} onClick={() => setSubTab('requisitions')}>
            Requisitions
          </button>
        </div>
      </div>

      {error && <div className="lv-banner lv-banner-danger" role="alert">{error}</div>}
      {notice && <div className="lv-banner lv-banner-ok" role="status">{notice}</div>}

      {subTab === 'requisitions' ? (
        requisitionsSlot ?? (
          <div className="lv-stack">
            <div className="lv-card">
              <h3 className="lv-card-title" style={{ marginBottom: 8 }}>Create Requisition</h3>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setError(null);
                  try {
                    await qmsApi.createRequisition({
                      labId,
                      lines: [{ productId: reqProductId || String(products[0]?.id ?? 'prod-1'), packsRequested: Number(reqPacks) || 2 }],
                    });
                    setNotice('Requisition draft created.');
                    await load();
                  } catch (err) {
                    setError(err instanceof Error ? err.message : String(err));
                  }
                }}
                style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end' }}
              >
                <label className="lv-field">
                  <span>Product</span>
                  <select className="lv-select" value={reqProductId} onChange={(e) => setReqProductId(e.target.value)}>
                    {products.map((p) => (
                      <option key={String(p.id)} value={String(p.id)}>{String(p.name)}</option>
                    ))}
                  </select>
                </label>
                <label className="lv-field">
                  <span>Packs Requested</span>
                  <input className="lv-input lv-tabular" type="number" min={1} value={reqPacks} onChange={(e) => setReqPacks(e.target.value)} style={{ width: 100 }} />
                </label>
                <button type="submit" className="lv-btn lv-btn-primary lv-touch-target">Create Draft</button>
              </form>
            </div>

            <div className="lv-card">
              <h3 className="lv-card-title" style={{ marginBottom: 8 }}>Requisition Pipeline ({requisitions.length})</h3>
              {requisitions.length === 0 ? (
                <p className="lv-muted">No open requisitions yet. Trigger a reorder from any low-stock lot or create one above.</p>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table className="lv-table">
                    <thead>
                      <tr><th>Number</th><th>Status</th><th>Est. Cost</th><th>Supplier</th><th>Actions</th></tr>
                    </thead>
                    <tbody>
                      {requisitions.map((r) => {
                        const rid = String(r.id);
                        const status = String(r.status);
                        const lines = (r.lines as Array<{ id: string; packsRequested: number; unitsPerPack: number }>) ?? [];
                        return (
                          <tr key={rid}>
                            <td className="lv-mono"><strong>{String(r.number)}</strong></td>
                            <td><span className="lv-badge">{status}</span></td>
                            <td className="lv-mono">{String(r.currency ?? 'USD')} {Number(r.totalEstimatedCost ?? 0).toFixed(2)}</td>
                            <td>{String(r.supplier ?? '—')}</td>
                            <td>
                              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                {status === 'draft' && (
                                  <button type="button" className="lv-btn lv-btn-sm" onClick={async () => {
                                    try { await qmsApi.transitionRequisitionStatus(labId, rid, 'submitted'); await load(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
                                  }}>Submit</button>
                                )}
                                {(status === 'draft' || status === 'submitted' || status === 'validated') && (
                                  <button type="button" className="lv-btn lv-btn-sm lv-btn-primary" onClick={async () => {
                                    try { await qmsApi.transitionRequisitionStatus(labId, rid, 'approved'); setNotice('Requisition approved.'); await load(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
                                  }}>Approve</button>
                                )}
                                {status === 'approved' && lines[0] && (
                                  <button type="button" className="lv-btn lv-btn-sm lv-btn-primary" onClick={async () => {
                                    try {
                                      const res = await qmsApi.receiveFromRequisition({
                                        labId,
                                        requisitionId: rid,
                                        lineId: lines[0]!.id,
                                        lotType: 'reagent',
                                        lotNumber: `LOT-${String(r.number)}`,
                                        packsReceived: lines[0]!.packsRequested,
                                        unitsPerPack: lines[0]!.unitsPerPack || 100,
                                        expiryDate: '2027-12-31',
                                      });
                                      setNotice(`Received into quarantine (${res.lotId.slice(0, 8)})${res.closedTicketId ? ' & closed stock request ticket.' : '.'}`);
                                      await load();
                                    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
                                  }}>Receive Into Inventory</button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )
      ) : (
        <>
          <div className="lv-card">
            <h3 className="lv-card-title">Receive New Lot (Starts in Quarantine)</h3>
            <form onSubmit={(e) => void handleReceive(e)} className="lv-grid-3col" style={{ gap: 10, marginTop: 8 }}>
              <label className="lv-field">
                <span>Product ID</span>
                <select className="lv-select" required value={receiveForm.productId} onChange={(e) => setReceiveForm({ ...receiveForm, productId: e.target.value })}>
                  <option value="">Select product…</option>
                  {products.map((p) => (
                    <option key={String(p.id)} value={String(p.id)}>{String(p.name)}</option>
                  ))}
                </select>
              </label>
              <label className="lv-field">
                <span>Category</span>
                <select className="lv-select" value={receiveForm.lotType} onChange={(e) => setReceiveForm({ ...receiveForm, lotType: e.target.value })}>
                  <option value="reagent">Reagent</option>
                  <option value="control">QC Control</option>
                  <option value="calibrator">Calibrator</option>
                  <option value="consumable">Consumable</option>
                  <option value="other">Other</option>
                </select>
              </label>
              <label className="lv-field">
                <span>Manufacturer Lot #</span>
                <input className="lv-input lv-mono" required value={receiveForm.lotNumber} onChange={(e) => setReceiveForm({ ...receiveForm, lotNumber: e.target.value })} placeholder="LOT-R-001" />
                <span className="lv-safety-hint">{EN_COPY.freeTextSafetyHint}</span>
              </label>
              <label className="lv-field">
                <span>Packs Received</span>
                <input className="lv-input lv-tabular" type="number" min={1} value={receiveForm.packsReceived} onChange={(e) => setReceiveForm({ ...receiveForm, packsReceived: Number(e.target.value) })} />
              </label>
              <label className="lv-field">
                <span>Units / Pack</span>
                <input className="lv-input lv-tabular" type="number" min={1} value={receiveForm.unitsPerPack} onChange={(e) => setReceiveForm({ ...receiveForm, unitsPerPack: Number(e.target.value) })} />
              </label>
              <label className="lv-field">
                <span>Shelf Expiry</span>
                <input className="lv-input lv-mono" type="date" required value={receiveForm.expiryDate} onChange={(e) => setReceiveForm({ ...receiveForm, expiryDate: e.target.value })} />
              </label>
              <div>
                <button type="submit" className="lv-btn lv-btn-primary lv-touch-target">Receive Lot</button>
              </div>
            </form>
          </div>

          <div className="lv-card">
            <h3 className="lv-card-title">Active & Quarantined Lots ({lots.length})</h3>
            {lots.length === 0 ? (
              <p className="lv-muted">No batches recorded yet. Receive a reagent, control, or calibrator lot above.</p>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table className="lv-table">
                  <thead>
                    <tr>
                      <th>Lot #</th>
                      <th>Type</th>
                      <th>Remaining</th>
                      <th>QC Runs Left</th>
                      <th>Days Left</th>
                      <th>Shelf / Open Expiry</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lots.map((l) => {
                      const pct = l.totalUnits > 0 ? Math.min(100, Math.round((l.remainingUnits / l.totalUnits) * 100)) : 0;
                      return (
                        <tr key={l.id}>
                          <td className="lv-mono"><strong>{l.lotNumber}</strong></td>
                          <td>{l.lotType}</td>
                          <td className="lv-tabular">
                            <div>{l.remainingUnits} / {l.totalUnits} ({pct}%)</div>
                            <div style={{ height: 6, width: 110, background: 'var(--lv-surface-well)', borderRadius: 999, overflow: 'hidden', marginTop: 4 }}>
                              <div style={{ height: '100%', width: `${pct}%`, background: pct <= 10 ? 'var(--lv-danger-dot)' : pct <= 25 ? 'var(--lv-warn-dot)' : 'var(--lv-ok-dot)' }} />
                            </div>
                          </td>
                          <td className="lv-tabular">
                            {l.qcRunsRemaining}
                            <span className="lv-estimate-tag">{EN_COPY.status.estimateLabel}</span>
                          </td>
                          <td className="lv-tabular">
                            {l.estimatedDaysRemaining !== null ? (
                              <>
                                {l.estimatedDaysRemaining}d
                                <span className="lv-estimate-tag">{EN_COPY.status.estimateLabel}</span>
                              </>
                            ) : '—'}
                          </td>
                          <td className="lv-mono" style={{ fontSize: 12 }}>
                            <div>Shelf: {l.expiryDate}</div>
                            <div>Open: {l.openExpiry ?? 'Unopened'}</div>
                          </td>
                          <td><span className="lv-badge">{l.status}</span></td>
                          <td>
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              {l.status === 'quarantine' && (
                                <button type="button" className="lv-btn lv-btn-sm lv-btn-primary" onClick={() => void handleRelease(l.id)}>Release</button>
                              )}
                              {(l.status === 'released' || l.status === 'in_use') && (
                                <>
                                  <button type="button" className="lv-btn lv-btn-sm" onClick={() => setTallyLotId(l.id)}>Log Patient Test Count</button>
                                  <button type="button" className="lv-btn lv-btn-sm" onClick={async () => {
                                    try {
                                      const esc = await qmsApi.escalateForReorder(labId, l.id);
                                      setNotice(`Reorder ticket ${String(esc.ticket.number ?? '')} raised.`);
                                    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
                                  }}>Escalate for Reorder</button>
                                  <button type="button" className="lv-btn lv-btn-sm" onClick={() => void handleQuarantine(l.id)}>Quarantine</button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {tallyLotId && (
        <div className="lv-modal-backdrop" role="dialog" aria-modal="true" aria-label="Log Patient Test Count">
          <form onSubmit={(e) => void handleLogTally(e)} className="lv-modal lv-stack" style={{ maxWidth: 420, width: '100%' }}>
            <h3 className="lv-card-title">End-of-Shift Patient Test Count</h3>
            <p className="lv-muted" style={{ fontSize: 13 }}>Enter only the total number of routine patient tests run on this lot today. Zero patient names or IDs are stored.</p>
            <label className="lv-field">
              <span>Routine Tests Run Today</span>
              <input className="lv-input lv-tabular" type="number" min={1} required value={tallyCount} onChange={(e) => setTallyCount(e.target.value)} />
            </label>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" className="lv-btn" onClick={() => setTallyLotId(null)}>Cancel</button>
              <button type="submit" className="lv-btn lv-btn-primary">Sync Ledger</button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
