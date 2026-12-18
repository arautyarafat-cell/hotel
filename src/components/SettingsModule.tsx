import React, { useEffect, useState } from 'react';
import { Database, Download, ImagePlus, Pencil, RotateCcw, Save, ShieldCheck, Trash2, X } from 'lucide-react';
import { apiFetch, getAuthToken } from '../lib/api';
import { formatDateTimePT, sanitizeImageUrl } from '../lib/format';
import { uploadMediaFile } from '../lib/storageClient';
import type { BackupRecord, HotelSettings, RoomCategory } from '../types/hms';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { StorageImage } from './ui/StorageImage';

interface SettingsModuleProps {
  settings: HotelSettings;
  onUpdated: (s: HotelSettings) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export const SettingsModule: React.FC<SettingsModuleProps> = ({ settings, onUpdated, onNotify }) => {
  const [form, setForm] = useState<HotelSettings>(settings);
  const [methodsText, setMethodsText] = useState(settings.payment_methods.join(', '));
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [categories, setCategories] = useState<RoomCategory[]>([]);
  const [editingCat, setEditingCat] = useState<RoomCategory | null>(null);
  const [newCat, setNewCat] = useState({
    name: '',
    base_price: 75000,
    max_capacity: 2,
    default_beds: 1,
    area_sqm: 28,
    bed_type: 'Cama Queen',
    description: '',
    amenitiesText: 'Wi-Fi Fibra, Ar Condicionado, TV 4K',
    includedServicesText: 'Pequeno-almoço incluído, Limpeza diária',
  });
  const [restoreTarget, setRestoreTarget] = useState<BackupRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [newPhoto, setNewPhoto] = useState({ title: '', url: '' });
  const [uploadingGalleryPhoto, setUploadingGalleryPhoto] = useState(false);
  const [newService, setNewService] = useState({ name: '', description: '', included: false });

  const handleGalleryPhotoUpload = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    setUploadingGalleryPhoto(true);
    try {
      const uploaded = await uploadMediaFile(file, 'facilities');
      const nextPhotos = [
        ...(form.hotel_photos || []),
        { title: newPhoto.title.trim() || file.name.replace(/\.[^.]+$/, ''), url: uploaded.ref },
      ];
      setForm((prev) => ({ ...prev, hotel_photos: nextPhotos }));
      setNewPhoto({ title: '', url: '' });
      onNotify('success', 'Fotografia adicionada à galeria. Clique em "Guardar Configurações" para publicar.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao carregar fotografia.');
    } finally {
      setUploadingGalleryPhoto(false);
    }
  };

  const handleLogoUpload = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    setUploadingLogo(true);
    try {
      const uploaded = await uploadMediaFile(file, 'logos');
      setForm((prev) => ({ ...prev, logo_url: uploaded.ref }));
      onNotify('success', `Logótipo carregado (${Math.round(uploaded.sizeBytes / 1024)} KB). Guarde as configurações para aplicar.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao carregar logótipo.');
    } finally {
      setUploadingLogo(false);
    }
  };

  const loadExtras = async () => {
    try {
      const [bkRes, catRes] = await Promise.all([
        apiFetch<{ backups: BackupRecord[] }>('/api/backups'),
        apiFetch<{ categories: RoomCategory[] }>('/api/room-categories'),
      ]);
      setBackups(bkRes.backups);
      setCategories(catRes.categories);
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erro ao carregar backups.');
    }
  };

  useEffect(() => {
    setForm(settings);
    setMethodsText(settings.payment_methods.join(', '));
    loadExtras();
  }, [settings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        payment_methods: methodsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      };
      await apiFetch('/api/settings', { method: 'PUT', body: JSON.stringify(payload) });
      onUpdated(payload);
      onNotify('success', 'Configurações do hotel guardadas com sucesso.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao guardar configurações.');
    } finally {
      setSaving(false);
    }
  };

  const createBackup = async () => {
    setSaving(true);
    try {
      await apiFetch('/api/backups', { method: 'POST' });
      onNotify('success', 'Cópia de segurança criada na base de dados.');
      await loadExtras();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao criar backup.');
    } finally {
      setSaving(false);
    }
  };

  const downloadBackup = async (b: BackupRecord) => {
    try {
      const token = getAuthToken();
      const res = await fetch(`/api/backups/${b.id}/download`, {
        credentials: 'same-origin',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('Falha ao transferir backup.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = b.filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao transferir.');
    }
  };

  const handleRestore = async () => {
    if (!restoreTarget) return;
    setSaving(true);
    try {
      await apiFetch(`/api/backups/${restoreTarget.id}/restore`, { method: 'POST' });
      onNotify('success', `Dados restaurados de ${restoreTarget.filename}.`);
      setRestoreTarget(null);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao restaurar.');
    } finally {
      setSaving(false);
    }
  };

  const addCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCat.name.trim()) return;
    try {
      const payload = {
        name: newCat.name,
        base_price: newCat.base_price,
        max_capacity: newCat.max_capacity,
        default_beds: newCat.default_beds,
        area_sqm: newCat.area_sqm,
        bed_type: newCat.bed_type,
        description: newCat.description,
        amenities: newCat.amenitiesText.split(',').map((s) => s.trim()).filter(Boolean),
        included_services: newCat.includedServicesText.split(',').map((s) => s.trim()).filter(Boolean),
      };
      if (editingCat) {
        await apiFetch(`/api/room-categories/${editingCat.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        onNotify('success', `Categoria "${newCat.name}" atualizada.`);
        setEditingCat(null);
      } else {
        await apiFetch('/api/room-categories', { method: 'POST', body: JSON.stringify(payload) });
        onNotify('success', `Categoria "${newCat.name}" adicionada.`);
      }
      setNewCat({
        name: '',
        base_price: 75000,
        max_capacity: 2,
        default_beds: 1,
        area_sqm: 28,
        bed_type: 'Cama Queen',
        description: '',
        amenitiesText: 'Wi-Fi Fibra, Ar Condicionado, TV 4K',
        includedServicesText: 'Pequeno-almoço incluído, Limpeza diária',
      });
      await loadExtras();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao guardar categoria.');
    }
  };

