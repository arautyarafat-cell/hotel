import React, { useEffect, useState } from 'react';
import {
  Briefcase,
  IdCard,
  KeyRound,
  ShieldCheck,
  Trash2,
  Upload,
  User,
} from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import { formatDatePT, formatDateTimePT, sanitizeImageUrl } from '../lib/format';
import { isManagedStorageRef, uploadMediaFile } from '../lib/storageClient';
import type { AuthUser, UserPermissions } from '../types/hms';
import { Modal } from './ui/Modal';
import { StorageImage } from './ui/StorageImage';

export type ProfileModalTab = 'personal' | 'identity' | 'work' | 'security';

interface UserProfileModalProps {
  open: boolean;
  initialTab?: ProfileModalTab;
  user: AuthUser;
  onClose: () => void;
  onUpdated: (user: AuthUser) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

const PERM_LABELS: Array<{ key: keyof UserPermissions; label: string }> = [
  { key: 'view', label: 'Visualizar' },
  { key: 'create', label: 'Criar' },
  { key: 'edit', label: 'Editar' },
  { key: 'delete', label: 'Eliminar' },
  { key: 'reports', label: 'Relatórios' },
  { key: 'finance', label: 'Finanças' },
  { key: 'users', label: 'Utilizadores' },
  { key: 'settings', label: 'Configurações' },
];

export const UserProfileModal: React.FC<UserProfileModalProps> = ({
  open,
  initialTab = 'personal',
  user,
  onClose,
  onUpdated,
  onNotify,
}) => {
  const [tab, setTab] = useState<ProfileModalTab>(initialTab);
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  const [form, setForm] = useState({
    full_name: '',
    email: '',
    avatar_url: '',
    phone: '',
    alt_phone: '',
    birth_date: '',
    gender: '',
    nationality: 'Angolana',
    doc_type: 'BI',
    doc_number: '',
    nif: '',
    address: '',
    city: 'Luanda',
    department: '',
    job_title: '',
    emergency_contact_name: '',
    emergency_contact_phone: '',
    bio: '',
  });

  const [pwForm, setPwForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setForm({
      full_name: user.full_name || '',
      email: user.email || '',
      avatar_url: user.avatar_url || '',
      phone: user.phone || '',
      alt_phone: user.alt_phone || '',
      birth_date: user.birth_date || '',
      gender: user.gender || '',
      nationality: user.nationality || 'Angolana',
      doc_type: user.doc_type || 'BI',
      doc_number: user.doc_number || '',
      nif: user.nif || '',
      address: user.address || '',
      city: user.city || 'Luanda',
      department: user.department || user.employee_department || '',
      job_title: user.job_title || user.employee_role_title || '',
      emergency_contact_name: user.emergency_contact_name || '',
      emergency_contact_phone: user.emergency_contact_phone || '',
      bio: user.bio || '',
    });
    setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
  }, [open, initialTab, user]);

