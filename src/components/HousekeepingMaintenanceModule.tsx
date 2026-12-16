import React, { useEffect, useState } from 'react';
import { CheckCircle2, ImagePlus, Plus, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatCurrency, formatDatePT, sanitizeImageUrl, todayLuandaISO } from '../lib/format';
import { uploadMediaFile } from '../lib/storageClient';
import type { Employee, HotelSettings, HousekeepingTask, MaintenanceTicket, Room } from '../types/hms';
import { Modal } from './ui/Modal';
import { StorageImage } from './ui/StorageImage';

interface HousekeepingMaintenanceProps {
  initialTab: 'housekeeping' | 'maintenance';
  settings: HotelSettings;
  canCreate: boolean;
  canEdit: boolean;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export const HousekeepingMaintenanceModule: React.FC<HousekeepingMaintenanceProps> = ({
  initialTab,
  settings,
  canCreate,
  canEdit,
  onNotify,
}) => {
  const [tab, setTab] = useState<'housekeeping' | 'maintenance'>(initialTab);
  const [tasks, setTasks] = useState<HousekeepingTask[]>([]);
  const [tickets, setTickets] = useState<MaintenanceTicket[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);

  const [hkModal, setHkModal] = useState(false);
  const [hkForm, setHkForm] = useState({
    room_id: 0,
    assigned_employee_id: 0,
    task_type: 'Limpeza Diária',
    priority: 'Normal',
    scheduled_date: todayLuandaISO(),
    notes: '',
  });

  const [mtModal, setMtModal] = useState(false);
  const [mtForm, setMtForm] = useState({
    room_id: 0,
    area: 'Quarto',
    title: '',
    description: '',
    photo_url: '',
    priority: 'Média',
    assigned_employee_id: 0,
    cost: 0,
    block_room: false,
  });

  const [saving, setSaving] = useState(false);
  const [uploadingMtPhoto, setUploadingMtPhoto] = useState(false);

  const handleMtPhotoUpload = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    setUploadingMtPhoto(true);
    try {
      const uploaded = await uploadMediaFile(file, 'facilities');
      setMtForm((prev) => ({ ...prev, photo_url: uploaded.ref }));
      onNotify('success', `Fotografia carregada (${Math.round(uploaded.sizeBytes / 1024)} KB).`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao carregar fotografia.');
    } finally {
      setUploadingMtPhoto(false);
    }
  };

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const load = async () => {
    try {
      const [hkRes, mtRes, rmRes, empRes] = await Promise.all([
        apiFetch<{ tasks: HousekeepingTask[] }>('/api/housekeeping'),
        apiFetch<{ tickets: MaintenanceTicket[] }>('/api/maintenance'),
        apiFetch<{ rooms: Room[] }>('/api/rooms'),
        apiFetch<{ employees: Employee[] }>('/api/employees/overview'),
      ]);
      setTasks(hkRes.tasks);
      setTickets(mtRes.tickets);
      setRooms(rmRes.rooms);
      setEmployees(empRes.employees);
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erro ao carregar operações.');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const updateHkStatus = async (task: HousekeepingTask, status: HousekeepingTask['status']) => {
    try {
      await apiFetch(`/api/housekeeping/${task.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      onNotify(
        'success',
        status === 'Inspecionada'
          ? `Quarto ${task.room_number} inspecionado e marcado como Disponível!`
          : `Estado da limpeza atualizado para ${status}.`,
      );
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao atualizar tarefa.');
    }
  };

  const updateTicketStatus = async (ticket: MaintenanceTicket, status: MaintenanceTicket['status'], cost?: number) => {
    try {
      await apiFetch(`/api/maintenance/${ticket.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status, cost: cost ?? ticket.cost }),
      });
      onNotify(
        'success',
        status === 'Resolvido'
          ? `Avaria "${ticket.title}" resolvida e registada.`
          : `Intervenção atualizada para ${status}.`,
      );
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao atualizar manutenção.');
    }
  };

