import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { useAuth } from '../context/AuthContext';
import { apiFetch } from '../lib/api';
import { formatWIB } from '../shared/time';

interface NotificationRow {
  id: number;
  type: string;
  title: string;
  message: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  link: string | null;
  read_at: string | null;
  created_at: string;
}

type FilterTab = 'SEMUA' | 'BELUM_DIBACA' | 'STOK' | 'PIUTANG' | 'KEUANGAN';

export function NotifikasiPage() {
  const { refreshSession } = useAuth();
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const [filterTab, setFilterTab] = useState<FilterTab>('SEMUA');
  const [loading, setLoading] = useState(true);

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ notifications: NotificationRow[] }>('/api/notifications');
      setNotifications(res.notifications);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadNotifications();
  }, [loadNotifications]);

  const handleMarkRead = async (id: number) => {
    try {
      await apiFetch(`/api/notifications/${id}/read`, { method: 'POST' });
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, read_at: n.read_at ?? new Date().toISOString() } : n)),
      );
      await refreshSession();
    } catch {
      // ignore
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await apiFetch('/api/notifications/read-all', { method: 'POST' });
      const nowIso = new Date().toISOString();
      setNotifications((prev) => prev.map((n) => ({ ...n, read_at: n.read_at ?? nowIso })));
      await refreshSession();
    } catch {
      // ignore
    }
  };

  const filtered = useMemo(() => {
    return notifications.filter((n) => {
      if (filterTab === 'BELUM_DIBACA') return !n.read_at;
      if (filterTab === 'STOK') return n.type.includes('STOK') || n.type.includes('OPNAME');
      if (filterTab === 'PIUTANG') return n.type.includes('PIUTANG') || n.type.includes('HUTANG');
      if (filterTab === 'KEUANGAN') return n.type.includes('RETUR') || n.type.includes('VOID') || n.type.includes('KAS');
      return true;
    });
  }, [notifications, filterTab]);

  const unreadCount = notifications.filter((n) => !n.read_at).length;

  const severityMeta = (sev: NotificationRow['severity']) => {
    if (sev === 'CRITICAL') {
      return {
        border: 'border-l-4 border-l-highlight border-border-subtle',
        iconBg: 'bg-highlight-soft text-highlight',
        icon: 'warning',
      };
    }
    if (sev === 'WARNING') {
      return {
        border: 'border-l-4 border-l-warning border-border-subtle',
        iconBg: 'bg-warning-soft text-warning-text',
        icon: 'error_outline',
      };
    }
    return {
      border: 'border-l-4 border-l-primary border-border-subtle',
      iconBg: 'bg-primary-soft text-on-primary-soft',
      icon: 'notifications',
    };
  };

  return (
    <AppShell bodyBg="bg-warm-canvas">
      <main className="flex-1 p-6 lg:p-8 pb-24 lg:pb-8 flex flex-col gap-6 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-headline text-[22px] font-bold text-on-surface">Pusat Notifikasi</h1>
            <p className="text-[13px] text-text-muted">
              Peringatan stok menipis/habis, jatuh tempo piutang tempo, serta aktivitas pembatalan &amp; retur kasir
            </p>
          </div>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={handleMarkAllRead}
              className="inline-flex items-center gap-2 bg-primary text-on-primary rounded px-4 py-2.5 text-[13px] font-semibold hover:bg-on-primary-soft transition-colors"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                done_all
              </span>
              <span>Tandai Semua Dibaca ({unreadCount})</span>
            </button>
          )}
        </div>

        <section className="bg-surface rounded-lg p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { key: 'SEMUA', label: `Semua (${notifications.length})` },
                { key: 'BELUM_DIBACA', label: `Belum Dibaca (${unreadCount})` },
                { key: 'STOK', label: 'Stok & Gudang' },
                { key: 'PIUTANG', label: 'Piutang & Hutang' },
                { key: 'KEUANGAN', label: 'Retur & Pembatalan' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilterTab(tab.key)}
                className={`px-3.5 py-2 rounded-full text-[12px] font-semibold transition-colors ${
                  filterTab === tab.key
                    ? 'bg-primary text-on-primary'
                    : 'bg-surface-subtle text-on-surface-subtle hover:bg-border-subtle'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-3">
            {loading ? (
              <p className="py-8 text-center text-[13px] text-text-muted">Memuat notifikasi...</p>
            ) : filtered.length === 0 ? (
              <div className="py-12 text-center flex flex-col items-center gap-2">
                <span className="material-symbols-outlined text-[36px] text-text-muted">notifications_off</span>
                <p className="text-[14px] font-medium text-on-surface-subtle">Tidak ada notifikasi pada kategori ini.</p>
              </div>
            ) : (
              filtered.map((n) => {
                const meta = severityMeta(n.severity);
                const isUnread = !n.read_at;
                return (
                  <article
                    key={n.id}
                    className={`rounded-lg border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${meta.border} ${
                      isUnread ? 'bg-surface' : 'bg-warm-canvas/60 opacity-85'
                    }`}
                  >
                    <div className="flex items-start gap-3.5 min-w-0">
                      <div className={`w-10 h-10 rounded-full shrink-0 flex items-center justify-center ${meta.iconBg}`}>
                        <span className="material-symbols-outlined text-[20px]">{meta.icon}</span>
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-[14px] font-semibold text-on-surface">{n.title}</h2>
                          {isUnread && (
                            <span className="px-2 py-0.5 rounded-full bg-highlight text-on-highlight text-[10px] font-semibold">
                              Baru
                            </span>
                          )}
                        </div>
                        <p className="text-[13px] text-on-surface-subtle mt-0.5">{n.message}</p>
                        <p className="text-[11px] text-text-muted mt-1 tabular-nums">{formatWIB(n.created_at)}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {n.link && (
                        <Link
                          to={n.link}
                          onClick={() => {
                            if (isUnread) void handleMarkRead(n.id);
                          }}
                          className="px-3.5 py-1.5 rounded bg-primary text-on-primary text-[12px] font-semibold hover:bg-on-primary-soft"
                        >
                          Tindak Lanjut
                        </Link>
                      )}
                      {isUnread && (
                        <button
                          type="button"
                          onClick={() => handleMarkRead(n.id)}
                          className="px-3 py-1.5 rounded border border-border-subtle text-[12px] font-semibold text-on-surface-subtle hover:bg-surface-subtle"
                        >
                          Tandai Dibaca
                        </button>
                      )}
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </section>
      </main>
    </AppShell>
  );
}
