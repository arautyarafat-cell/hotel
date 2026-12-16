import React, { useEffect, useState } from 'react';
import { KeyRound, Link2, Pencil, Plus, UserCheck, UserPlus } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatDatePT, formatDateTimePT, sanitizeImageUrl } from '../lib/format';
import { prefetchStorageUrls } from '../lib/storageClient';
import type {
  AuditLog,
  AuthUser,
  UnlinkedEmployeeSummary,
  UserPermissions,
  UserRole,
} from '../types/hms';
import { DataTable, type Column } from './ui/DataTable';
import { Modal } from './ui/Modal';
import { StorageImage } from './ui/StorageImage';

interface UsersModuleProps {
  currentUserId?: number;
  initialEmployeeId?: number | null;
  onCurrentUserUpdated?: (user: AuthUser) => void;
  onEmployeeActionConsumed?: () => void;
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

function suggestRoleFromEmployee(emp: UnlinkedEmployeeSummary): UserRole {
  const dept = (emp.department || '').toLowerCase();
  const title = (emp.role_title || '').toLowerCase();
  if (title.includes('diretor') || title.includes('administrador')) return 'Administrador';
  if (title.includes('gerente')) return 'Gerente';
  if (dept.includes('receç') || dept.includes('recep') || title.includes('recec')) return 'Rececionista';
  if (dept.includes('contabil') || title.includes('contabil')) return 'Contabilista';
  if (dept.includes('limpeza') || title.includes('governanta') || title.includes('limpeza')) return 'Responsável de limpeza';
  if (dept.includes('economato') || dept.includes('armaz') || title.includes('armaz')) return 'Responsável de armazém';
  return 'Funcionário';
}

function getInitials(name: string): string {
  return (
    name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? '')
      .join('') || 'U'
  );
}

