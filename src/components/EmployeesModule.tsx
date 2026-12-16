import React, { useEffect, useState } from 'react';
import {
  Banknote,
  Building2,
  CalendarOff,
  ClipboardCheck,
  CreditCard,
  ExternalLink,
  Eye,
  FileText,
  KeyRound,
  Paperclip,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
  User,
  UserPlus,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatCurrency, formatDatePT, sanitizeDocumentUrl, sanitizeImageUrl, todayLuandaISO } from '../lib/format';
import { isManagedStorageRef, openStorageDocument, prefetchStorageUrls, uploadMediaFile } from '../lib/storageClient';
import type {
  AttendanceRecord,
  Employee,
  EmployeeDocument,
  EmployeeDocumentCategory,
  HotelSettings,
  LeaveRecord,
} from '../types/hms';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { DataTable, type Column } from './ui/DataTable';
import { Modal } from './ui/Modal';
import { StorageImage } from './ui/StorageImage';

interface EmployeesModuleProps {
  settings: HotelSettings;
  canCreate: boolean;
  canEdit: boolean;
  canFinance: boolean;
  canUsers?: boolean;
  onOpenUserAccess?: (employeeId: number) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

const DEPARTMENTS = [
  'Receção',
  'Administração',
  'Contabilidade',
  'Limpeza',
  'Restaurante',
  'Bar',
  'Segurança',
  'Manutenção',
  'Recursos Humanos',
];

const BANKS = [
  'BAI',
  'BFA',
  'Banco Atlântico',
  'BIC',
  'Standard Bank Angola',
  'Banco Sol',
  'BPC',
  'Banco Keve',
  'Banco Yetu',
  'Outro',
];

const DOC_CATEGORIES: EmployeeDocumentCategory[] = [
  'Identificação (BI/Passaporte)',
  'NIF / Fiscal',
  'INSS / Segurança Social',
  'Contrato de Trabalho',
  'Registo Criminal',
  'Cartão de Sanidade / Médico',
  'Certificado / Formação',
  'Comprovativo Bancário',
  'Outro',
];

type EmployeeModalTab = 'personal' | 'documents' | 'contract' | 'bank' | 'attachments';

interface EmployeeFormState {
  employee_code: string;
  full_name: string;
  photo_url: string;
  birth_date: string;
  gender: string;
  marital_status: string;
  nationality: string;
  doc_type: string;
  doc_number: string;
  doc_issue_date: string;
  doc_expiry_date: string;
  nif: string;
  inss_number: string;
  health_card_expiry: string;
  criminal_record_status: string;
  role_title: string;
  department: string;
  phone: string;
  alt_phone: string;
  email: string;
  address: string;
  city: string;
  emergency_contact_name: string;
  emergency_contact_phone: string;
  contract_type: string;
  contract_end_date: string;
  salary: number;
  allowances: number;
  shift: string;
  schedule_days: string;
  hire_date: string;
  status: Employee['status'];
  bank_name: string;
  bank_account_holder: string;
  bank_account_number: string;
  iban: string;
  payment_preference: string;
  documents: EmployeeDocument[];
  notes: string;
}

const createEmptyEmployeeForm = (): EmployeeFormState => ({
  employee_code: '',
  full_name: '',
  photo_url: '',
  birth_date: '',
  gender: 'Masculino',
  marital_status: 'Solteiro(a)',
  nationality: 'Angolana',
  doc_type: 'BI',
  doc_number: '',
  doc_issue_date: '',
  doc_expiry_date: '',
  nif: '',
  inss_number: '',
  health_card_expiry: '',
  criminal_record_status: 'Válido',
  role_title: '',
  department: 'Receção',
  phone: '+244 ',
  alt_phone: '',
  email: '',
  address: '',
  city: 'Luanda',
  emergency_contact_name: '',
  emergency_contact_phone: '',
  contract_type: 'Tempo Indeterminado',
  contract_end_date: '',
  salary: 250000,
  allowances: 0,
  shift: 'Manhã (06h-14h)',
  schedule_days: 'Seg - Sáb',
  hire_date: todayLuandaISO(),
  status: 'Ativo',
  bank_name: 'BAI',
  bank_account_holder: '',
  bank_account_number: '',
  iban: '',
  payment_preference: 'Transferência Bancária',
  documents: [],
  notes: '',
});

const createEmptyDraftDoc = (): {
  title: string;
  category: EmployeeDocumentCategory;
  doc_number: string;
  issue_date: string;
  expiry_date: string;
  file_url: string;
  file_name: string;
  notes: string;
} => ({
  title: '',
  category: 'Identificação (BI/Passaporte)',
  doc_number: '',
  issue_date: '',
  expiry_date: '',
  file_url: '',
  file_name: '',
  notes: '',
});

export const EmployeesModule: React.FC<EmployeesModuleProps> = ({
  settings,
  canCreate,
  canEdit,
  canFinance,
  canUsers = false,
  onOpenUserAccess,
  onNotify,
}) => {
  const canSensitiveHr = canFinance || canUsers;
  const [tab, setTab] = useState<'staff' | 'attendance' | 'leaves'>('staff');
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [leaves, setLeaves] = useState<LeaveRecord[]>([]);
  const [deptFilter, setDeptFilter] = useState('Todos');

  const [empModal, setEmpModal] = useState(false);
  const [empModalTab, setEmpModalTab] = useState<EmployeeModalTab>('personal');
  const [editing, setEditing] = useState<Employee | null>(null);
  const [viewing, setViewing] = useState<Employee | null>(null);
  const [empForm, setEmpForm] = useState<EmployeeFormState>(createEmptyEmployeeForm);
  const [draftDoc, setDraftDoc] = useState(createEmptyDraftDoc);

  const [attModal, setAttModal] = useState(false);
  const [attForm, setAttForm] = useState({
    employee_id: 0,
    date: todayLuandaISO(),
    status: 'Presente' as AttendanceRecord['status'],
    check_in_time: '08:00',
    check_out_time: '17:00',
    notes: '',
  });

  const [leaveModal, setLeaveModal] = useState(false);
  const [leaveForm, setLeaveForm] = useState({
    employee_id: 0,
    type: 'Férias' as LeaveRecord['type'],
    start_date: todayLuandaISO(),
    end_date: todayLuandaISO(),
    status: 'Aprovada' as LeaveRecord['status'],
    notes: '',
  });

  const [payrollConfirm, setPayrollConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [uploadingDoc, setUploadingDoc] = useState(false);

  const load = async () => {
    try {
      const res = await apiFetch<{
        employees: Employee[];
        attendance: AttendanceRecord[];
        leaves: LeaveRecord[];
      }>('/api/employees/overview');
      setEmployees(res.employees);
      setAttendance(res.attendance);
      setLeaves(res.leaves);
      void prefetchStorageUrls(res.employees.map((e) => e.photo_url));
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erro ao carregar equipa.');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openCreate = () => {
    setEditing(null);
    setEmpForm(createEmptyEmployeeForm());
    setDraftDoc(createEmptyDraftDoc());
    setEmpModalTab('personal');
    setEmpModal(true);
  };

  const openEdit = (e: Employee) => {
    setEditing(e);
    setEmpForm({
      employee_code: e.employee_code || '',
      full_name: e.full_name,
      photo_url: e.photo_url || '',
      birth_date: e.birth_date || '',
      gender: e.gender || 'Masculino',
      marital_status: e.marital_status || 'Solteiro(a)',
      nationality: e.nationality || 'Angolana',
      doc_type: e.doc_type || 'BI',
      doc_number: e.doc_number || '',
      doc_issue_date: e.doc_issue_date || '',
      doc_expiry_date: e.doc_expiry_date || '',
      nif: e.nif || '',
      inss_number: e.inss_number || '',
      health_card_expiry: e.health_card_expiry || '',
      criminal_record_status: e.criminal_record_status || 'Válido',
      role_title: e.role_title,
      department: e.department,
      phone: e.phone,
      alt_phone: e.alt_phone || '',
      email: e.email || '',
      address: e.address || '',
      city: e.city || 'Luanda',
      emergency_contact_name: e.emergency_contact_name || '',
      emergency_contact_phone: e.emergency_contact_phone || '',
      contract_type: e.contract_type || 'Tempo Indeterminado',
      contract_end_date: e.contract_end_date || '',
      salary: e.salary,
      allowances: Number(e.allowances || 0),
      shift: e.shift,
      schedule_days: e.schedule_days || 'Seg - Sáb',
      hire_date: e.hire_date,
      status: e.status,
      bank_name: e.bank_name || 'BAI',
      bank_account_holder: e.bank_account_holder || e.full_name,
      bank_account_number: e.bank_account_number || '',
      iban: e.iban || '',
      payment_preference: e.payment_preference || 'Transferência Bancária',
      documents: Array.isArray(e.documents) ? e.documents : [],
      notes: e.notes || '',
    });
    setDraftDoc(createEmptyDraftDoc());
    setEmpModalTab('personal');
    setEmpModal(true);
  };

  const handlePhotoUpload = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
      onNotify('error', 'Selecione uma imagem PNG, JPG, WEBP ou GIF.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      onNotify('error', 'A fotografia original deve ter no máximo 10 MB.');
      return;
    }
    setUploadingPhoto(true);
    try {
      const uploaded = await uploadMediaFile(file, 'employees');
      setEmpForm((prev) => ({ ...prev, photo_url: uploaded.ref }));
      onNotify('success', `Fotografia otimizada (${Math.round(uploaded.sizeBytes / 1024)} KB) e guardada.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao processar ou carregar fotografia.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleDocFileUpload = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    const allowed = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
    if (!allowed.includes(file.type)) {
      onNotify('error', 'Formato inválido. Anexe apenas PDF, PNG, JPG ou WEBP.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      onNotify('error', 'O ficheiro deve ter no máximo 10 MB.');
      return;
    }
    setUploadingDoc(true);
    try {
      const uploaded = await uploadMediaFile(file, 'documents');
      setDraftDoc((prev) => ({
        ...prev,
        title: prev.title || file.name.replace(/\.[^.]+$/, ''),
        file_url: uploaded.ref,
        file_name: file.name,
      }));
      onNotify('success', `Documento "${file.name}" carregado em segurança.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao carregar documento.');
    } finally {
      setUploadingDoc(false);
    }
  };

  const addDraftDocument = () => {
    if (!draftDoc.title.trim()) {
      onNotify('error', 'Indique o título do documento a anexar.');
      return;
    }
    const newDoc: EmployeeDocument = {
      id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
      title: draftDoc.title.trim(),
      category: draftDoc.category,
      doc_number: draftDoc.doc_number.trim(),
      issue_date: draftDoc.issue_date,
      expiry_date: draftDoc.expiry_date,
      file_url: draftDoc.file_url.trim(),
      file_name: draftDoc.file_name.trim(),
      notes: draftDoc.notes.trim(),
    };
    setEmpForm((prev) => ({ ...prev, documents: [...prev.documents, newDoc] }));
    setDraftDoc(createEmptyDraftDoc());
  };

  const removeAttachedDocument = (docId: string) => {
    setEmpForm((prev) => ({
      ...prev,
      documents: prev.documents.filter((d) => d.id !== docId),
    }));
  };

  const saveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!empForm.full_name.trim() || !empForm.phone.trim()) {
      setEmpModalTab('personal');
      onNotify('error', 'Preencha o Nome Completo e o Telefone Principal nos Dados Pessoais.');
      return;
    }
    if (!empForm.role_title.trim() || !empForm.department.trim()) {
      setEmpModalTab('contract');
      onNotify('error', 'Preencha o Departamento e o Cargo em Contrato & Salário.');
      return;
    }

    setSaving(true);
    try {
      if (editing) {
        await apiFetch(`/api/employees/${editing.id}`, { method: 'PUT', body: JSON.stringify(empForm) });
        onNotify('success', 'Ficha do funcionário atualizada com sucesso.');
      } else {
        await apiFetch('/api/employees', { method: 'POST', body: JSON.stringify(empForm) });
        onNotify('success', 'Funcionário cadastrado com dossiê completo.');
      }
      setEmpModal(false);
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao guardar funcionário.');
    } finally {
      setSaving(false);
    }
  };

  const saveAttendance = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/employees/attendance', { method: 'POST', body: JSON.stringify(attForm) });
      onNotify('success', 'Assiduidade registada.');
      setAttModal(false);
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao registar assiduidade.');
    } finally {
      setSaving(false);
    }
  };

  const saveLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/employees/leaves', { method: 'POST', body: JSON.stringify(leaveForm) });
      onNotify('success', 'Registo de férias/licença guardado.');
      setLeaveModal(false);
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao registar licença.');
    } finally {
      setSaving(false);
    }
  };

  const processPayroll = async () => {
    setSaving(true);
    try {
      const res = await apiFetch<{ total: number; count: number }>('/api/employees/payroll', {
        method: 'POST',
        body: JSON.stringify({ month: todayLuandaISO().slice(0, 7) }),
      });
      onNotify(
        'success',
        `Folha salarial de ${res.count} colaboradores lançada em Finanças (${formatCurrency(res.total, settings)}).`,
      );
      setPayrollConfirm(false);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao processar folha salarial.');
    } finally {
      setSaving(false);
    }
  };

  const visibleStaff = employees.filter((e) => deptFilter === 'Todos' || e.department === deptFilter);

  const maskIbanTail = (iban?: string) => {
    if (!iban) return '—';
    const clean = iban.replace(/\s+/g, '');
    if (clean.length <= 8) return clean;
    return `${clean.slice(0, 4)} •••• ${clean.slice(-4)}`;
  };

  const staffCols: Column<Employee>[] = [
    {
      key: 'name',
      header: 'Colaborador',
      render: (e) => {
        const photo = sanitizeImageUrl(e.photo_url);
        const initials = e.full_name
          .split(' ')
          .filter(Boolean)
          .slice(0, 2)
          .map((n) => n[0]?.toUpperCase())
          .join('');
        return (
          <div className="flex items-center gap-3">
            <StorageImage
              src={photo}
              alt={e.full_name}
              className="w-8 h-8 rounded-full object-cover border border-slate-200 dark:border-white/10 shrink-0"
              fallback={
                <div className="w-8 h-8 rounded-full bg-[#0A1628]/8 dark:bg-white/[0.06] text-[#0A1628] dark:text-[#D1AC66] flex items-center justify-center text-[11px] font-semibold shrink-0">
                  {initials}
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
                {e.role_title} · {e.phone}
              </p>
            </div>
          </div>
        );
      },
    },
    {
      key: 'dept',
      header: 'Departamento',
      render: (e) => (
        <div>
          <p className="text-slate-800 dark:text-slate-200">{e.department}</p>
          <p className="text-[11px] text-slate-400">{e.contract_type || 'Tempo Indeterminado'}</p>
        </div>
      ),
    },
    ...(canSensitiveHr
      ? [
          {
            key: 'docs',
            header: 'Documentação',
            render: (e: Employee) => (
              <div className="text-xs">
                <p className="font-mono text-slate-800 dark:text-slate-200">
                  {e.doc_type || 'BI'}: {e.doc_number || <span className="text-amber-600">Em falta</span>}
                </p>
                <p className="text-[11px] text-slate-400 font-mono">
                  NIF: {e.nif || '—'} · {(e.documents?.length || 0) > 0 ? `${e.documents?.length} anexo(s)` : 'Sem anexos'}
                </p>
              </div>
            ),
          } as Column<Employee>,
          {
            key: 'bank',
            header: 'Dados Bancários',
            render: (e: Employee) => (
              <div className="text-xs">
                <p className="text-slate-800 dark:text-slate-200 font-medium">
                  {e.bank_name || <span className="text-amber-600">Não definido</span>}
                </p>
                <p className="text-[11px] text-slate-400 font-mono">{e.iban ? maskIbanTail(e.iban) : e.payment_preference || '—'}</p>
              </div>
            ),
          } as Column<Employee>,
          {
            key: 'salary',
            header: 'Remuneração',
            align: 'right' as const,
            render: (e: Employee) => (
              <div className="text-right">
                <span className="font-mono font-semibold text-slate-900 dark:text-white">
                  {formatCurrency(e.salary + Number(e.allowances || 0), settings)}
                </span>
                {Number(e.allowances || 0) > 0 && (
                  <p className="text-[10px] font-mono text-slate-400">
                    Base {formatCurrency(e.salary, settings)} + Subs.
                  </p>
                )}
              </div>
            ),
          } as Column<Employee>,
        ]
      : []),
    {
      key: 'access',
      header: 'Acesso Sistema',
      render: (e) =>
        e.user_id ? (
          <div className="text-xs">
            <span className="font-medium text-[#B3883F] dark:text-[#D1AC66] block">{e.user_role}</span>
            <span className={`text-[11px] ${e.user_is_active ? 'text-emerald-600' : 'text-red-500'}`}>
              {e.user_is_active ? 'Conta Ativa' : 'Conta Inativa'}
            </span>
          </div>
        ) : onOpenUserAccess ? (
          <button
            type="button"
            onClick={() => onOpenUserAccess(e.id)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-[#B3883F]/10 text-[#B3883F] dark:text-[#D1AC66] hover:bg-[#B3883F]/20 transition-colors"
            title="Atribuir função e dados de acesso"
          >
            <UserPlus className="w-3 h-3" />
            Atribuir Acesso
          </button>
        ) : (
          <span className="text-xs text-slate-400">Sem acesso</span>
        ),
    },
    {
      key: 'status',
      header: 'Estado',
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
      header: 'Ações',
      align: 'right',
      render: (e) => (
        <div className="flex items-center justify-end gap-1">
          {onOpenUserAccess && (
            <button
              type="button"
              onClick={() => onOpenUserAccess(e.id)}
              className="p-1.5 rounded text-slate-400 hover:text-sky-600"
              title={e.user_id ? 'Gerir Conta & Permissões' : 'Criar Acesso no Sistema'}
            >
              <KeyRound className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setViewing(e)}
            className="p-1.5 rounded text-slate-400 hover:text-slate-800 dark:hover:text-white"
            title="Consultar Ficha Completa"
          >
            <Eye className="w-4 h-4" />
          </button>
          {canEdit && canSensitiveHr && (
            <button
              type="button"
              onClick={() => openEdit(e)}
              className="p-1.5 rounded text-slate-400 hover:text-[#B3883F] dark:hover:text-[#D1AC66]"
              title="Editar Ficha"
            >
              <Pencil className="w-4 h-4" />
            </button>
          )}
        </div>
      ),
    },
  ];

  const attCols: Column<AttendanceRecord>[] = [
    { key: 'date', header: 'Data', render: (a) => <span className="font-mono text-xs">{formatDatePT(a.date)}</span> },
    { key: 'name', header: 'Colaborador', render: (a) => a.employee_name || '—' },
    { key: 'dept', header: 'Departamento', render: (a) => a.department || '—' },
    {
      key: 'status',
      header: 'Assiduidade',
      render: (a) => (
        <span
          className={`text-xs font-medium ${
            a.status === 'Presente' ? 'text-emerald-600' : a.status === 'Falta' ? 'text-red-600' : 'text-amber-600'
          }`}
        >
          {a.status}
        </span>
      ),
    },
    {
      key: 'times',
      header: 'Entrada / Saída',
      render: (a) => (
        <span className="font-mono text-xs">
          {a.check_in_time || '—'} / {a.check_out_time || '—'}
        </span>
      ),
    },
    { key: 'notes', header: 'Notas', render: (a) => a.notes || '—' },
  ];

  const leaveCols: Column<LeaveRecord>[] = [
    { key: 'name', header: 'Colaborador', render: (l) => l.employee_name || '—' },
    { key: 'type', header: 'Tipo', render: (l) => l.type },
    {
      key: 'period',
      header: 'Período',
      render: (l) => (
        <span className="font-mono text-xs">
          {formatDatePT(l.start_date)} → {formatDatePT(l.end_date)}
        </span>
      ),
    },
    { key: 'status', header: 'Estado', render: (l) => <span className="font-medium text-xs">{l.status}</span> },
    { key: 'notes', header: 'Observações', render: (l) => l.notes || '—' },
  ];

  const modalTabs: Array<{ id: EmployeeModalTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'personal', label: 'Dados Pessoais', icon: User },
    { id: 'documents', label: 'Documentos & Registo', icon: ShieldCheck },
    { id: 'contract', label: 'Contrato & Salário', icon: Building2 },
    { id: 'bank', label: 'Dados Bancários', icon: CreditCard },
    { id: 'attachments', label: `Anexos (${empForm.documents.length})`, icon: Paperclip },
  ];

  const totalCompensation = Number(empForm.salary || 0) + Number(empForm.allowances || 0);
  const customBankMode = empForm.bank_name !== '' && !BANKS.slice(0, -1).includes(empForm.bank_name);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] text-[#B3883F] dark:text-[#D1AC66] font-semibold">
            Equipa &amp; Talento
          </p>
          <h2 className="font-display text-3xl font-semibold text-slate-900 dark:text-white leading-tight mt-0.5">
            Recursos Humanos
          </h2>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {canFinance && (
            <button type="button" onClick={() => setPayrollConfirm(true)} className="hms-btn-secondary">
              <Banknote className="w-3.5 h-3.5 text-[#B3883F]" />
              Processar Salários
            </button>
          )}
          {canCreate && (
            <>
              <button
                type="button"
                onClick={() => {
                  setAttForm({ ...attForm, employee_id: employees[0]?.id || 0 });
                  setAttModal(true);
                }}
                className="hms-btn-secondary"
              >
                <ClipboardCheck className="w-3.5 h-3.5" />
                Assiduidade
              </button>
              <button
                type="button"
                onClick={() => {
                  setLeaveForm({ ...leaveForm, employee_id: employees[0]?.id || 0 });
                  setLeaveModal(true);
                }}
                className="hms-btn-secondary"
              >
                <CalendarOff className="w-3.5 h-3.5" />
                Férias
              </button>
              {canSensitiveHr && (
                <button type="button" onClick={openCreate} className="hms-btn-primary">
                  <Plus className="w-3.5 h-3.5" />
                  Novo Funcionário
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Underline Tabs & Department Select */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200/80 dark:border-white/[0.07]">
        <div className="flex flex-wrap gap-6 -mb-px">
          {([
            { id: 'staff', label: 'Equipa', count: employees.length },
            { id: 'attendance', label: 'Assiduidade & Faltas' },
            { id: 'leaves', label: 'Férias & Licenças' },
          ] as const).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`pb-3 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                tab === t.id
                  ? 'border-[#0A1628] dark:border-[#D1AC66] text-slate-900 dark:text-white font-semibold'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {t.label}
              {'count' in t && <span className="ml-1 font-mono text-[11px] opacity-60">{t.count}</span>}
            </button>
          ))}
        </div>

        {tab === 'staff' && (
          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="mb-2 px-3 py-1 text-xs rounded-lg border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#0C1424]"
          >
            <option value="Todos">Todos os Departamentos</option>
            {DEPARTMENTS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        )}
      </div>

      {tab === 'staff' && (
        <DataTable
          data={visibleStaff}
          columns={staffCols}
          rowKey={(e) => e.id}
          searchPlaceholder="Pesquisar por nome, código, BI, NIF, cargo, banco ou IBAN..."
          searchFilter={(e, q) =>
            e.full_name.toLowerCase().includes(q) ||
            (e.employee_code || '').toLowerCase().includes(q) ||
            e.role_title.toLowerCase().includes(q) ||
            e.department.toLowerCase().includes(q) ||
            (e.doc_number || '').toLowerCase().includes(q) ||
            (e.nif || '').toLowerCase().includes(q) ||
            (e.bank_name || '').toLowerCase().includes(q) ||
            (e.iban || '').toLowerCase().includes(q)
          }
        />
      )}

      {tab === 'attendance' && (
        <DataTable
          data={attendance}
          columns={attCols}
          rowKey={(a) => a.id}
          searchPlaceholder="Pesquisar registo de assiduidade..."
          searchFilter={(a, q) => (a.employee_name || '').toLowerCase().includes(q) || a.status.toLowerCase().includes(q)}
        />
      )}

      {tab === 'leaves' && (
        <DataTable
          data={leaves}
          columns={leaveCols}
          rowKey={(l) => l.id}
          searchPlaceholder="Pesquisar férias ou licenças..."
          searchFilter={(l, q) => (l.employee_name || '').toLowerCase().includes(q) || l.type.toLowerCase().includes(q)}
        />
      )}

      {/* Complete Employee Registration / Edit Modal */}
      <Modal
        open={empModal}
        onClose={() => setEmpModal(false)}
        title={editing ? `Editar Ficha: ${editing.full_name}` : 'Cadastrar Funcionário'}
        subtitle="Dossiê completo com identificação, documentação legal, contrato, dados bancários e anexos."
        size="xl"
        footer={
          <div className="w-full flex items-center justify-between gap-3">
            <span className="text-[11px] text-slate-400 hidden sm:inline">
              Campos com * são obrigatórios para o registo inicial.
            </span>
            <div className="flex items-center gap-2.5 ml-auto">
              <button type="button" onClick={() => setEmpModal(false)} className="hms-btn-secondary">
                Cancelar
              </button>
              <button type="submit" form="emp-form" disabled={saving} className="hms-btn-primary">
                {saving ? 'A guardar...' : 'Guardar Funcionário'}
              </button>
            </div>
          </div>
        }
      >
        <div className="space-y-5">
          {/* Modal Sub-navigation */}
          <div className="flex flex-wrap gap-5 border-b border-slate-200/80 dark:border-white/[0.08]">
            {modalTabs.map((mt) => {
              const Icon = mt.icon;
              const active = empModalTab === mt.id;
              return (
                <button
                  key={mt.id}
                  type="button"
                  onClick={() => setEmpModalTab(mt.id)}
                  className={`inline-flex items-center gap-1.5 pb-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap -mb-px ${
                    active
                      ? 'border-[#0A1628] dark:border-[#D1AC66] text-slate-900 dark:text-white font-semibold'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {mt.label}
                </button>
              );
            })}
          </div>

          <form id="emp-form" onSubmit={saveEmployee} className="space-y-5">
            {/* TAB 1: DADOS PESSOAIS & CONTACTOS */}
            {empModalTab === 'personal' && (
              <div className="space-y-5">
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 p-4 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-[#FAFAF8] dark:bg-[#080E1A]">
                  <StorageImage
                    src={empForm.photo_url}
                    alt="Fotografia"
                    className="w-16 h-16 rounded-full object-cover border border-slate-200 dark:border-white/10 shrink-0"
                    fallback={
                      <div className="w-16 h-16 rounded-full bg-slate-200/70 dark:bg-white/[0.06] flex items-center justify-center text-slate-400 shrink-0">
                        <User className="w-7 h-7" />
                      </div>
                    }
                  />
                  <div className="flex-1 w-full grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="hms-label">Fotografia (Carregar Ficheiro)</label>
                      <label className="hms-btn-secondary cursor-pointer w-full justify-center">
                        <Upload className="w-3.5 h-3.5" />
                        {uploadingPhoto ? 'A otimizar & enviar...' : 'Selecionar Foto (JPG/PNG/WebP)'}
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif"
                          className="hidden"
                          disabled={uploadingPhoto}
                          onChange={handlePhotoUpload}
                        />
                      </label>
                    </div>
                    <div>
                      <label className="hms-label">Ou URL da Fotografia</label>
                      <input
                        type="text"
                        placeholder="https://..."
                        value={isManagedStorageRef(empForm.photo_url) ? '' : empForm.photo_url}
                        onChange={(e) => setEmpForm({ ...empForm, photo_url: e.target.value })}
                        className="hms-input"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="sm:col-span-2">
                    <label className="hms-label">Nome Completo *</label>
                    <input
                      type="text"
                      required
                      value={empForm.full_name}
                      onChange={(e) => setEmpForm({ ...empForm, full_name: e.target.value })}
                      className="hms-input"
                      placeholder="Ex: António Manuel Sebastião"
                    />
                  </div>
                  <div>
                    <label className="hms-label">Código Mecanográfico</label>
                    <input
                      type="text"
                      value={empForm.employee_code}
                      onChange={(e) => setEmpForm({ ...empForm, employee_code: e.target.value })}
                      className="hms-input font-mono"
                      placeholder="Automático (ex: EMP-007)"
                    />
                  </div>
                  <div>
                    <label className="hms-label">Data de Nascimento</label>
                    <input
                      type="date"
                      value={empForm.birth_date}
                      onChange={(e) => setEmpForm({ ...empForm, birth_date: e.target.value })}
                      className="hms-input font-mono"
                    />
                  </div>
                  <div>
                    <label className="hms-label">Género</label>
                    <select value={empForm.gender} onChange={(e) => setEmpForm({ ...empForm, gender: e.target.value })} className="hms-input">
                      <option value="Masculino">Masculino</option>
                      <option value="Feminino">Feminino</option>
                      <option value="Outro">Outro</option>
                    </select>
                  </div>
                  <div>
                    <label className="hms-label">Estado Civil</label>
                    <select
                      value={empForm.marital_status}
                      onChange={(e) => setEmpForm({ ...empForm, marital_status: e.target.value })}
                      className="hms-input"
                    >
                      <option value="Solteiro(a)">Solteiro(a)</option>
                      <option value="Casado(a)">Casado(a)</option>
                      <option value="União de Facto">União de Facto</option>
                      <option value="Divorciado(a)">Divorciado(a)</option>
                      <option value="Viúvo(a)">Viúvo(a)</option>
                    </select>
                  </div>
                  <div>
                    <label className="hms-label">Nacionalidade</label>
                    <input
                      type="text"
                      value={empForm.nationality}
                      onChange={(e) => setEmpForm({ ...empForm, nationality: e.target.value })}
                      className="hms-input"
                    />
                  </div>
                  <div>
                    <label className="hms-label">Telefone Principal *</label>
                    <input
                      type="text"
                      required
                      value={empForm.phone}
                      onChange={(e) => setEmpForm({ ...empForm, phone: e.target.value })}
                      className="hms-input font-mono"
                    />
                  </div>
                  <div>
                    <label className="hms-label">Telefone Alternativo</label>
                    <input
                      type="text"
                      value={empForm.alt_phone}
                      onChange={(e) => setEmpForm({ ...empForm, alt_phone: e.target.value })}
                      className="hms-input font-mono"
                      placeholder="+244 ..."
                    />
                  </div>
                  <div>
                    <label className="hms-label">Email Corporativo / Pessoal</label>
                    <input
                      type="email"
                      value={empForm.email}
                      onChange={(e) => setEmpForm({ ...empForm, email: e.target.value })}
                      className="hms-input"
                    />
                  </div>
                  <div>
                    <label className="hms-label">Cidade / Província</label>
                    <input
                      type="text"
                      value={empForm.city}
                      onChange={(e) => setEmpForm({ ...empForm, city: e.target.value })}
                      className="hms-input"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="hms-label">Morada Completa</label>
                    <input
                      type="text"
                      value={empForm.address}
                      onChange={(e) => setEmpForm({ ...empForm, address: e.target.value })}
                      className="hms-input"
                      placeholder="Bairro, Rua, Nº da Casa / Município"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="hms-label">Contacto de Emergência (Nome e Parentesco)</label>
                    <input
                      type="text"
                      value={empForm.emergency_contact_name}
                      onChange={(e) => setEmpForm({ ...empForm, emergency_contact_name: e.target.value })}
                      className="hms-input"
                      placeholder="Ex: Maria Sebastião (Cônjuge)"
                    />
                  </div>
                  <div>
                    <label className="hms-label">Telefone de Emergência</label>
                    <input
                      type="text"
                      value={empForm.emergency_contact_phone}
                      onChange={(e) => setEmpForm({ ...empForm, emergency_contact_phone: e.target.value })}
                      className="hms-input font-mono"
                      placeholder="+244 ..."
                    />
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: DOCUMENTAÇÃO LEGAL & REGISTO */}
            {empModalTab === 'documents' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="hms-label">Tipo de Documento de Identificação</label>
                  <select
                    value={empForm.doc_type}
                    onChange={(e) => setEmpForm({ ...empForm, doc_type: e.target.value })}
                    className="hms-input"
                  >
                    <option value="BI">Bilhete de Identidade (BI)</option>
                    <option value="Passaporte">Passaporte</option>
                    <option value="Cartão de Residente">Cartão de Residente</option>
                    <option value="Outro">Outro Documento Oficial</option>
                  </select>
                </div>
                <div>
                  <label className="hms-label">Número do Documento (BI / Passaporte)</label>
                  <input
                    type="text"
                    value={empForm.doc_number}
                    onChange={(e) => setEmpForm({ ...empForm, doc_number: e.target.value })}
                    className="hms-input font-mono"
                    placeholder="Ex: 005481920LA041"
                  />
                </div>
                <div>
                  <label className="hms-label">Data de Emissão do Documento</label>
                  <input
                    type="date"
                    value={empForm.doc_issue_date}
                    onChange={(e) => setEmpForm({ ...empForm, doc_issue_date: e.target.value })}
                    className="hms-input font-mono"
                  />
                </div>
                <div>
                  <label className="hms-label">Data de Validade do Documento</label>
                  <input
                    type="date"
                    value={empForm.doc_expiry_date}
                    onChange={(e) => setEmpForm({ ...empForm, doc_expiry_date: e.target.value })}
                    className="hms-input font-mono"
                  />
                </div>
                <div>
                  <label className="hms-label">NIF (Número de Identificação Fiscal)</label>
                  <input
                    type="text"
                    value={empForm.nif}
                    onChange={(e) => setEmpForm({ ...empForm, nif: e.target.value })}
                    className="hms-input font-mono"
                    placeholder="Ex: 005481920LA041 ou 500..."
                  />
                </div>
                <div>
                  <label className="hms-label">Nº Segurança Social (INSS)</label>
                  <input
                    type="text"
                    value={empForm.inss_number}
                    onChange={(e) => setEmpForm({ ...empForm, inss_number: e.target.value })}
                    className="hms-input font-mono"
                    placeholder="Ex: INSS-AO-884101"
                  />
                </div>
                <div>
                  <label className="hms-label">Registo Criminal</label>
                  <select
                    value={empForm.criminal_record_status}
                    onChange={(e) => setEmpForm({ ...empForm, criminal_record_status: e.target.value })}
                    className="hms-input"
                  >
                    <option value="Válido">Entregue &amp; Válido</option>
                    <option value="Pendente">Pendente de Entrega</option>
                    <option value="Em Renovação">Em Renovação</option>
                    <option value="Não Aplicável">Não Aplicável</option>
                  </select>
                </div>
                <div>
                  <label className="hms-label">Validade Cartão de Sanidade / Aptidão</label>
                  <input
                    type="date"
                    value={empForm.health_card_expiry}
                    onChange={(e) => setEmpForm({ ...empForm, health_card_expiry: e.target.value })}
                    className="hms-input font-mono"
                  />
                </div>
              </div>
            )}

            {/* TAB 3: CONTRATO, CARGO & REMUNERAÇÃO */}
            {empModalTab === 'contract' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="hms-label">Departamento *</label>
                  <select
                    value={empForm.department}
                    onChange={(e) => setEmpForm({ ...empForm, department: e.target.value })}
                    className="hms-input"
                  >
                    {DEPARTMENTS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="hms-label">Cargo / Função *</label>
                  <input
                    type="text"
                    required
                    value={empForm.role_title}
                    onChange={(e) => setEmpForm({ ...empForm, role_title: e.target.value })}
                    className="hms-input"
                  />
                </div>
                <div>
                  <label className="hms-label">Tipo de Contrato</label>
                  <select
                    value={empForm.contract_type}
                    onChange={(e) => setEmpForm({ ...empForm, contract_type: e.target.value })}
                    className="hms-input"
                  >
                    <option value="Tempo Indeterminado">Tempo Indeterminado (Efetivo)</option>
                    <option value="Termo Certo">Termo Certo (A Prazo)</option>
                    <option value="Estágio">Estágio Profissional</option>
                    <option value="Prestação de Serviços">Prestação de Serviços</option>
                  </select>
                </div>
                <div>
                  <label className="hms-label">Estado do Colaborador</label>
                  <select
                    value={empForm.status}
                    onChange={(e) => setEmpForm({ ...empForm, status: e.target.value as Employee['status'] })}
                    className="hms-input"
                  >
                    <option value="Ativo">Ativo</option>
                    <option value="Férias">Férias</option>
                    <option value="Suspenso">Suspenso</option>
                    <option value="Inativo">Inativo</option>
                  </select>
                </div>
                <div>
                  <label className="hms-label">Data de Admissão</label>
                  <input
                    type="date"
                    value={empForm.hire_date}
                    onChange={(e) => setEmpForm({ ...empForm, hire_date: e.target.value })}
                    className="hms-input font-mono"
                  />
                </div>
                <div>
                  <label className="hms-label">Fim do Contrato (se a prazo)</label>
                  <input
                    type="date"
                    value={empForm.contract_end_date}
                    onChange={(e) => setEmpForm({ ...empForm, contract_end_date: e.target.value })}
                    className="hms-input font-mono"
                  />
                </div>
                <div>
                  <label className="hms-label">Turno</label>
                  <select value={empForm.shift} onChange={(e) => setEmpForm({ ...empForm, shift: e.target.value })} className="hms-input">
                    <option value="Manhã (06h-14h)">Manhã (06h-14h)</option>
                    <option value="Tarde (14h-22h)">Tarde (14h-22h)</option>
                    <option value="Noite (22h-06h)">Noite (22h-06h)</option>
                    <option value="Administrativo (08h-17h)">Administrativo (08h-17h)</option>
                  </select>
                </div>
                <div>
                  <label className="hms-label">Dias de Escala</label>
                  <input
                    type="text"
                    value={empForm.schedule_days}
                    onChange={(e) => setEmpForm({ ...empForm, schedule_days: e.target.value })}
                    className="hms-input"
                    placeholder="Ex: Seg - Sáb"
                  />
                </div>
                <div>
                  <label className="hms-label">Salário Base (AOA) *</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={empForm.salary}
                    onChange={(e) => setEmpForm({ ...empForm, salary: Number(e.target.value) })}
                    className="hms-input font-mono"
                  />
                </div>
                <div>
                  <label className="hms-label">Subsídios (Alimentação / Transporte - AOA)</label>
                  <input
                    type="number"
                    min={0}
                    value={empForm.allowances}
                    onChange={(e) => setEmpForm({ ...empForm, allowances: Number(e.target.value) })}
                    className="hms-input font-mono"
                  />
                </div>
                <div className="sm:col-span-2 p-3.5 rounded-lg bg-[#FAFAF8] dark:bg-[#080E1A] border border-slate-200/80 dark:border-white/[0.08] flex items-center justify-between">
                  <span className="text-xs text-slate-500">Total Mensal Bruto (Salário Base + Subsídios)</span>
                  <span className="font-mono text-base font-semibold text-slate-900 dark:text-white">
                    {formatCurrency(totalCompensation, settings)}
                  </span>
                </div>
                <div className="sm:col-span-2">
                  <label className="hms-label">Observações Gerais de RH</label>
                  <textarea
                    rows={2}
                    value={empForm.notes}
                    onChange={(e) => setEmpForm({ ...empForm, notes: e.target.value })}
                    className="hms-input"
                    placeholder="Notas sobre contrato, competências, idiomas ou restrições médicas..."
                  />
                </div>
              </div>
            )}

            {/* TAB 4: DADOS BANCÁRIOS */}
            {empModalTab === 'bank' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="hms-label">Forma de Pagamento Salarial</label>
                  <select
                    value={empForm.payment_preference}
                    onChange={(e) => setEmpForm({ ...empForm, payment_preference: e.target.value })}
                    className="hms-input"
                  >
                    <option value="Transferência Bancária">Transferência Bancária (IBAN)</option>
                    <option value="Multicaixa Express">Multicaixa Express</option>
                    <option value="Cheque">Cheque</option>
                    <option value="Numerário">Numerário</option>
                  </select>
                </div>
                <div>
                  <label className="hms-label">Instituição Bancária</label>
                  <select
                    value={customBankMode ? 'Outro' : empForm.bank_name || 'BAI'}
                    onChange={(e) =>
                      setEmpForm({
                        ...empForm,
                        bank_name: e.target.value === 'Outro' ? '' : e.target.value,
                      })
                    }
                    className="hms-input"
                  >
                    {BANKS.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>
                {customBankMode && (
                  <div className="sm:col-span-2">
                    <label className="hms-label">Nome do Banco</label>
                    <input
                      type="text"
                      value={empForm.bank_name}
                      onChange={(e) => setEmpForm({ ...empForm, bank_name: e.target.value })}
                      className="hms-input"
                      placeholder="Indique o nome do banco..."
                    />
                  </div>
                )}
                <div className="sm:col-span-2">
                  <label className="hms-label">Titular da Conta Bancária</label>
                  <input
                    type="text"
                    value={empForm.bank_account_holder}
                    onChange={(e) => setEmpForm({ ...empForm, bank_account_holder: e.target.value })}
                    className="hms-input"
                    placeholder={empForm.full_name || 'Nome exato do titular da conta'}
                  />
                </div>
                <div>
                  <label className="hms-label">Número de Conta Bancária</label>
                  <input
                    type="text"
                    value={empForm.bank_account_number}
                    onChange={(e) => setEmpForm({ ...empForm, bank_account_number: e.target.value })}
                    className="hms-input font-mono"
                    placeholder="Ex: 41209931001"
                  />
                </div>
                <div>
                  <label className="hms-label">IBAN</label>
                  <input
                    type="text"
                    value={empForm.iban}
                    onChange={(e) => setEmpForm({ ...empForm, iban: e.target.value.toUpperCase() })}
                    className="hms-input font-mono"
                    placeholder="AO06 0040 0000 0000 0000 0000 0"
                  />
                  <p className="mt-1 text-[11px] text-slate-400">
                    Para Angola, o IBAN começa por <span className="font-mono">AO06</span> seguido de 21 dígitos.
                  </p>
                </div>
              </div>
            )}

            {/* TAB 5: ANEXOS & DOCUMENTOS DIGITALIZADOS */}
            {empModalTab === 'attachments' && (
              <div className="space-y-5">
                <div className="p-4 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-[#FAFAF8] dark:bg-[#080E1A] space-y-3">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Adicionar Documento ao Dossiê do Colaborador
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="hms-label">Título do Documento</label>
                      <input
                        type="text"
                        value={draftDoc.title}
                        onChange={(e) => setDraftDoc({ ...draftDoc, title: e.target.value })}
                        className="hms-input"
                        placeholder="Ex: Cópia do BI, Contrato Assinado, Comprovativo IBAN..."
                      />
                    </div>
                    <div>
                      <label className="hms-label">Categoria</label>
                      <select
                        value={draftDoc.category}
                        onChange={(e) =>
                          setDraftDoc({ ...draftDoc, category: e.target.value as EmployeeDocumentCategory })
                        }
                        className="hms-input"
                      >
                        {DOC_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="hms-label">Nº do Documento / Ref.</label>
                      <input
                        type="text"
                        value={draftDoc.doc_number}
                        onChange={(e) => setDraftDoc({ ...draftDoc, doc_number: e.target.value })}
                        className="hms-input font-mono"
                      />
                    </div>
                    <div>
                      <label className="hms-label">Data de Emissão</label>
                      <input
                        type="date"
                        value={draftDoc.issue_date}
                        onChange={(e) => setDraftDoc({ ...draftDoc, issue_date: e.target.value })}
                        className="hms-input font-mono"
                      />
                    </div>
                    <div>
                      <label className="hms-label">Data de Validade</label>
                      <input
                        type="date"
                        value={draftDoc.expiry_date}
                        onChange={(e) => setDraftDoc({ ...draftDoc, expiry_date: e.target.value })}
                        className="hms-input font-mono"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="hms-label">Anexar Ficheiro (PDF / JPG / PNG / WebP até 10 MB) ou Link</label>
                      <div className="flex gap-2">
                        <label className="hms-btn-secondary cursor-pointer shrink-0">
                          <Upload className="w-3.5 h-3.5" />
                          {uploadingDoc ? 'A enviar...' : 'Anexar Ficheiro'}
                          <input
                            type="file"
                            accept="application/pdf,image/png,image/jpeg,image/webp"
                            className="hidden"
                            disabled={uploadingDoc}
                            onChange={handleDocFileUpload}
                          />
                        </label>
                        <input
                          type="text"
                          value={draftDoc.file_name || draftDoc.file_url}
                          onChange={(e) =>
                            setDraftDoc({ ...draftDoc, file_url: e.target.value, file_name: '' })
                          }
                          className="hms-input"
                          placeholder="Ou cole https://... do documento"
                        />
                      </div>
                    </div>
                    <div className="flex items-end">
                      <button type="button" onClick={addDraftDocument} className="hms-btn-primary w-full">
                        <Plus className="w-3.5 h-3.5" />
                        Adicionar Anexo
                      </button>
                    </div>
                  </div>
                </div>

                {empForm.documents.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-400 border border-dashed border-slate-200 dark:border-white/[0.08] rounded-xl">
                    Nenhum documento anexado até ao momento. Utilize o formulário acima para anexar BI, NIF, INSS, contrato ou comprovativo de IBAN.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200/80 dark:divide-white/[0.07] border border-slate-200/80 dark:border-white/[0.08] rounded-xl overflow-hidden">
                    {empForm.documents.map((doc) => {
                      const safeUrl = sanitizeDocumentUrl(doc.file_url);
                      return (
                        <div
                          key={doc.id}
                          className="flex items-center justify-between gap-4 px-4 py-3 bg-white dark:bg-[#0C1424]"
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <FileText className="w-4 h-4 text-[#B3883F] shrink-0 mt-0.5" />
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                {doc.title}
                              </p>
                              <p className="text-[11px] text-slate-500 truncate">
                                {doc.category}
                                {doc.doc_number ? ` · Ref: ${doc.doc_number}` : ''}
                                {doc.expiry_date ? ` · Validade: ${formatDatePT(doc.expiry_date)}` : ''}
                                {doc.file_name ? ` · ${doc.file_name}` : ''}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {safeUrl && (
                              isManagedStorageRef(safeUrl) ? (
                                <button
                                  type="button"
                                  onClick={() => void openStorageDocument(safeUrl, doc.file_name || undefined)}
                                  className="p-1.5 rounded text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                                  title="Abrir / Descarregar"
                                >
                                  <ExternalLink className="w-4 h-4" />
                                </button>
                              ) : (
                                <a
                                  href={safeUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  download={doc.file_name || undefined}
                                  className="p-1.5 rounded text-slate-500 hover:text-slate-900 dark:hover:text-white"
                                  title="Abrir / Descarregar"
                                >
                                  <ExternalLink className="w-4 h-4" />
                                </a>
                              )
                            )}
                            <button
                              type="button"
                              onClick={() => removeAttachedDocument(doc.id)}
                              className="p-1.5 rounded text-slate-400 hover:text-red-600"
                              title="Remover documento"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </form>
        </div>
      </Modal>

      {/* View Full Employee Dossier Modal */}
      <Modal
        open={Boolean(viewing)}
        onClose={() => setViewing(null)}
        title={viewing ? viewing.full_name : 'Ficha do Colaborador'}
        subtitle={
          viewing
            ? `${viewing.employee_code || `EMP-${String(viewing.id).padStart(3, '0')}`} · ${viewing.role_title} · ${viewing.department}`
            : undefined
        }
        size="xl"
        footer={
          <>
            <button type="button" onClick={() => setViewing(null)} className="hms-btn-secondary">
              Fechar
            </button>
            {viewing && onOpenUserAccess && (
              <button
                type="button"
                onClick={() => {
                  const empId = viewing.id;
                  setViewing(null);
                  onOpenUserAccess(empId);
                }}
                className="hms-btn-secondary"
              >
                <KeyRound className="w-3.5 h-3.5 text-[#B3883F]" />
                {viewing.user_id ? 'Gerir Acesso' : 'Atribuir Função & Acesso'}
              </button>
            )}
            {viewing && canEdit && (
              <button
                type="button"
                onClick={() => {
                  const target = viewing;
                  setViewing(null);
                  openEdit(target);
                }}
                className="hms-btn-primary"
              >
                <Pencil className="w-3.5 h-3.5" />
                Editar Ficha Completa
              </button>
            )}
          </>
        }
      >
        {viewing && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Identificação & Contactos */}
              <div className="p-4 rounded-xl border border-slate-200/80 dark:border-white/[0.08] space-y-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#B3883F]">
                  Dados Pessoais &amp; Contactos
                </p>
                <div className="grid grid-cols-2 gap-y-2 text-xs">
                  <span className="text-slate-400">Nascimento / Género</span>
                  <span className="text-slate-800 dark:text-slate-200 font-mono">
                    {viewing.birth_date ? formatDatePT(viewing.birth_date) : '—'} · {viewing.gender || '—'}
                  </span>
                  <span className="text-slate-400">Estado Civil / Nac.</span>
                  <span className="text-slate-800 dark:text-slate-200">
                    {viewing.marital_status || '—'} · {viewing.nationality || 'Angolana'}
                  </span>
                  <span className="text-slate-400">Telefone</span>
                  <span className="text-slate-800 dark:text-slate-200 font-mono">
                    {viewing.phone} {viewing.alt_phone ? `/ ${viewing.alt_phone}` : ''}
                  </span>
                  <span className="text-slate-400">Email</span>
                  <span className="text-slate-800 dark:text-slate-200 truncate">{viewing.email || '—'}</span>
                  <span className="text-slate-400">Morada</span>
                  <span className="text-slate-800 dark:text-slate-200">
                    {viewing.address ? `${viewing.address}, ${viewing.city || 'Luanda'}` : viewing.city || '—'}
                  </span>
                  <span className="text-slate-400">Emergência</span>
                  <span className="text-slate-800 dark:text-slate-200">
                    {viewing.emergency_contact_name || '—'}{' '}
                    {viewing.emergency_contact_phone ? `(${viewing.emergency_contact_phone})` : ''}
                  </span>
                </div>
              </div>

              {/* Documentação Legal */}
              <div className="p-4 rounded-xl border border-slate-200/80 dark:border-white/[0.08] space-y-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#B3883F]">
                  Documentação Oficial &amp; Registos
                </p>
                <div className="grid grid-cols-2 gap-y-2 text-xs">
                  <span className="text-slate-400">{viewing.doc_type || 'BI'}</span>
                  <span className="text-slate-800 dark:text-slate-200 font-mono">{viewing.doc_number || '—'}</span>
                  <span className="text-slate-400">Emissão / Validade</span>
                  <span className="text-slate-800 dark:text-slate-200 font-mono">
                    {viewing.doc_issue_date ? formatDatePT(viewing.doc_issue_date) : '—'} →{' '}
                    {viewing.doc_expiry_date ? formatDatePT(viewing.doc_expiry_date) : '—'}
                  </span>
                  <span className="text-slate-400">NIF</span>
                  <span className="text-slate-800 dark:text-slate-200 font-mono">{viewing.nif || '—'}</span>
                  <span className="text-slate-400">Nº INSS</span>
                  <span className="text-slate-800 dark:text-slate-200 font-mono">{viewing.inss_number || '—'}</span>
                  <span className="text-slate-400">Registo Criminal</span>
                  <span className="text-slate-800 dark:text-slate-200">{viewing.criminal_record_status || '—'}</span>
                  <span className="text-slate-400">Cartão de Sanidade</span>
                  <span className="text-slate-800 dark:text-slate-200 font-mono">
                    {viewing.health_card_expiry ? formatDatePT(viewing.health_card_expiry) : '—'}
                  </span>
                </div>
              </div>

              {/* Contrato & Remuneração */}
              <div className="p-4 rounded-xl border border-slate-200/80 dark:border-white/[0.08] space-y-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#B3883F]">
                  Contrato &amp; Remuneração
                </p>
                <div className="grid grid-cols-2 gap-y-2 text-xs">
                  <span className="text-slate-400">Contrato / Estado</span>
                  <span className="text-slate-800 dark:text-slate-200">
                    {viewing.contract_type || 'Tempo Indeterminado'} · {viewing.status}
                  </span>
                  <span className="text-slate-400">Admissão</span>
                  <span className="text-slate-800 dark:text-slate-200 font-mono">
                    {formatDatePT(viewing.hire_date)}
                    {viewing.contract_end_date ? ` → ${formatDatePT(viewing.contract_end_date)}` : ''}
                  </span>
                  <span className="text-slate-400">Turno &amp; Escala</span>
                  <span className="text-slate-800 dark:text-slate-200">
                    {viewing.shift} ({viewing.schedule_days})
                  </span>
                  <span className="text-slate-400">Salário Base</span>
                  <span className="text-slate-800 dark:text-slate-200 font-mono font-semibold">
                    {formatCurrency(viewing.salary, settings)}
                  </span>
                  <span className="text-slate-400">Subsídios</span>
                  <span className="text-slate-800 dark:text-slate-200 font-mono">
                    {formatCurrency(Number(viewing.allowances || 0), settings)}
                  </span>
                  <span className="text-slate-400">Total Mensal</span>
                  <span className="text-slate-900 dark:text-white font-mono font-semibold">
                    {formatCurrency(viewing.salary + Number(viewing.allowances || 0), settings)}
                  </span>
                </div>
              </div>

              {/* Dados Bancários */}
              <div className="p-4 rounded-xl border border-slate-200/80 dark:border-white/[0.08] space-y-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#B3883F]">
                  Dados Bancários
                </p>
                <div className="grid grid-cols-2 gap-y-2 text-xs">
                  <span className="text-slate-400">Pagamento</span>
                  <span className="text-slate-800 dark:text-slate-200">{viewing.payment_preference || '—'}</span>
                  <span className="text-slate-400">Banco</span>
                  <span className="text-slate-800 dark:text-slate-200 font-medium">{viewing.bank_name || '—'}</span>
                  <span className="text-slate-400">Titular</span>
                  <span className="text-slate-800 dark:text-slate-200">{viewing.bank_account_holder || '—'}</span>
                  <span className="text-slate-400">Nº de Conta</span>
                  <span className="text-slate-800 dark:text-slate-200 font-mono">
                    {viewing.bank_account_number || '—'}
                  </span>
                  <span className="text-slate-400">IBAN</span>
                  <span className="text-slate-900 dark:text-white font-mono break-all">{viewing.iban || '—'}</span>
                </div>
              </div>
            </div>

            {/* Anexos */}
            <div className="p-4 rounded-xl border border-slate-200/80 dark:border-white/[0.08] space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#B3883F]">
                  Documentos Digitalizados &amp; Anexos ({viewing.documents?.length || 0})
                </p>
              </div>
              {!viewing.documents || viewing.documents.length === 0 ? (
                <p className="text-xs text-slate-400">Sem anexos registados para este colaborador.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {viewing.documents.map((doc) => {
                    const safeUrl = sanitizeDocumentUrl(doc.file_url);
                    return (
                      <div
                        key={doc.id}
                        className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg bg-[#FAFAF8] dark:bg-[#080E1A] border border-slate-200/70 dark:border-white/[0.06]"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{doc.title}</p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {doc.category}
                            {doc.doc_number ? ` · ${doc.doc_number}` : ''}
                            {doc.expiry_date ? ` · Val.: ${formatDatePT(doc.expiry_date)}` : ''}
                          </p>
                        </div>
                        {safeUrl && (
                          isManagedStorageRef(safeUrl) ? (
                            <button
                              type="button"
                              onClick={() => void openStorageDocument(safeUrl, doc.file_name || undefined)}
                              className="hms-btn-secondary px-2.5 py-1 text-[11px] cursor-pointer"
                            >
                              <ExternalLink className="w-3 h-3" />
                              Abrir
                            </button>
                          ) : (
                            <a
                              href={safeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              download={doc.file_name || undefined}
                              className="hms-btn-secondary px-2.5 py-1 text-[11px]"
                            >
                              <ExternalLink className="w-3 h-3" />
                              Abrir
                            </a>
                          )
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              {viewing.notes && (
                <div className="pt-2 border-t border-slate-200/70 dark:border-white/[0.06] text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-semibold">Notas:</span> {viewing.notes}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={attModal}
        onClose={() => setAttModal(false)}
        title="Registar Assiduidade"
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setAttModal(false)} className="hms-btn-secondary">
              Cancelar
            </button>
            <button type="submit" form="att-form" disabled={saving || employees.length === 0} className="hms-btn-primary">
              Guardar
            </button>
          </>
        }
      >
        <form id="att-form" onSubmit={saveAttendance} className="space-y-3">
          <select
            value={attForm.employee_id}
            onChange={(e) => setAttForm({ ...attForm, employee_id: Number(e.target.value) })}
            className="hms-input"
          >
            {employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.full_name} ({e.department})
              </option>
            ))}
          </select>
          <input
            type="date"
            value={attForm.date}
            onChange={(e) => setAttForm({ ...attForm, date: e.target.value })}
            className="hms-input font-mono"
          />
          <select
            value={attForm.status}
            onChange={(e) => setAttForm({ ...attForm, status: e.target.value as AttendanceRecord['status'] })}
            className="hms-input"
          >
            <option value="Presente">Presente</option>
            <option value="Atraso">Atraso</option>
            <option value="Falta">Falta</option>
            <option value="Folga">Folga</option>
          </select>
          <div className="grid grid-cols-2 gap-2">
            <input
              type="time"
              value={attForm.check_in_time}
              onChange={(e) => setAttForm({ ...attForm, check_in_time: e.target.value })}
              className="hms-input font-mono"
            />
            <input
              type="time"
              value={attForm.check_out_time}
              onChange={(e) => setAttForm({ ...attForm, check_out_time: e.target.value })}
              className="hms-input font-mono"
            />
          </div>
          <input
            type="text"
            placeholder="Observações"
            value={attForm.notes}
            onChange={(e) => setAttForm({ ...attForm, notes: e.target.value })}
            className="hms-input"
          />
        </form>
      </Modal>

      <Modal
        open={leaveModal}
        onClose={() => setLeaveModal(false)}
        title="Gerir Férias ou Licença"
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setLeaveModal(false)} className="hms-btn-secondary">
              Cancelar
            </button>
            <button type="submit" form="leave-form" disabled={saving || employees.length === 0} className="hms-btn-primary">
              Guardar
            </button>
          </>
        }
      >
        <form id="leave-form" onSubmit={saveLeave} className="space-y-3">
          <select
            value={leaveForm.employee_id}
            onChange={(e) => setLeaveForm({ ...leaveForm, employee_id: Number(e.target.value) })}
            className="hms-input"
          >
            {employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.full_name}
              </option>
            ))}
          </select>
          <select
            value={leaveForm.type}
            onChange={(e) => setLeaveForm({ ...leaveForm, type: e.target.value as LeaveRecord['type'] })}
            className="hms-input"
          >
            <option value="Férias">Férias</option>
            <option value="Licença Médica">Licença Médica</option>
            <option value="Licença Pessoal">Licença Pessoal</option>
          </select>
          <div className="grid grid-cols-2 gap-2">
            <input
              type="date"
              value={leaveForm.start_date}
              onChange={(e) => setLeaveForm({ ...leaveForm, start_date: e.target.value })}
              className="hms-input font-mono"
            />
            <input
              type="date"
              value={leaveForm.end_date}
              onChange={(e) => setLeaveForm({ ...leaveForm, end_date: e.target.value })}
              className="hms-input font-mono"
            />
          </div>
          <input
            type="text"
            placeholder="Notas"
            value={leaveForm.notes}
            onChange={(e) => setLeaveForm({ ...leaveForm, notes: e.target.value })}
            className="hms-input"
          />
        </form>
      </Modal>

      <ConfirmDialog
        open={payrollConfirm}
        title="Processar Folha Salarial"
        message="Confirma o lançamento da folha salarial (salário base + subsídios) de todos os colaboradores ativos nas despesas financeiras do mês atual?"
        confirmLabel="Lançar Salários"
        danger={false}
        loading={saving}
        onConfirm={processPayroll}
        onCancel={() => setPayrollConfirm(false)}
      />
    </div>
  );
};