  const deleteCategory = async (c: RoomCategory) => {
    try {
      await apiFetch(`/api/room-categories/${c.id}`, { method: 'DELETE' });
      onNotify('success', `Categoria "${c.name}" eliminada.`);
      if (editingCat?.id === c.id) {
        setEditingCat(null);
        setNewCat({
          name: '',
          base_price: 75000,
          max_capacity: 2,
          default_beds: 1,
          area_sqm: 28,
          bed_type: 'Cama Queen',
          description: '',
          amenitiesText: 'Wi-Fi Fibra, Ar Condicionado, TV 4K',
          includedServicesText: 'Pequeno-almoço incluído, Limpeza diária',
        });
      }
      await loadExtras();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao eliminar categoria.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] text-[#B3883F] dark:text-[#D1AC66] font-semibold">
            Administração &amp; Parâmetros
          </p>
          <h2 className="font-display text-3xl font-semibold text-slate-900 dark:text-white leading-tight mt-0.5">
            Configurações &amp; Backups
          </h2>
        </div>
        <button type="submit" form="settings-form" disabled={saving} className="hms-btn-primary">
          <Save className="w-3.5 h-3.5" />
          {saving ? 'A guardar...' : 'Guardar Configurações'}
        </button>
      </div>

      <form id="settings-form" onSubmit={handleSave} className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="hms-surface p-6 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white pb-2 border-b border-slate-100 dark:border-white/[0.06]">
            Identidade do Hotel
          </h3>
          <div>
            <label className="hms-label">Nome do Hotel</label>
            <input type="text" required value={form.hotel_name} onChange={(e) => setForm({ ...form, hotel_name: e.target.value })} className="hms-input" />
          </div>
          <div className="grid grid-cols-2 gap-3.5">
            <div>
              <label className="hms-label">NIF Institucional</label>
              <input type="text" required value={form.nif} onChange={(e) => setForm({ ...form, nif: e.target.value })} className="hms-input font-mono" />
            </div>
            <div>
              <label className="hms-label">Telefone</label>
              <input type="text" required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="hms-input font-mono" />
            </div>
          </div>
          <div>
            <label className="hms-label">Email Institucional</label>
            <input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="hms-input" />
          </div>
          <div>
            <label className="hms-label">Endereço Completo</label>
            <input type="text" required value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="hms-input" />
          </div>
          <div>
            <label className="hms-label">Logótipo Institucional</label>
            <div className="flex flex-wrap items-center gap-3">
              {sanitizeImageUrl(form.logo_url) && (
                <div className="relative w-12 h-12 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#070D19] flex items-center justify-center overflow-hidden shrink-0">
                  <StorageImage src={form.logo_url} alt="Logótipo" className="max-w-full max-h-full object-contain p-1" />
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, logo_url: '' })}
                    className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-slate-900/80 text-white flex items-center justify-center"
                    title="Remover logótipo"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              )}
              <label className="hms-btn-secondary cursor-pointer shrink-0">
                <ImagePlus className="w-3.5 h-3.5 text-[#B3883F] dark:text-[#D1AC66]" />
                {uploadingLogo ? 'A carregar...' : 'Carregar Logótipo'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  className="hidden"
                  disabled={uploadingLogo}
                  onChange={handleLogoUpload}
                />
              </label>
              <input
                type="text"
                value={form.logo_url}
                onChange={(e) => setForm({ ...form, logo_url: e.target.value })}
                placeholder="Ou cole https://..."
                className="hms-input font-mono text-xs flex-1 min-w-[180px]"
              />
            </div>
          </div>
        </div>

        <div className="hms-surface p-6 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white pb-2 border-b border-slate-100 dark:border-white/[0.06]">
            Moeda, Impostos &amp; Faturação
          </h3>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="hms-label">Moeda Padrão</label>
              <select value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value as HotelSettings['currency'] })} className="hms-input">
                <option value="AOA">Kwanza (AOA)</option>
                <option value="USD">Dólar (USD)</option>
                <option value="EUR">Euro (EUR)</option>
              </select>
            </div>
            <div>
              <label className="hms-label">Taxa IVA (%)</label>
              <input type="number" step="0.5" value={form.tax_rate} onChange={(e) => setForm({ ...form, tax_rate: Number(e.target.value) })} className="hms-input font-mono" />
            </div>
            <div>
              <label className="hms-label">Fuso Horário</label>
              <input type="text" value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} className="hms-input font-mono text-xs" />
            </div>
          </div>

          <div className="grid grid-cols-4 gap-2.5">
            <div>
              <label className="hms-label">Pref. Fat.</label>
              <input type="text" value={form.invoice_prefix} onChange={(e) => setForm({ ...form, invoice_prefix: e.target.value })} className="hms-input font-mono" />
            </div>
            <div>
              <label className="hms-label">Pref. Rec.</label>
              <input type="text" value={form.receipt_prefix} onChange={(e) => setForm({ ...form, receipt_prefix: e.target.value })} className="hms-input font-mono" />
            </div>
            <div>
              <label className="hms-label">Pref. Nota</label>
              <input type="text" value={form.note_prefix} onChange={(e) => setForm({ ...form, note_prefix: e.target.value })} className="hms-input font-mono" />
            </div>
            <div>
              <label className="hms-label">Próx. Nº</label>
              <input type="number" value={form.next_doc_number} onChange={(e) => setForm({ ...form, next_doc_number: Number(e.target.value) })} className="hms-input font-mono" />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="hms-label">Modelo Fatura</label>
              <select value={form.invoice_template} onChange={(e) => setForm({ ...form, invoice_template: e.target.value as HotelSettings['invoice_template'] })} className="hms-input">
                <option value="executive">Executivo</option>
                <option value="modern">Moderno</option>
                <option value="classic">Clássico</option>
              </select>
            </div>
            <div>
              <label className="hms-label">Check-in</label>
              <input type="time" value={form.checkin_time} onChange={(e) => setForm({ ...form, checkin_time: e.target.value })} className="hms-input font-mono" />
            </div>
            <div>
              <label className="hms-label">Check-out</label>
              <input type="time" value={form.checkout_time} onChange={(e) => setForm({ ...form, checkout_time: e.target.value })} className="hms-input font-mono" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="hms-label">Câmbio USD (por 1 AOA)</label>
              <input
                type="number"
                step="0.00001"
                min={0}
                value={form.exchange_rates?.USD ?? 0.00108}
                onChange={(e) =>
                  setForm({
                    ...form,
                    exchange_rates: { ...form.exchange_rates, AOA: 1, USD: Number(e.target.value) },
                  })
                }
                className="hms-input font-mono"
              />
            </div>
            <div>
              <label className="hms-label">Câmbio EUR (por 1 AOA)</label>
              <input
                type="number"
                step="0.00001"
                min={0}
                value={form.exchange_rates?.EUR ?? 0.00101}
                onChange={(e) =>
                  setForm({
                    ...form,
                    exchange_rates: { ...form.exchange_rates, AOA: 1, EUR: Number(e.target.value) },
                  })
                }
                className="hms-input font-mono"
              />
            </div>
          </div>

          <div>
            <label className="hms-label">Métodos de Pagamento (separados por vírgula)</label>
            <input type="text" value={methodsText} onChange={(e) => setMethodsText(e.target.value)} className="hms-input" />
          </div>
        </div>

        <div className="hms-surface p-6 space-y-4 lg:col-span-2">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white pb-2 border-b border-slate-100 dark:border-white/[0.06]">
            Regras de Reservas &amp; Políticas de Cancelamento
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="hms-label">Regras de Reservas</label>
              <textarea rows={2} value={form.booking_rules} onChange={(e) => setForm({ ...form, booking_rules: e.target.value })} className="hms-input" />
            </div>
            <div>
              <label className="hms-label">Política de Cancelamento</label>
              <textarea rows={2} value={form.cancellation_policy} onChange={(e) => setForm({ ...form, cancellation_policy: e.target.value })} className="hms-input" />
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-slate-100 dark:border-white/[0.06]">
            <div>
              <label className="hms-label">Slogan (Site Público)</label>
              <input
                type="text"
                value={form.hotel_tagline || ''}
                onChange={(e) => setForm({ ...form, hotel_tagline: e.target.value })}
                placeholder="Ex.: Hospitalidade de Excelência à Beira da Baía"
                className="hms-input"
              />
            </div>
            <div>
              <label className="hms-label">WhatsApp (Site Público)</label>
              <input
                type="text"
                value={form.whatsapp || ''}
                onChange={(e) => setForm({ ...form, whatsapp: e.target.value })}
                placeholder="+244 923..."
                className="hms-input font-mono"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="hms-label">Cidade</label>
                <input
                  type="text"
                  value={form.city || ''}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                  className="hms-input"
                />
              </div>
              <div>
                <label className="hms-label">País</label>
                <input
                  type="text"
                  value={form.country || ''}
                  onChange={(e) => setForm({ ...form, country: e.target.value })}
                  className="hms-input"
                />
              </div>
            </div>
            <div className="md:col-span-3">
              <label className="hms-label">Apresentação do Hotel (Site Público)</label>
              <textarea
                rows={2}
                value={form.hotel_description || ''}
                onChange={(e) => setForm({ ...form, hotel_description: e.target.value })}
                placeholder="Texto institucional apresentado na página inicial do site público..."
                className="hms-input"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-3 border-t border-slate-100 dark:border-white/[0.06]">
            {/* Hotel Photos Gallery Manager */}
            <div className="space-y-2.5">
              <label className="hms-label">Galeria de Fotos do Hotel (Site Público)</label>
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {(form.hotel_photos || []).map((ph, idx) => (
                  <div
                    key={`${ph.url}-${idx}`}
                    className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border border-slate-200/80 dark:border-white/[0.08] text-xs"
                  >
                    <span className="truncate font-medium">{ph.title}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          hotel_photos: (prev.hotel_photos || []).filter((_, i) => i !== idx),
                        }))
                      }
                      className="text-slate-400 hover:text-rose-600 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-2 items-center">
                <input
                  type="text"
                  placeholder="Título da foto (ex.: Piscina)"
                  value={newPhoto.title}
                  onChange={(e) => setNewPhoto((p) => ({ ...p, title: e.target.value }))}
                  className="hms-input text-xs flex-1 min-w-[130px]"
                />
                <input
                  type="text"
                  placeholder="URL / caminho (ou carregue)"
                  value={newPhoto.url}
                  onChange={(e) => setNewPhoto((p) => ({ ...p, url: e.target.value }))}
                  className="hms-input text-xs font-mono flex-1 min-w-[130px]"
                />
                <label className="hms-btn-secondary py-2 text-xs cursor-pointer">
                  <ImagePlus className="w-3.5 h-3.5 text-[#B3883F]" />
                  {uploadingGalleryPhoto ? '...' : 'Upload'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                    disabled={uploadingGalleryPhoto}
                    onChange={handleGalleryPhotoUpload}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    if (!newPhoto.url.trim()) return;
                    setForm((prev) => ({
                      ...prev,
                      hotel_photos: [
                        ...(prev.hotel_photos || []),
                        { title: newPhoto.title.trim() || 'Instalações do Hotel', url: newPhoto.url.trim() },
                      ],
                    }));
                    setNewPhoto({ title: '', url: '' });
                  }}
                  className="hms-btn-secondary py-2 text-xs"
                >
                  Adicionar
                </button>
              </div>
            </div>

            {/* Hotel Services Manager */}
            <div className="space-y-2.5">
              <label className="hms-label">Serviços Adicionais &amp; Regalias (Site Público)</label>
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {(form.hotel_services || []).map((srv, idx) => (
                  <div
                    key={`${srv.name}-${idx}`}
                    className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border border-slate-200/80 dark:border-white/[0.08] text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-medium truncate block">
                        {srv.name}{' '}
                        <span className="text-[10px] text-slate-400">
                          ({srv.included ? 'Incluído' : 'Adicional'})
                        </span>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          hotel_services: (prev.hotel_services || []).filter((_, i) => i !== idx),
                        }))
                      }
                      className="text-slate-400 hover:text-rose-600 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-6 gap-2 items-center">
                <input
                  type="text"
                  placeholder="Nome do serviço"
                  value={newService.name}
                  onChange={(e) => setNewService((s) => ({ ...s, name: e.target.value }))}
                  className="sm:col-span-2 hms-input text-xs"
                />
                <input
                  type="text"
                  placeholder="Breve descrição"
                  value={newService.description}
                  onChange={(e) => setNewService((s) => ({ ...s, description: e.target.value }))}
                  className="sm:col-span-2 hms-input text-xs"
                />
                <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newService.included}
                    onChange={(e) => setNewService((s) => ({ ...s, included: e.target.checked }))}
                  />
                  Incluído
                </label>
                <button
                  type="button"
                  onClick={() => {
                    if (!newService.name.trim()) return;
                    setForm((prev) => ({
                      ...prev,
                      hotel_services: [
                        ...(prev.hotel_services || []),
                        {
                          name: newService.name.trim(),
                          description: newService.description.trim(),
                          included: newService.included,
                        },
                      ],
                    }));
                    setNewService({ name: '', description: '', included: false });
                  }}
                  className="hms-btn-secondary py-2 text-xs"
                >
                  Adicionar
                </button>
              </div>
            </div>
          </div>
        </div>
      </form>

      {/* Room Categories Quick Manager */}
      <div className="hms-surface p-6 space-y-4">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Tipologias de Quartos (Sincronizadas com Site Público)</h3>
        <div className="divide-y divide-slate-100 dark:divide-white/[0.05] text-xs">
          {categories.map((c) => (
            <div key={c.id} className="py-2.5 flex items-center justify-between gap-3 tabular-nums">
              <div>
                <span className="font-semibold text-slate-900 dark:text-white">{c.name}</span>
                {c.description && <p className="text-[11px] text-slate-400 truncate max-w-md">{c.description}</p>}
              </div>
              <div className="flex items-center gap-3">
                <span className="font-mono text-slate-500">
                  {c.base_price.toLocaleString('pt-PT')} {form.currency} · {c.area_sqm || 28}m² · {c.max_capacity} hósp. · {c.default_beds} cama(s)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setEditingCat(c);
                    setNewCat({
                      name: c.name,
                      base_price: c.base_price,
                      max_capacity: c.max_capacity,
                      default_beds: c.default_beds || 1,
                      area_sqm: c.area_sqm || 28,
                      bed_type: c.bed_type || 'Cama Queen',
                      description: c.description || '',
                      amenitiesText: (c.amenities || []).join(', '),
                      includedServicesText: (c.included_services || []).join(', '),
                    });
                  }}
                  className="p-1 rounded text-slate-400 hover:text-slate-800 dark:hover:text-white"
                  title="Editar categoria"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => deleteCategory(c)}
                  className="p-1 rounded text-slate-400 hover:text-rose-600"
                  title="Eliminar categoria"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
        <form onSubmit={addCategory} className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end pt-2">
          <input type="text" placeholder="Nome categoria" value={newCat.name} onChange={(e) => setNewCat({ ...newCat, name: e.target.value })} className="col-span-2 hms-input text-xs" />
          <input type="number" placeholder="Preço base" value={newCat.base_price} onChange={(e) => setNewCat({ ...newCat, base_price: Number(e.target.value) })} className="hms-input font-mono text-xs" />
          <input type="number" min={1} placeholder="Capacidade" value={newCat.max_capacity} onChange={(e) => setNewCat({ ...newCat, max_capacity: Number(e.target.value) })} className="hms-input font-mono text-xs" />
          <input type="number" min={1} placeholder="Camas" value={newCat.default_beds} onChange={(e) => setNewCat({ ...newCat, default_beds: Number(e.target.value) })} className="hms-input font-mono text-xs" />
          <input type="number" min={10} placeholder="Área m²" value={newCat.area_sqm} onChange={(e) => setNewCat({ ...newCat, area_sqm: Number(e.target.value) })} className="hms-input font-mono text-xs" />
          <input type="text" placeholder="Tipo de cama" value={newCat.bed_type} onChange={(e) => setNewCat({ ...newCat, bed_type: e.target.value })} className="col-span-2 hms-input text-xs" />
          <input type="text" placeholder="Comodidades (vírgulas)" value={newCat.amenitiesText} onChange={(e) => setNewCat({ ...newCat, amenitiesText: e.target.value })} className="col-span-2 hms-input text-xs" />
          <input type="text" placeholder="Serviços incluídos (vírgulas)" value={newCat.includedServicesText} onChange={(e) => setNewCat({ ...newCat, includedServicesText: e.target.value })} className="col-span-2 hms-input text-xs" />
          <input type="text" placeholder="Descrição detalhada da tipologia" value={newCat.description} onChange={(e) => setNewCat({ ...newCat, description: e.target.value })} className="col-span-4 hms-input text-xs" />
          <div className="col-span-2 flex gap-1.5">
            <button type="submit" className="hms-btn-primary py-2 flex-1">
              {editingCat ? 'Atualizar Categoria' : 'Adicionar Categoria'}
            </button>
            {editingCat && (
              <button
                type="button"
                onClick={() => {
                  setEditingCat(null);
                  setNewCat({
                    name: '',
                    base_price: 75000,
                    max_capacity: 2,
                    default_beds: 1,
                    area_sqm: 28,
                    bed_type: 'Cama Queen',
                    description: '',
                    amenitiesText: 'Wi-Fi Fibra, Ar Condicionado, TV 4K',
                    includedServicesText: 'Pequeno-almoço incluído, Limpeza diária',
                  });
                }}
                className="hms-btn-secondary py-2 px-2.5"
              >
                ×
              </button>
            )}
          </div>
        </form>
      </div>

      {/* Backups & Recovery */}
      <div className="hms-surface p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-white/[0.06]">
          <div className="flex items-center gap-3">
            <ShieldCheck className="w-5 h-5 text-[#B3883F] dark:text-[#D1AC66]" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Cópias de Segurança</h3>
              <p className="text-xs text-slate-500">
                Backup automático agendado a cada {form.auto_backup_hours} horas e recuperação instantânea
              </p>
            </div>
          </div>
          <button type="button" onClick={createBackup} disabled={saving} className="hms-btn-primary">
            <Database className="w-3.5 h-3.5" />
            Criar Backup Agora
          </button>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-white/[0.05] text-xs">
          {backups.map((b) => (
            <div key={b.id} className="py-3 flex flex-wrap items-center justify-between gap-3 tabular-nums">
              <div>
                <p className="font-mono font-semibold text-slate-900 dark:text-white">{b.filename}</p>
                <p className="text-slate-400">
                  {b.type} · {Math.round(b.size_bytes / 1024)} KB · Criado por {b.created_by} em{' '}
                  {formatDateTimePT(b.created_at)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => downloadBackup(b)} className="hms-btn-secondary py-1.5">
                  <Download className="w-3.5 h-3.5" />
                  Transferir JSON
                </button>
                <button
                  type="button"
                  onClick={() => setRestoreTarget(b)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-amber-300/80 dark:border-amber-800/60 text-amber-700 dark:text-amber-400 hover:bg-amber-50/50 dark:hover:bg-amber-950/30"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Restaurar
                </button>
              </div>
            </div>
          ))}
          {backups.length === 0 && <p className="py-4 text-slate-400">Nenhum backup criado manualmente ainda.</p>}
        </div>
      </div>

      <ConfirmDialog
        open={!!restoreTarget}
        title="Restaurar Base de Dados"
        message={`Atenção: restaurar o backup "${restoreTarget?.filename}" substituirá os dados atuais pelos do ponto de restauro selecionado. Pretende continuar?`}
        confirmLabel="Confirmar Restauro"
        loading={saving}
        onConfirm={handleRestore}
        onCancel={() => setRestoreTarget(null)}
      />
    </div>
  );
};