  const handleAvatarUpload = async (ev: React.ChangeEvent<HTMLInputElement>) => {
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
    setUploadingAvatar(true);
    try {
      const uploaded = await uploadMediaFile(file, 'avatars');
      setForm((prev) => ({ ...prev, avatar_url: uploaded.ref }));
      onNotify('success', `Foto de perfil carregada (${Math.round(uploaded.sizeBytes / 1024)} KB). Guarde o perfil para confirmar.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao carregar fotografia.');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.full_name.trim() || !form.email.trim()) {
      setTab('personal');
      onNotify('error', 'Nome completo e e-mail de acesso são obrigatórios.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch<{ user: AuthUser }>('/api/auth/profile', {
        method: 'PUT',
        body: JSON.stringify(form),
      });
      onUpdated(res.user);
      onNotify('success', 'Perfil atualizado com sucesso.');
      onClose();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao atualizar perfil.');
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwForm.newPassword.length < 6) {
      onNotify('error', 'A nova palavra-passe deve ter pelo menos 6 caracteres.');
      return;
    }
    if (pwForm.newPassword !== pwForm.confirmPassword) {
      onNotify('error', 'A confirmação da nova palavra-passe não coincide.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch<{ message: string; token?: string }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: pwForm.currentPassword,
          newPassword: pwForm.newPassword,
        }),
      });
      if (res.token) {
        setAuthToken(res.token);
      }
      setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      onNotify('success', 'Palavra-passe atualizada com sucesso.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao alterar palavra-passe.');
    } finally {
      setSaving(false);
    }
  };

  const initials =
    (form.full_name || user.full_name)
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || 'U';

  const tabs: Array<{ id: ProfileModalTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'personal', label: 'Dados Pessoais & Foto', icon: User },
    { id: 'identity', label: 'Identificação & Morada', icon: IdCard },
    { id: 'work', label: 'Função & Emergência', icon: Briefcase },
    { id: 'security', label: 'Alterar Senha', icon: KeyRound },
  ];

  const activePermissions = PERM_LABELS.filter(
    (p) => user.role === 'Superadministrador' || Boolean(user.permissions[p.key]),
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="O Meu Perfil"
      subtitle="Atualize os seus dados pessoais, contactos, identificação, foto e credenciais de acesso."
      size="lg"
      footer={
        tab === 'security' ? (
          <>
            <button type="button" onClick={onClose} className="hms-btn-secondary">
              Fechar
            </button>
            <button type="submit" form="user-password-form" disabled={saving} className="hms-btn-primary">
              {saving ? 'A atualizar...' : 'Atualizar Palavra-passe'}
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={onClose} className="hms-btn-secondary">
              Cancelar
            </button>
            <button type="submit" form="user-profile-form" disabled={saving} className="hms-btn-primary">
              {saving ? 'A guardar...' : 'Guardar Perfil'}
            </button>
          </>
        )
      }
    >
      <div className="space-y-5">
        {/* Profile Header Summary */}
        <div className="p-4 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-[#FAFAF8] dark:bg-[#080E1A] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <StorageImage
              src={sanitizeImageUrl(form.avatar_url)}
              alt={user.full_name}
              className="w-14 h-14 rounded-full object-cover border border-slate-200 dark:border-white/15 shrink-0"
              fallback={
                <div className="w-14 h-14 rounded-full border border-[#D1AC66]/45 bg-[#102038] text-[#D1AC66] flex items-center justify-center text-base font-semibold shrink-0">
                  {initials}
                </div>
              }
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold text-slate-900 dark:text-white truncate">{form.full_name || user.full_name}</p>
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#B3883F]/15 text-[#B3883F] dark:text-[#D1AC66]">
                  {user.role}
                </span>
                {user.employee_id && (
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
                    RH {user.employee_code || `#${user.employee_id}`}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">{form.email || user.email}</p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Último acesso: {user.last_login ? formatDateTimePT(user.last_login) : 'Sessão atual'}
              </p>
            </div>
          </div>
        </div>

        {/* Sub-tabs */}
        <div className="flex flex-wrap gap-5 border-b border-slate-200/80 dark:border-white/[0.08]">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 pb-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap -mb-px ${
                  active
                    ? 'border-[#0A1628] dark:border-[#D1AC66] text-slate-900 dark:text-white font-semibold'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {tab !== 'security' ? (
          <form id="user-profile-form" onSubmit={handleSaveProfile} className="space-y-4">
            {tab === 'personal' && (
              <div className="space-y-4">
                {/* Avatar Upload */}
                <div className="p-3.5 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-[#FAFAF8] dark:bg-[#080E1A] grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                  <div className="sm:col-span-5">
                    <label className="hms-label">Fotografia de Perfil</label>
                    <label className="hms-btn-secondary cursor-pointer w-full justify-center">
                      <Upload className="w-3.5 h-3.5" />
                      {uploadingAvatar ? 'A carregar...' : 'Carregar Foto (JPG/PNG/WebP)'}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        className="hidden"
                        disabled={uploadingAvatar}
                        onChange={handleAvatarUpload}
                      />
                    </label>
                  </div>
                  <div className="sm:col-span-5">
                    <label className="hms-label">Ou URL da Fotografia</label>
                    <input
                      type="text"
                      placeholder="https://..."
                      value={isManagedStorageRef(form.avatar_url) ? '' : form.avatar_url}
                      onChange={(e) => setForm({ ...form, avatar_url: e.target.value })}
                      className="hms-input"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, avatar_url: '' })}
                      disabled={!form.avatar_url}
                      className="hms-btn-secondary w-full justify-center text-red-600 dark:text-red-400 disabled:opacity-40"
                      title="Remover fotografia"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remover
                    </button>
                  </div>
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
                      className="hms-input"
                    />
                  </div>
                  <div>
                    <label className="hms-label">Telefone Principal</label>
                    <input
                      type="text"
                      placeholder="+244 9..."
                      value={form.phone}
                      onChange={(e) => setForm({ ...form, phone: e.target.value })}
                      className="hms-input font-mono"
                    />
                  </div>
                  <div>
                    <label className="hms-label">Telefone Alternativo / WhatsApp</label>
                    <input
                      type="text"
                      placeholder="+244 9..."
                      value={form.alt_phone}
                      onChange={(e) => setForm({ ...form, alt_phone: e.target.value })}
                      className="hms-input font-mono"
                    />
                  </div>
                  <div>
                    <label className="hms-label">Data de Nascimento</label>
                    <input
                      type="date"
                      value={form.birth_date}
                      onChange={(e) => setForm({ ...form, birth_date: e.target.value })}
                      className="hms-input font-mono"
                    />
                  </div>
                  <div>
                    <label className="hms-label">Género</label>
                    <select
                      value={form.gender}
                      onChange={(e) => setForm({ ...form, gender: e.target.value })}
                      className="hms-input"
                    >
                      <option value="">Selecionar...</option>
                      <option value="Masculino">Masculino</option>
                      <option value="Feminino">Feminino</option>
                      <option value="Outro">Outro</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="hms-label">Nacionalidade</label>
                    <input
                      type="text"
                      value={form.nationality}
                      onChange={(e) => setForm({ ...form, nationality: e.target.value })}
                      className="hms-input"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="hms-label">Notas / Biografia Profissional</label>
                    <textarea
                      rows={2}
                      value={form.bio}
                      onChange={(e) => setForm({ ...form, bio: e.target.value })}
                      placeholder="Informações adicionais sobre o seu perfil ou horário..."
                      className="hms-input min-h-[68px] py-2"
                    />
                  </div>
                </div>
              </div>
            )}

            {tab === 'identity' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="hms-label">Tipo de Documento</label>
                  <select
                    value={form.doc_type}
                    onChange={(e) => setForm({ ...form, doc_type: e.target.value })}
                    className="hms-input"
                  >
                    <option value="BI">Bilhete de Identidade (BI)</option>
                    <option value="Passaporte">Passaporte</option>
                    <option value="Cartão de Residente">Cartão de Residente</option>
                    <option value="Outro">Outro</option>
                  </select>
                </div>
                <div>
                  <label className="hms-label">Número do Documento</label>
                  <input
                    type="text"
                    value={form.doc_number}
                    onChange={(e) => setForm({ ...form, doc_number: e.target.value })}
                    placeholder="Ex: 005481920LA041"
                    className="hms-input font-mono"
                  />
                </div>
                <div>
                  <label className="hms-label">NIF (Número de Identificação Fiscal)</label>
                  <input
                    type="text"
                    value={form.nif}
                    onChange={(e) => setForm({ ...form, nif: e.target.value })}
                    placeholder="Ex: 005481920LA041"
                    className="hms-input font-mono"
                  />
                </div>
                <div>
                  <label className="hms-label">Cidade / Província</label>
                  <input
                    type="text"
                    value={form.city}
                    onChange={(e) => setForm({ ...form, city: e.target.value })}
                    className="hms-input"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="hms-label">Morada Completa</label>
                  <input
                    type="text"
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    placeholder="Bairro, Rua, Nº da Casa / Município"
                    className="hms-input"
                  />
                </div>
              </div>
            )}

            {tab === 'work' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="hms-label">Departamento</label>
                    <input
                      type="text"
                      value={form.department}
                      onChange={(e) => setForm({ ...form, department: e.target.value })}
                      disabled={Boolean(user.employee_id)}
                      placeholder="Ex: Receção, Administração..."
                      className="hms-input disabled:opacity-65"
                    />
                  </div>
                  <div>
                    <label className="hms-label">Cargo / Função</label>
                    <input
                      type="text"
                      value={form.job_title}
                      onChange={(e) => setForm({ ...form, job_title: e.target.value })}
                      disabled={Boolean(user.employee_id)}
                      placeholder="Ex: Chefe de Receção"
                      className="hms-input disabled:opacity-65"
                    />
                  </div>
                  <div>
                    <label className="hms-label">Contacto de Emergência (Nome e Parentesco)</label>
                    <input
                      type="text"
                      value={form.emergency_contact_name}
                      onChange={(e) => setForm({ ...form, emergency_contact_name: e.target.value })}
                      placeholder="Ex: Maria Sebastião (Cônjuge)"
                      className="hms-input"
                    />
                  </div>
                  <div>
                    <label className="hms-label">Telefone de Emergência</label>
                    <input
                      type="text"
                      value={form.emergency_contact_phone}
                      onChange={(e) => setForm({ ...form, emergency_contact_phone: e.target.value })}
                      placeholder="+244 9..."
                      className="hms-input font-mono"
                    />
                  </div>
                </div>

                {user.employee_id && (
                  <div className="p-4 rounded-xl border border-emerald-200/80 dark:border-emerald-500/20 bg-emerald-50/60 dark:bg-emerald-950/20 space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-emerald-700 dark:text-emerald-400">
                      Vínculo com Recursos Humanos
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                      <div>
                        <span className="text-slate-400 block">Código</span>
                        <span className="font-mono font-semibold text-slate-900 dark:text-white">
                          {user.employee_code || `#${user.employee_id}`}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Estado RH</span>
                        <span className="font-medium text-slate-900 dark:text-white">{user.employee_status || 'Ativo'}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Turno</span>
                        <span className="text-slate-800 dark:text-slate-200">{user.employee_shift || '—'}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Admissão</span>
                        <span className="font-mono text-slate-800 dark:text-slate-200">
                          {user.employee_hire_date ? formatDatePT(user.employee_hire_date) : '—'}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                <div className="p-4 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-[#FAFAF8] dark:bg-[#080E1A] space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                    <ShieldCheck className="w-4 h-4 text-[#B3883F] dark:text-[#D1AC66]" />
                    Perfil de Acesso: {user.role}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {activePermissions.map((p) => (
                      <span
                        key={p.key}
                        className="text-[11px] px-2 py-0.5 rounded-md bg-white dark:bg-[#0C1424] border border-slate-200/80 dark:border-white/[0.08] text-slate-600 dark:text-slate-300"
                      >
                        {p.label}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </form>
        ) : (
          <form id="user-password-form" onSubmit={handleChangePassword} className="space-y-4">
            <div className="p-4 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-[#FAFAF8] dark:bg-[#080E1A] text-xs text-slate-600 dark:text-slate-300 space-y-1">
              <p className="font-semibold text-slate-900 dark:text-white">Alterar Senha</p>
              <p>
                Ao alterar a palavra-passe, todas as sessões anteriores são invalidadas por segurança e a sua sessão atual é renovada automaticamente.
              </p>
            </div>
            <div>
              <label className="hms-label">Palavra-passe Atual *</label>
              <input
                type="password"
                required
                value={pwForm.currentPassword}
                onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })}
                className="hms-input"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="hms-label">Nova Palavra-passe (mín. 6 caracteres) *</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={pwForm.newPassword}
                  onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })}
                  className="hms-input"
                />
              </div>
              <div>
                <label className="hms-label">Confirmar Nova Palavra-passe *</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={pwForm.confirmPassword}
                  onChange={(e) => setPwForm({ ...pwForm, confirmPassword: e.target.value })}
                  className="hms-input"
                />
              </div>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
};
