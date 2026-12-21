import { useEffect, useState } from 'react';
import { qmsApi } from '../qmsApi';

interface NotificationCenterProps {
  labId: string;
}

const PRIORITY_COLOR: Record<string, string> = {
  critical: '#B42318',
  high: '#B54708',
  medium: '#175CD3',
  normal: '#344054',
  info: '#667085',
};

export function NotificationCenter({ labId }: NotificationCenterProps) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Array<{ id: string; type: string; priority: string; title: string; body: string; readAt: string | null; createdAt: string }>>([]);
  const [unread, setUnread] = useState(0);
  const [unmutable, setUnmutable] = useState<string[]>([]);

  const load = async () => {
    if (!labId) return;
    try {
      const res = await qmsApi.listNotifications(labId);
      setItems(res.items);
      setUnread(res.unreadCount);
      setUnmutable(res.unmutableEvents);
    } catch {
      // Non-fatal in minimal unconfigured contexts
    }
  };

  useEffect(() => {
    void load();
  }, [labId]);

  const markRead = async (id: string) => {
    try {
      await qmsApi.markNotificationRead(labId, id);
      await load();
    } catch {
      // ignore
    }
  };

  return (
    <div style={{ position: 'relative' }}>
      <button
        type="button"
        className="lv-btn lv-btn-secondary"
        aria-label={`Notifications (${unread} unread)`}
        onClick={() => {
          setOpen((v) => !v);
          void load();
        }}
        style={{ minHeight: 44, minWidth: 44 }}
      >
        Alerts{unread > 0 ? ` (${unread})` : ''}
      </button>

      {open && (
        <div
          className="lv-card"
          role="dialog"
          aria-label="Notification Center"
          style={{
            position: 'absolute',
            right: 0,
            top: 48,
            width: 340,
            maxWidth: '90vw',
            maxHeight: 420,
            overflowY: 'auto',
            zIndex: 50,
            boxShadow: '0 8px 24px rgba(16, 32, 26, 0.16)',
          }}
        >
          <div className="lv-card-header" style={{ marginBottom: 8 }}>
            <h3 className="lv-card-title">Notifications</h3>
            <button type="button" className="lv-btn lv-btn-secondary" onClick={() => setOpen(false)}>Close</button>
          </div>
          {items.length === 0 ? (
            <div className="lv-muted" style={{ fontSize: 12 }}>All caught up — no notifications.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {items.map((n) => {
                const locked = unmutable.includes(n.type);
                return (
                  <div
                    key={n.id}
                    style={{
                      borderLeft: `3px solid ${PRIORITY_COLOR[n.priority] ?? '#344054'}`,
                      padding: '6px 8px',
                      background: n.readAt ? 'transparent' : 'rgba(15,106,83,0.05)',
                      fontSize: 12,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                      <strong>{n.title}</strong>
                      {locked && <span className="lv-meta-tag" style={{ fontSize: 10 }}>Locked critical</span>}
                    </div>
                    <div style={{ marginTop: 2 }}>{n.body}</div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4 }}>
                      <span className="lv-muted" style={{ fontSize: 11 }}>{n.createdAt.slice(0, 16)}</span>
                      {!n.readAt && (
                        <button type="button" className="lv-btn lv-btn-secondary" style={{ fontSize: 11, padding: '2px 6px' }} onClick={() => void markRead(n.id)}>
                          Mark read
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
