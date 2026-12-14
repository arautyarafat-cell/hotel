import React, { useEffect, useState } from 'react';
import { KeyRound, Pencil, Plus } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatDateTimePT } from '../lib/format';
import type { AuditLog, AuthUser, UserPermissions, UserRole } from '../types/hms';
import { DataTable, type Column } from './ui/DataTable';
import { Modal } from './ui/Modal';

interface UsersModuleProps {
  onNotify: (type: 'success' | 'error', text: string) => void;
}

const ROLES: UserRole[] = [
  'Superadministrador',
  'Administrador',
  'Gerente',
  'Rececionista',
  'Contabilista',
  'Funcionário',
  'Responsável de limpeza',
  'Responsável de restaurante',
  'Responsável de armazém',
];

const ROLE_PRESETS: Record<UserRole, UserPermissions> = {
  Superadministrador: { view: true, create: true, edit: true, delete: true, reports: true, finance: true, users: true, settings: true },
  Administrador: { view: true, create: true, edit: true, delete: true, reports: true, finance: true, users: true, settings: true },
  Gerente: { view: true, create: true, edit: true, delete: true, reports: true, finance: true, users: false, settings: false },
  Rececionista: { view: true, create: true, edit: true, delete: false, reports: false, finance: false, users: false, settings: false },
  Contabilista: { view: true, create: true, edit: true, delete: false, reports: true, finance: true, users: false, settings: false },
  Funcionário: { view: true, create: false, edit: false, delete: false, reports: false, finance: false, users: false, settings: false },
  'Responsável de limpeza': { view: true, create: true, edit: true, delete: false, reports: false, finance: false, users: false, settings: false },
  'Responsável de restaurante': { view: true, create: true, edit: true, delete: false, reports: true, finance: false, users: false, settings: false },
  'Responsável de armazém': { view: true, create: true, edit: true, delete: false, reports: true, finance: false, users: false, settings: false },
};

const PERM_LABELS: Array<{ key: keyof UserPermissions; label: string }> = [
  { key: 'view', label: 'Visualizar informações' },
  { key: 'create', label: 'Criar registos' },
  { key: 'edit', label: 'Editar registos' },
  { key: 'delete', label: 'Eliminar registos' },
  { key: 'reports', label: 'Consultar relatórios' },
  { key: 'finance', label: 'Consultar informações financeiras' },
  { key: 'users', label: 'Gerir utilizadores' },
  { key: 'settings', label: 'Alterar configurações' },
];