  const createHk = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/housekeeping', { method: 'POST', body: JSON.stringify(hkForm) });
      onNotify('success', 'Tarefa de limpeza criada.');
      setHkModal(false);
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao criar tarefa.');
    } finally {
      setSaving(false);
    }
  };

  const createMt = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/maintenance', { method: 'POST', body: JSON.stringify(mtForm) });
      onNotify('success', 'Registo de avaria aberto.');
      setMtModal(false);
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao registar avaria.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] text-[#B3883F] dark:text-[#D1AC66] font-semibold">
            Operações de Piso &amp; Engenharia
          </p>
          <h2 className="font-display text-3xl font-semibold text-slate-900 dark:text-white leading-tight mt-0.5">
            {tab === 'housekeeping' ? 'Governança & Limpeza' : 'Manutenção & Avarias'}
          </h2>
        </div>

        {canCreate && (
          <button
            type="button"
            onClick={() => {
              if (tab === 'housekeeping') {
                setHkForm({
                  room_id: rooms[0]?.id || 0,
                  assigned_employee_id: employees.find((e) => e.department === 'Limpeza')?.id || 0,
                  task_type: 'Limpeza Diária',
                  priority: 'Normal',
                  scheduled_date: todayLuandaISO(),
                  notes: '',
                });
                setHkModal(true);
              } else {
                setMtForm({
                  room_id: 0,
                  area: 'Área Comum / Instalações',
                  title: '',
                  description: '',
                  photo_url: '',
                  priority: 'Média',
                  assigned_employee_id: employees.find((e) => e.department === 'Manutenção')?.id || 0,
                  cost: 0,
                  block_room: false,
                });
                setMtModal(true);
              }
            }}
            className="hms-btn-primary"
          >
            <Plus className="w-3.5 h-3.5" />
            {tab === 'housekeeping' ? 'Nova Tarefa' : 'Registar Avaria'}
          </button>
        )}
      </div>

      {/* Underline Tabs */}
      <div className="flex items-center gap-6 border-b border-slate-200/80 dark:border-white/[0.07]">
        {[
          { id: 'housekeeping' as const, label: 'Governança & Limpeza', count: tasks.length },
          { id: 'maintenance' as const, label: 'Manutenção & Avarias', count: tickets.length },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`pb-3 text-xs font-medium border-b-2 transition-colors whitespace-nowrap -mb-px ${
              tab === item.id
                ? 'border-[#0A1628] dark:border-[#D1AC66] text-slate-900 dark:text-white font-semibold'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            {item.label} <span className="ml-1 font-mono text-[11px] opacity-60">{item.count}</span>
          </button>
        ))}
      </div>

      {tab === 'housekeeping' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {tasks.map((t) => (
            <div key={t.id} className="hms-surface p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-[#B3883F] dark:text-[#D1AC66]">{t.priority}</span>
                  <span className="font-medium text-slate-500 dark:text-slate-400">{t.status}</span>
                </div>
                <h3 className="font-display text-2xl font-semibold mt-1 text-slate-900 dark:text-white leading-tight">
                  Quarto {t.room_number} · Piso {t.floor}
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  {t.task_type} · {t.employee_name || 'Por atribuir'}
                </p>
                {t.notes && <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{t.notes}</p>}
              </div>

              {canEdit && t.status !== 'Inspecionada' && (
                <div className="pt-3 border-t border-slate-100 dark:border-white/[0.06] flex flex-wrap gap-2">
                  {t.status === 'Pendente' && (
                    <button type="button" onClick={() => updateHkStatus(t, 'Em Limpeza')} className="hms-btn-secondary py-1.5">
                      Iniciar Limpeza
                    </button>
                  )}
                  {(t.status === 'Pendente' || t.status === 'Em Limpeza') && (
                    <button type="button" onClick={() => updateHkStatus(t, 'Concluída')} className="hms-btn-secondary py-1.5">
                      Concluir Limpeza
                    </button>
                  )}
                  {t.status === 'Concluída' && (
                    <button type="button" onClick={() => updateHkStatus(t, 'Inspecionada')} className="hms-btn-primary py-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Inspecionar &amp; Libertar
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {tickets.map((tk) => (
            <div key={tk.id} className="hms-surface p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className={`font-semibold ${tk.priority === 'Crítica' || tk.priority === 'Alta' ? 'text-red-600' : 'text-[#B3883F]'}`}>
                    Prioridade {tk.priority}
                  </span>
                  <span className="font-medium text-slate-500 dark:text-slate-400">{tk.status}</span>
                </div>
                <h3 className="font-display text-xl font-semibold mt-1 text-slate-900 dark:text-white leading-tight">
                  {tk.title}
                </h3>
                <p className="text-xs text-slate-400 mt-1 font-mono">
                  {tk.room_number ? `Quarto ${tk.room_number}` : tk.area} · {formatDatePT(tk.opened_at)} ·{' '}
                  <span className="font-sans">{tk.employee_name || 'Por atribuir'}</span>
                </p>
                <p className="mt-2.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{tk.description}</p>
                {tk.cost > 0 && (
                  <p className="mt-2 text-xs font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                    Custo: {formatCurrency(tk.cost, settings)}
                  </p>
                )}
              </div>

              {canEdit && tk.status !== 'Resolvido' && tk.status !== 'Cancelado' && (
                <div className="pt-3 border-t border-slate-100 dark:border-white/[0.06] flex flex-wrap gap-2">
                  {tk.status === 'Aberto' && (
                    <button type="button" onClick={() => updateTicketStatus(tk, 'Em Progresso')} className="hms-btn-secondary py-1.5">
                      Iniciar Intervenção
                    </button>
                  )}
                  <button type="button" onClick={() => updateTicketStatus(tk, 'Resolvido')} className="hms-btn-primary py-1.5">
                    Marcar Resolvido
                  </button>
                  <button type="button" onClick={() => updateTicketStatus(tk, 'Cancelado')} className="hms-btn-secondary py-1.5 text-rose-600">
                    Cancelar
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Create Housekeeping Modal */}
      <Modal
        open={hkModal}
        onClose={() => setHkModal(false)}
        title="Atribuir Tarefa de Limpeza"
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setHkModal(false)} className="hms-btn-secondary">Cancelar</button>
            <button type="submit" form="hk-form" disabled={saving} className="hms-btn-primary">Criar Tarefa</button>
          </>
        }
      >
        <form id="hk-form" onSubmit={createHk} className="space-y-3.5">
          <div>
            <label className="hms-label">Quarto</label>
            <select value={hkForm.room_id} onChange={(e) => setHkForm({ ...hkForm, room_id: Number(e.target.value) })} className="hms-input">
              {rooms.map((r) => <option key={r.id} value={r.id}>Quarto {r.number} ({r.status})</option>)}
            </select>
          </div>
          <div>
            <label className="hms-label">Responsável</label>
            <select value={hkForm.assigned_employee_id} onChange={(e) => setHkForm({ ...hkForm, assigned_employee_id: Number(e.target.value) })} className="hms-input">
              <option value={0}>Por atribuir</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.full_name} ({e.department})</option>)}
            </select>
          </div>
          <div>
            <label className="hms-label">Tipo</label>
            <select value={hkForm.task_type} onChange={(e) => setHkForm({ ...hkForm, task_type: e.target.value })} className="hms-input">
              <option value="Limpeza Diária">Limpeza Diária</option>
              <option value="Limpeza Check-out">Limpeza Check-out</option>
              <option value="Limpeza Profunda">Limpeza Profunda</option>
              <option value="Inspeção">Inspeção</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="hms-label">Prioridade</label>
              <select value={hkForm.priority} onChange={(e) => setHkForm({ ...hkForm, priority: e.target.value })} className="hms-input">
                <option value="Normal">Normal</option>
                <option value="Urgente">Urgente</option>
              </select>
            </div>
            <div>
              <label className="hms-label">Data Agendada</label>
              <input
                type="date"
                value={hkForm.scheduled_date}
                onChange={(e) => setHkForm({ ...hkForm, scheduled_date: e.target.value })}
                className="hms-input font-mono"
              />
            </div>
          </div>
          <textarea rows={2} placeholder="Observações" value={hkForm.notes} onChange={(e) => setHkForm({ ...hkForm, notes: e.target.value })} className="hms-input" />
        </form>
      </Modal>

      {/* Create Maintenance Ticket Modal */}
      <Modal
        open={mtModal}
        onClose={() => setMtModal(false)}
        title="Registar Avaria / Manutenção"
        size="md"
        footer={
          <>
            <button type="button" onClick={() => setMtModal(false)} className="hms-btn-secondary">Cancelar</button>
            <button type="submit" form="mt-form" disabled={saving} className="hms-btn-primary">Abrir Ocorrência</button>
          </>
        }
      >
        <form id="mt-form" onSubmit={createMt} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3.5">
            <div>
              <label className="hms-label">Quarto (opcional)</label>
              <select value={mtForm.room_id} onChange={(e) => setMtForm({ ...mtForm, room_id: Number(e.target.value) })} className="hms-input">
                <option value={0}>Área Comum / Geral</option>
                {rooms.map((r) => <option key={r.id} value={r.id}>Quarto {r.number}</option>)}
              </select>
            </div>
            <div>
              <label className="hms-label">Prioridade</label>
              <select value={mtForm.priority} onChange={(e) => setMtForm({ ...mtForm, priority: e.target.value })} className="hms-input">
                <option value="Baixa">Baixa</option>
                <option value="Média">Média</option>
                <option value="Alta">Alta</option>
                <option value="Crítica">Crítica</option>
              </select>
            </div>
          </div>
          <div>
            <label className="hms-label">Área / Local</label>
            <input
              type="text"
              value={mtForm.area}
              onChange={(e) => setMtForm({ ...mtForm, area: e.target.value })}
              placeholder="Ex.: Receção, Cozinha, Piscina, Piso 2"
              className="hms-input"
            />
          </div>
          <div>
            <label className="hms-label">Título da Avaria</label>
            <input type="text" required value={mtForm.title} onChange={(e) => setMtForm({ ...mtForm, title: e.target.value })} placeholder="Ex.: Fuga na torneira da casa de banho" className="hms-input" />
          </div>
          <div>
            <label className="hms-label">Descrição Técnica</label>
            <textarea rows={2} required value={mtForm.description} onChange={(e) => setMtForm({ ...mtForm, description: e.target.value })} className="hms-input" />
          </div>
          <div>
            <label className="hms-label">Fotografia da Ocorrência (opcional)</label>
            <div className="flex flex-wrap items-center gap-2.5">
              {sanitizeImageUrl(mtForm.photo_url) && (
                <div className="relative w-12 h-12 rounded-lg overflow-hidden border border-slate-200 dark:border-white/10 shrink-0">
                  <StorageImage src={mtForm.photo_url} alt="Avaria" className="w-full h-full object-cover" />
                  <button
                    type="button"
                    onClick={() => setMtForm({ ...mtForm, photo_url: '' })}
                    className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/70 text-white flex items-center justify-center"
                    title="Remover fotografia"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              )}
              <label className="hms-btn-secondary cursor-pointer shrink-0">
                <ImagePlus className="w-3.5 h-3.5 text-[#B3883F] dark:text-[#D1AC66]" />
                {uploadingMtPhoto ? 'A enviar...' : 'Carregar Foto'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  className="hidden"
                  disabled={uploadingMtPhoto}
                  onChange={handleMtPhotoUpload}
                />
              </label>
              <input
                type="url"
                value={mtForm.photo_url}
                onChange={(e) => setMtForm({ ...mtForm, photo_url: e.target.value })}
                placeholder="Ou cole https://..."
                className="hms-input flex-1 min-w-[160px]"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3.5">
            <div>
              <label className="hms-label">Técnico Responsável</label>
              <select value={mtForm.assigned_employee_id} onChange={(e) => setMtForm({ ...mtForm, assigned_employee_id: Number(e.target.value) })} className="hms-input">
                <option value={0}>Por atribuir</option>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.full_name}</option>)}
              </select>
            </div>
            <div>
              <label className="hms-label">Custo Estimado (AOA)</label>
              <input type="number" min={0} value={mtForm.cost} onChange={(e) => setMtForm({ ...mtForm, cost: Number(e.target.value) })} className="hms-input font-mono" />
            </div>
          </div>
          {mtForm.room_id > 0 && (
            <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
              <input type="checkbox" checked={mtForm.block_room} onChange={(e) => setMtForm({ ...mtForm, block_room: e.target.checked })} />
              Colocar quarto em estado "Em manutenção" imediatamente
            </label>
          )}
        </form>
      </Modal>
    </div>
  );
};
