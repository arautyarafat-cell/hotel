import React, { useEffect, useState } from 'react';
import { Bell, RefreshCw } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { NotificationItem } from '../types/hms';

interface NotificationsCenterProps {
  onNavigate: (module: string) => void;
}

export const NotificationsCenter: React.FC<NotificationsCenterProps> = ({ onNavigate }) => {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [catFilter, setCatFilter] = useState('Todas');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ notifications: NotificationItem[] }>('/api/notifications');
      setItems(res.notifications);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro ao carregar notificações.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const categories = ['Todas', ...Array.from(new Set(items.map((i) => i.category)))];
  const visible = items.filter((i) => catFilter === 'Todas' || i.category === catFilter);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] text-[#B3883F] dark:text-[#D1AC66] font-semibold">
            Monitorização Automática
          </p>
          <h2 className="font-display text-3xl font-semibold text-slate-900 dark:text-white leading-tight mt-0.5">
            Notificações &amp; Alertas
          </h2>
        </div>
        <button type="button" onClick={load} className="hms-btn-secondary">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Atualizar
        </button>
      </div>

      <div className="flex flex-wrap gap-5 border-b border-slate-200/80 dark:border-white/[0.07]">
        {categories.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setCatFilter(c)}
            className={`pb-3 text-xs font-medium border-b-2 transition-colors whitespace-nowrap -mb-px ${
              catFilter === c
                ? 'border-[#0A1628] dark:border-[#D1AC66] text-slate-900 dark:text-white font-semibold'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            {c}
          </button>
        ))}
      </div>

      <div className="hms-surface divide-y divide-slate-100 dark:divide-white/[0.05]">
        {error ? (
          <div className="p-6 text-center text-xs text-rose-600 dark:text-rose-400">{error}</div>
        ) : visible.length === 0 ? (
          <div className="p-14 text-center text-xs text-slate-400">
            <Bell className="w-7 h-7 mx-auto mb-2 opacity-30" />
            Sem alertas nesta categoria neste momento.
          </div>
        ) : (
          visible.map((al) => (
            <div
              key={al.id}
              onClick={() => onNavigate(al.targetModule)}
              className="px-6 py-4 flex items-center justify-between gap-4 hover:bg-[#FAFAF8] dark:hover:bg-white/[0.025] cursor-pointer transition-colors"
            >
              <div className="flex items-start gap-3">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 mt-1.5 ${
                    al.severity === 'critical'
                      ? 'bg-red-500'
                      : al.severity === 'warning'
                        ? 'bg-amber-500'
                        : 'bg-sky-500'
                  }`}
                />
                <div>
                  <p className="text-sm font-medium text-slate-900 dark:text-white">{al.title}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {al.category} · {al.description}
                  </p>
                </div>
              </div>
              <span className="text-xs font-medium text-[#B3883F] dark:text-[#D1AC66] whitespace-nowrap">
                Abrir →
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