export const UsersModule: React.FC<UsersModuleProps> = ({
  currentUserId,
  initialEmployeeId,
  onCurrentUserUpdated,
  onEmployeeActionConsumed,
  onNotify,
}) => {
  const [tab, setTab] = useState<'users' | 'hr_pending' | 'audit'>('users');
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [unlinkedEmployees, setUnlinkedEmployees] = useState<UnlinkedEmployeeSummary[]>([]);
  const [logs, setLogs] = useState<AuditLog[]>([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AuthUser | null>(null);
  const [form, setForm] = useState({
    employee_id: '' as string,
    full_name: '',
    email: '',
    password: '',
    role: 'Rececionista' as UserRole,
    permissions: ROLE_PRESETS.Rececionista,
    is_active: true,
    phone: '',
    department: '',
    job_title: '',
    doc_type: 'BI',
    doc_number: '',
    nif: '',
    city: 'Luanda',
    address: '',
    avatar_url: '',
  });

  const [recoveryInfo, setRecoveryInfo] = useState<{ name: string; code: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const [uRes, lRes] = await Promise.all([
        apiFetch<{ users: AuthUser[]; unlinkedEmployees?: UnlinkedEmployeeSummary[] }>('/api/users'),
        apiFetch<{ logs: AuditLog[] }>('/api/audit-logs'),
      ]);
      setUsers(uRes.users);
      setUnlinkedEmployees(uRes.unlinkedEmployees ?? []);
      setLogs(lRes.logs);
      void prefetchStorageUrls([
        ...uRes.users.map((u) => u.avatar_url),
        ...(uRes.unlinkedEmployees ?? []).map((e) => e.photo_url),
      ]);
      return { users: uRes.users, unlinkedEmployees: uRes.unlinkedEmployees ?? [] };
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erro ao carregar utilizadores.');
      return null;
    }
  };

  useEffect(() => {
    void load().then((loaded) => {
      if (!loaded || !initialEmployeeId) return;
      const pendingEmp = loaded.unlinkedEmployees.find((e) => e.id === initialEmployeeId);
      if (pendingEmp) {
        openCreateFromEmployee(pendingEmp);
        onEmployeeActionConsumed?.();
        return;
      }
      const existingUser = loaded.users.find((u) => u.employee_id === initialEmployeeId);
      if (existingUser) {
        openEdit(existingUser);
        onEmployeeActionConsumed?.();
      }
    });
  }, [initialEmployeeId]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      employee_id: '',
      full_name: '',
      email: '',
      password: '',
      role: 'Rececionista',
      permissions: { ...ROLE_PRESETS.Rececionista },
      is_active: true,
      phone: '',
      department: '',
      job_title: '',
      doc_type: 'BI',
      doc_number: '',
      nif: '',
      city: 'Luanda',
      address: '',
      avatar_url: '',
    });
    setModalOpen(true);
  };

  const openCreateFromEmployee = (emp: UnlinkedEmployeeSummary) => {
    const suggestedRole = suggestRoleFromEmployee(emp);
    setEditing(null);
    setForm({
      employee_id: String(emp.id),
      full_name: emp.full_name,
      email: emp.email || '',
      password: '',
      role: suggestedRole,
      permissions: { ...ROLE_PRESETS[suggestedRole] },
      is_active: emp.status !== 'Inativo' && emp.status !== 'Suspenso',
      phone: emp.phone || '',
      department: emp.department || '',
      job_title: emp.role_title || '',
      doc_type: emp.doc_type || 'BI',
      doc_number: emp.doc_number || '',
      nif: emp.nif || '',
      city: emp.city || 'Luanda',
      address: emp.address || '',
      avatar_url: emp.photo_url || '',
    });
    setModalOpen(true);
  };

  const openEdit = (u: AuthUser) => {
    setEditing(u);
    setForm({
      employee_id: u.employee_id ? String(u.employee_id) : '',
      full_name: u.full_name,
      email: u.email,
      password: '',
      role: u.role,
      permissions: { ...u.permissions },
      is_active: u.is_active,
      phone: u.phone || '',
      department: u.department || u.employee_department || '',
      job_title: u.job_title || u.employee_role_title || '',
      doc_type: u.doc_type || 'BI',
      doc_number: u.doc_number || '',
      nif: u.nif || '',
      city: u.city || 'Luanda',
      address: u.address || '',
      avatar_url: u.avatar_url || '',
    });
    setModalOpen(true);
  };

  const handleSelectEmployeeInModal = (empIdStr: string) => {
    if (!empIdStr) {
      setForm((prev) => ({ ...prev, employee_id: '' }));
      return;
    }
    const empId = Number(empIdStr);
    const emp = unlinkedEmployees.find((e) => e.id === empId);
    if (!emp) {
      setForm((prev) => ({ ...prev, employee_id: empIdStr }));
      return;
    }
    if (!editing) {
      const suggestedRole = suggestRoleFromEmployee(emp);
      setForm((prev) => ({
        ...prev,
        employee_id: empIdStr,
        full_name: emp.full_name,
        email: emp.email || prev.email,
        role: suggestedRole,
        permissions: { ...ROLE_PRESETS[suggestedRole] },
        phone: emp.phone || prev.phone,
        department: emp.department || prev.department,
        job_title: emp.role_title || prev.job_title,
        doc_type: emp.doc_type || prev.doc_type,
        doc_number: emp.doc_number || prev.doc_number,
        nif: emp.nif || prev.nif,
        city: emp.city || prev.city,
        address: emp.address || prev.address,
        avatar_url: emp.photo_url || prev.avatar_url,
      }));
    } else {
      setForm((prev) => ({
        ...prev,
        employee_id: empIdStr,
        department: prev.department || emp.department,
        job_title: prev.job_title || emp.role_title,
        phone: prev.phone || emp.phone,
      }));
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        employee_id: form.employee_id ? Number(form.employee_id) : null,
      };
      if (editing) {
        await apiFetch(`/api/users/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify({ ...payload, new_password: form.password || undefined }),
        });
        onNotify('success', `Utilizador ${form.full_name} atualizado.`);
        if (currentUserId && editing.id === currentUserId && onCurrentUserUpdated) {
          const me = await apiFetch<{ user: AuthUser }>('/api/auth/me').catch(() => null);
          if (me?.user) onCurrentUserUpdated(me.user);
        }
      } else {
        await apiFetch('/api/users', { method: 'POST', body: JSON.stringify(payload) });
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

  const employeeSelectOptions = (() => {
    const list: Array<{ id: number; label: string }> = unlinkedEmployees.map((e) => ({
      id: e.id,
      label: `${e.employee_code || `EMP-${String(e.id).padStart(3, '0')}`} — ${e.full_name} (${e.department} · ${e.role_title})`,
    }));
    if (editing?.employee_id && !list.some((item) => item.id === editing.employee_id)) {
      list.unshift({
        id: editing.employee_id,
        label: `${editing.employee_code || `EMP-${String(editing.employee_id).padStart(3, '0')}`} — ${editing.full_name} (${editing.employee_department || editing.department || 'RH'})`,
      });
    }
    return list;
  })();

  const userCols: Column<AuthUser>[] = [
    {
      key: 'name',
      header: 'Utilizador',
      render: (u) => (
        <div className="flex items-center gap-3">
          <StorageImage
            src={sanitizeImageUrl(u.avatar_url)}
            alt={u.full_name}
            className="w-8 h-8 rounded-full object-cover border border-slate-200 dark:border-white/10 shrink-0"
            fallback={
              <div className="w-8 h-8 rounded-full bg-[#0A1628]/8 dark:bg-white/[0.06] text-[#0A1628] dark:text-[#D1AC66] flex items-center justify-center text-[11px] font-semibold shrink-0">
                {getInitials(u.full_name)}
              </div>
            }
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="font-semibold text-slate-900 dark:text-white truncate">{u.full_name}</p>
              {u.employee_id && (
                <span className="inline-flex items-center gap-1 font-mono text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
                  <Link2 className="w-2.5 h-2.5" />
                  {u.employee_code || `RH #${u.employee_id}`}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              {u.email}
              {u.phone ? ` · ${u.phone}` : ''}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: 'role',
      header: 'Função & Departamento',
      render: (u) => (
        <div>
          <span className="font-medium text-[#B3883F] dark:text-[#D1AC66] block">{u.role}</span>
          {(u.department || u.job_title) && (
            <span className="text-[11px] text-slate-400">
              {[u.department, u.job_title].filter(Boolean).join(' · ')}
            </span>
          )}
        </div>
      ),
    },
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
            title="Editar Perfil e Permissões"
          >
            <Pencil className="w-4 h-4" />
          </button>
        </div>
      ),
    },
  ];

  const hrPendingCols: Column<UnlinkedEmployeeSummary>[] = [
    {
      key: 'name',
      header: 'Colaborador (RH)',
      render: (e) => (
        <div className="flex items-center gap-3">
          <StorageImage
            src={sanitizeImageUrl(e.photo_url)}
            alt={e.full_name}
            className="w-8 h-8 rounded-full object-cover border border-slate-200 dark:border-white/10 shrink-0"
            fallback={
              <div className="w-8 h-8 rounded-full bg-[#0A1628]/8 dark:bg-white/[0.06] text-[#0A1628] dark:text-[#D1AC66] flex items-center justify-center text-[11px] font-semibold shrink-0">
                {getInitials(e.full_name)}
              </div>
            }
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300">
                {e.employee_code || `EMP-${String(e.id).padStart(3, '0')}`}
              </span>
              <p className="font-semibold text-slate-900 dark:text-white truncate">{e.full_name}</p>
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              {e.email || 'Sem e-mail registado em RH'} · {e.phone}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: 'dept',
      header: 'Departamento & Cargo',
      render: (e) => (
        <div>
          <p className="text-slate-800 dark:text-slate-200 font-medium">{e.department}</p>
          <p className="text-[11px] text-slate-400">{e.role_title}</p>
        </div>
      ),
    },
    {
      key: 'shift',
      header: 'Turno & Admissão',
      render: (e) => (
        <div className="text-xs">
          <p className="text-slate-700 dark:text-slate-300">{e.shift}</p>
          <p className="text-[11px] font-mono text-slate-400">{formatDatePT(e.hire_date)}</p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Estado RH',
      render: (e) => (
        <span
          className={`inline-flex items-center gap-1.5 text-xs font-medium ${
            e.status === 'Ativo' ? 'text-emerald-600' : e.status === 'Férias' ? 'text-amber-600' : 'text-slate-500'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              e.status === 'Ativo' ? 'bg-emerald-500' : e.status === 'Férias' ? 'bg-amber-500' : 'bg-slate-400'
            }`}
          />
          {e.status}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Acesso ao Sistema',
      align: 'right',
      render: (e) => (
        <button
          type="button"
          onClick={() => openCreateFromEmployee(e)}
          className="hms-btn-primary px-3 py-1.5 text-xs"
        >
          <UserPlus className="w-3.5 h-3.5" />
          Atribuir Função &amp; Acesso
        </button>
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

      {/* HR Unlinked Banner */}
      {unlinkedEmployees.length > 0 && tab === 'users' && (
        <div className="hms-surface px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-l-4 border-l-[#B3883F]">
          <div className="flex items-center gap-3 text-xs text-slate-700 dark:text-slate-200">
            <UserCheck className="w-4 h-4 text-[#B3883F] dark:text-[#D1AC66] shrink-0" />
            <span>
              Existem <strong>{unlinkedEmployees.length}</strong> colaborador(es) registados em <strong>Recursos Humanos</strong> sem conta de acesso ao sistema.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setTab('hr_pending')}
            className="hms-btn-secondary px-3 py-1.5 text-xs shrink-0"
          >
            <UserPlus className="w-3.5 h-3.5 text-[#B3883F]" />
            Atribuir Acessos RH
          </button>
        </div>
      )}

      {/* Underline Tabs */}
      <div className="flex flex-wrap items-center gap-6 border-b border-slate-200/80 dark:border-white/[0.07]">
        {[
          { id: 'users' as const, label: 'Contas de Acesso', count: users.length },
          { id: 'hr_pending' as const, label: 'Colaboradores RH Sem Acesso', count: unlinkedEmployees.length },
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
            {item.label}{' '}
            <span
              className={`ml-1 font-mono text-[11px] ${
                item.id === 'hr_pending' && item.count > 0
                  ? 'px-1.5 py-0.5 rounded-full bg-[#B3883F]/15 text-[#B3883F] dark:text-[#D1AC66] font-semibold'
                  : 'opacity-60'
              }`}
            >
              {item.count}
            </span>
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

      {tab === 'users' && (
        <DataTable
          data={users}
          columns={userCols}
          rowKey={(u) => u.id}
          searchPlaceholder="Pesquisar utilizador, código RH, departamento ou perfil..."
          searchFilter={(u, q) =>
            u.full_name.toLowerCase().includes(q) ||
            u.email.toLowerCase().includes(q) ||
            u.role.toLowerCase().includes(q) ||
            (u.employee_code || '').toLowerCase().includes(q) ||
            (u.department || '').toLowerCase().includes(q)
          }
        />
      )}

      {tab === 'hr_pending' && (
        <DataTable
          data={unlinkedEmployees}
          columns={hrPendingCols}
          rowKey={(e) => e.id}
          emptyTitle="Todos os colaboradores já têm acesso"
          emptyDescription="Todos os colaboradores de Recursos Humanos já possuem conta de utilizador associada."
          searchPlaceholder="Pesquisar colaborador por nome, código, departamento ou cargo..."
          searchFilter={(e, q) =>
            e.full_name.toLowerCase().includes(q) ||
            (e.employee_code || '').toLowerCase().includes(q) ||
            e.department.toLowerCase().includes(q) ||
            e.role_title.toLowerCase().includes(q) ||
            (e.email || '').toLowerCase().includes(q)
          }
        />
      )}

      {tab === 'audit' && (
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
        title={editing ? `Editar Utilizador: ${editing.full_name}` : 'Criar Conta & Atribuir Função'}
        subtitle="Vincule a um colaborador de Recursos Humanos ou crie uma conta independente com perfil e permissões."
        size="lg"
        footer={
          <>
            <button type="button" onClick={() => setModalOpen(false)} className="hms-btn-secondary">
              Cancelar
            </button>
            <button type="submit" form="user-form" disabled={saving} className="hms-btn-primary">
              {saving ? 'A guardar...' : 'Guardar Utilizador'}
            </button>
          </>
        }
      >
        <form id="user-form" onSubmit={handleSave} className="space-y-4">
          <div className="p-3.5 rounded-xl bg-[#FAFAF8] dark:bg-[#070D19] border border-slate-200/80 dark:border-white/[0.08]">
            <label className="hms-label">Colaborador de Recursos Humanos Associado</label>
            <select
              value={form.employee_id}
              onChange={(e) => handleSelectEmployeeInModal(e.target.value)}
              className="hms-input"
            >
              <option value="">Sem vínculo RH (conta independente)</option>
              {employeeSelectOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-400 mt-1.5">
              Ao selecionar um colaborador registado em Recursos Humanos, os dados pessoais e de contacto são sincronizados automaticamente.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="hms-label">Nome Completo *</label>
              <input
                type="text"
                required
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                className="hms-input"
              />
            </div>
            <div>
              <label className="hms-label">E-mail de Acesso *</label>
              <input
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="nome@hotel.ao"
                className="hms-input"
              />
            </div>
            <div>
              <label className="hms-label">Perfil / Função de Acesso *</label>
              <select
                value={form.role}
                onChange={(e) => {
                  const r = e.target.value as UserRole;
                  setForm({ ...form, role: r, permissions: { ...ROLE_PRESETS[r] } });
                }}
                className="hms-input"
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="hms-label">
                {editing ? 'Nova Palavra-passe (opcional)' : 'Palavra-passe Inicial (mín. 6) *'}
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
            <div>
              <label className="hms-label">Telefone</label>
              <input
                type="text"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="+244 9..."
                className="hms-input font-mono"
              />
            </div>
            <div>
              <label className="hms-label">Departamento</label>
              <input
                type="text"
                value={form.department}
                onChange={(e) => setForm({ ...form, department: e.target.value })}
                placeholder="Ex: Receção, Limpeza..."
                className="hms-input"
              />
            </div>
            <div>
              <label className="hms-label">Cargo / Função Interna</label>
              <input
                type="text"
                value={form.job_title}
                onChange={(e) => setForm({ ...form, job_title: e.target.value })}
                placeholder="Ex: Chefe de Receção"
                className="hms-input"
              />
            </div>
            <div>
              <label className="hms-label">Nº Documento (BI / Passaporte)</label>
              <input
                type="text"
                value={form.doc_number}
                onChange={(e) => setForm({ ...form, doc_number: e.target.value })}
                className="hms-input font-mono"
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