export const UsersModule: React.FC<UsersModuleProps> = ({ onNotify }) => {
  const [tab, setTab] = useState<'users' | 'audit'>('users');
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [logs, setLogs] = useState<AuditLog[]>([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AuthUser | null>(null);
  const [form, setForm] = useState({
    full_name: '',
    email: '',
    password: '',
    role: 'Rececionista' as UserRole,
    permissions: ROLE_PRESETS.Rececionista,
    is_active: true,
  });

  const [recoveryInfo, setRecoveryInfo] = useState<{ name: string; code: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const [uRes, lRes] = await Promise.all([
        apiFetch<{ users: AuthUser[] }>('/api/users'),
        apiFetch<{ logs: AuditLog[] }>('/api/audit-logs'),
      ]);
      setUsers(uRes.users);
      setLogs(lRes.logs);
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erro ao carregar utilizadores.');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openCreate = () => {
    setEditing(null);
    setForm({
      full_name: '',
      email: '',
      password: '',
      role: 'Rececionista',
      permissions: { ...ROLE_PRESETS.Rececionista },
      is_active: true,
    });
    setModalOpen(true);
  };

  const openEdit = (u: AuthUser) => {
    setEditing(u);
    setForm({
      full_name: u.full_name,
      email: u.email,
      password: '',
      role: u.role,
      permissions: { ...u.permissions },
      is_active: u.is_active,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editing) {
        await apiFetch(`/api/users/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify({ ...form, new_password: form.password || undefined }),
        });
        onNotify('success', `Utilizador ${form.full_name} atualizado.`);
      } else {
        await apiFetch('/api/users', { method: 'POST', body: JSON.stringify(form) });
        onNotify('success', `Utilizador ${form.full_name} criado.`);
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao guardar utilizador.');
    } finally {
      setSaving(false);
    }
  };

  const issueRecoveryCode = async (u: AuthUser) => {
    try {
      const res = await apiFetch<{ code: string }>(`/api/users/${u.id}/recovery-code`, { method: 'POST' });
      setRecoveryInfo({ name: u.full_name, code: res.code });
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao gerar código.');
    }
  };

  const userCols: Column<AuthUser>[] = [
    {
      key: 'name',
      header: 'Utilizador',
      render: (u) => (
        <div>
          <p className="font-semibold text-slate-900 dark:text-white">{u.full_name}</p>
          <p className="text-[11px] text-slate-400">{u.email}</p>
        </div>
      ),
    },
    { key: 'role', header: 'Perfil', render: (u) => <span className="font-medium text-[#B3883F] dark:text-[#D1AC66]">{u.role}</span> },
    {
      key: 'perms',
      header: 'Permissões',
      render: (u) => (
        <span className="text-xs text-slate-500">
          {PERM_LABELS.filter((p) => u.permissions[p.key]).map((p) => p.label.split(' ')[0]).join(' · ')}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Estado',
      render: (u) => (
        <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${u.is_active ? 'text-emerald-600' : 'text-red-600'}`}>
          <span className={`w-1.5 h-1.5 rounded-full ${u.is_active ? 'bg-emerald-500' : 'bg-red-500'}`} />
          {u.is_active ? 'Ativo' : 'Inativo'}
        </span>
      ),
    },
    { key: 'login', header: 'Último Acesso', render: (u) => <span className="font-mono text-xs">{formatDateTimePT(u.last_login)}</span> },
    {
      key: 'actions',
      header: 'Ações',
      align: 'right',
      render: (u) => (
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => issueRecoveryCode(u)}
            className="p-1.5 rounded text-slate-400 hover:text-sky-600"
            title="Gerar Código de Recuperação"
          >
            <KeyRound className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => openEdit(u)}
            className="p-1.5 rounded text-slate-400 hover:text-[#B3883F] dark:hover:text-[#D1AC66]"
            title="Editar Permissões"
          >
            <Pencil className="w-4 h-4" />
          </button>
        </div>
      ),
    },
  ];

  const logCols: Column<AuditLog>[] = [
    { key: 'time', header: 'Data/Hora', render: (l) => <span className="font-mono text-xs">{formatDateTimePT(l.created_at)}</span> },
    {
      key: 'user',
      header: 'Utilizador',
      render: (l) => (
        <div>
          <p className="font-medium">{l.user_name}</p>
          <p className="text-[11px] text-slate-400">{l.user_role}</p>
        </div>
      ),
    },
    { key: 'mod', header: 'Módulo', render: (l) => l.module },
    { key: 'act', header: 'Operação', render: (l) => <span className="font-semibold">{l.action}</span> },
    { key: 'det', header: 'Detalhes', render: (l) => l.details },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] text-[#B3883F] dark:text-[#D1AC66] font-semibold">
            Segurança &amp; Controlo de Acesso
          </p>
          <h2 className="font-display text-3xl font-semibold text-slate-900 dark:text-white leading-tight mt-0.5">
            Utilizadores &amp; Perfis
          </h2>
        </div>

        <button type="button" onClick={openCreate} className="hms-btn-primary">
          <Plus className="w-3.5 h-3.5" />
          Novo Utilizador
        </button>
      </div>

      {/* Underline Tabs */}
      <div className="flex items-center gap-6 border-b border-slate-200/80 dark:border-white/[0.07]">
        {[
          { id: 'users' as const, label: 'Contas de Acesso', count: users.length },
          { id: 'audit' as const, label: 'Registo de Auditoria', count: logs.length },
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

      {recoveryInfo && (
        <div className="hms-surface px-5 py-3.5 flex items-center justify-between text-xs text-slate-800 dark:text-slate-100">
          <div>
            Código de recuperação emitido para <strong>{recoveryInfo.name}</strong>:{' '}
            <span className="font-mono font-bold text-sm ml-1.5 text-[#B3883F] dark:text-[#D1AC66]">{recoveryInfo.code}</span>{' '}
            <span className="text-slate-400">(válido por 15 minutos)</span>
          </div>
          <button type="button" onClick={() => setRecoveryInfo(null)} className="text-xs text-slate-400 hover:text-slate-800 dark:hover:text-white underline">
            Fechar
          </button>
        </div>
      )}

      {tab === 'users' ? (
        <DataTable
          data={users}
          columns={userCols}
          rowKey={(u) => u.id}
          searchPlaceholder="Pesquisar utilizador ou perfil..."
          searchFilter={(u, q) =>
            u.full_name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q) || u.role.toLowerCase().includes(q)
          }
        />
      ) : (
        <DataTable
          data={logs}
          columns={logCols}
          rowKey={(l) => l.id}
          searchPlaceholder="Pesquisar por utilizador, módulo ou ação..."
          searchFilter={(l, q) =>
            l.user_name.toLowerCase().includes(q) ||
            l.module.toLowerCase().includes(q) ||
            l.action.toLowerCase().includes(q) ||
            l.details.toLowerCase().includes(q)
          }
        />
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Editar Utilizador: ${editing.full_name}` : 'Criar Novo Utilizador'}
        size="lg"
        footer={
          <>
            <button type="button" onClick={() => setModalOpen(false)} className="hms-btn-secondary">
              Cancelar
            </button>
            <button type="submit" form="user-form" disabled={saving} className="hms-btn-primary">
              Guardar Utilizador
            </button>
          </>
        }
      >
        <form id="user-form" onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="hms-label">Nome Completo</label>
              <input type="text" required value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} className="hms-input" />
            </div>
            <div>
              <label className="hms-label">Email</label>
              <input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="hms-input" />
            </div>
            <div>
              <label className="hms-label">Perfil de Acesso</label>
              <select
                value={form.role}
                onChange={(e) => {
                  const r = e.target.value as UserRole;
                  setForm({ ...form, role: r, permissions: { ...ROLE_PRESETS[r] } });
                }}
                className="hms-input"
              >
                {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <div>
              <label className="hms-label">
                {editing ? 'Nova Palavra-passe (opcional)' : 'Palavra-passe Inicial (mín. 6)'}
              </label>
              <input
                type="password"
                required={!editing}
                minLength={6}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                className="hms-input"
              />
            </div>
          </div>

          <div className="p-4 rounded-xl bg-[#FAFAF8] dark:bg-[#070D19] border border-slate-200/80 dark:border-white/[0.08]">
            <p className="hms-label mb-3">Matriz de Permissões</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {PERM_LABELS.map((pl) => (
                <label key={pl.key} className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.permissions[pl.key]}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        permissions: { ...form.permissions, [pl.key]: e.target.checked },
                      })
                    }
                  />
                  <span>{pl.label}</span>
                </label>
              ))}
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
            <input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
            Conta Ativa (permitir acesso ao sistema)
          </label>
        </form>
      </Modal>
    </div>
  );
};
