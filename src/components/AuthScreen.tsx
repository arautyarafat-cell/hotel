import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Moon,
  ShieldCheck,
  Sun,
  User,
} from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import { sanitizeImageUrl } from '../lib/format';
import type { AuthUser } from '../types/hms';
import { StorageImage } from './ui/StorageImage';

interface AuthScreenProps {
  needsSetup: boolean;
  hotelName: string;
  logoUrl?: string;
  darkMode: boolean;
  onToggleDark: () => void;
  onAuthenticated: (user: AuthUser) => void;
  onBackToPublic?: () => void;
}

const SHOWCASE_SLIDES = [
  {
    src: '/src/assets/images/hotel_hero_lobby_1797092823132.jpg',
    label: 'Receção & Átrio',
    caption: 'Hospitalidade de precisão, da receção ao fecho financeiro.',
  },
  {
    src: '/src/assets/images/room_suite_1797092826477.jpg',
    label: 'Suites Executivas',
    caption: 'Controlo integral de reservas, tarifas e experiências de estadia.',
  },
  {
    src: '/src/assets/images/room_deluxe_1797092826741.jpg',
    label: 'Alojamento Deluxe',
    caption: 'Governança, manutenção e operação sincronizadas em tempo real.',
  },
];

const inputClass =
  'w-full h-12 pl-11 pr-4 text-sm rounded-xl border border-slate-200 dark:border-white/[0.1] bg-[#F9F9F7] dark:bg-[#070D19] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 transition-all focus:outline-none focus:border-[#B3883F] dark:focus:border-[#D1AC66] focus:bg-white dark:focus:bg-[#0A1222] focus:ring-4 focus:ring-[#B3883F]/10';

export const AuthScreen: React.FC<AuthScreenProps> = ({
  needsSetup,
  hotelName,
  logoUrl,
  darkMode,
  onToggleDark,
  onAuthenticated,
  onBackToPublic,
}) => {
  const [mode, setMode] = useState<'login' | 'recover'>('login');
  const [slideIdx, setSlideIdx] = useState(0);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [recoveryCode, setRecoveryCode] = useState('');
  const [recoverStep, setRecoverStep] = useState<'request' | 'reset'>('request');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password !== confirmPassword) {
      setError('As palavras-passe não coincidem.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/setup', {
        method: 'POST',
        body: JSON.stringify({ full_name: fullName, email, password }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao configurar conta.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha na autenticação.');
    } finally {
      setLoading(false);
    }
  };

  const handleRecoverRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setLoading(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/recover-request', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setInfo(res.message);
      setRecoverStep('reset');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível registar o pedido.');
    } finally {
      setLoading(false);
    }
  };

  const handleRecoverReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/recover-reset', {
        method: 'POST',
        body: JSON.stringify({ email, code: recoveryCode, newPassword: password }),
      });
      setInfo(res.message);
      setMode('login');
      setRecoverStep('request');
      setPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao redefinir palavra-passe.');
    } finally {
      setLoading(false);
    }
  };

  const activeSlide = SHOWCASE_SLIDES[slideIdx];
  const formKey = needsSetup ? 'setup' : mode === 'login' ? 'login' : `recover-${recoverStep}`;
  const currentYear = new Date().getFullYear();

  return (
    <div className="min-h-screen relative flex items-center justify-center p-4 sm:p-6 lg:p-10 bg-[#ECEBE6] dark:bg-[#050912] overflow-hidden">
      {/* Soft Atmospheric Backdrop */}
      <div className="pointer-events-none absolute inset-0">
        <img
          src={activeSlide.src}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover opacity-20 dark:opacity-15 blur-2xl scale-110 transition-opacity duration-500"
        />
        <div className="absolute inset-0 bg-gradient-to-br from-[#F4F3EE]/85 via-[#ECEBE6]/75 to-[#E4E1D7]/90 dark:from-[#050912]/90 dark:via-[#070E1C]/85 dark:to-[#04070E]/95" />
      </div>

      {/* Centered Floating Architectural Split Card */}
      <div className="relative z-10 w-full max-w-[1060px] rounded-3xl overflow-hidden bg-white dark:bg-[#0B1322] border border-slate-200/90 dark:border-white/[0.09] shadow-[0_32px_90px_-28px_rgba(10,22,40,0.28)] dark:shadow-[0_32px_90px_-28px_rgba(0,0,0,0.75)] grid lg:grid-cols-12">
        {/* Left: Luxury Hotel Gallery Panel */}
        <div className="relative lg:col-span-5 min-h-[220px] lg:min-h-[640px] bg-[#0A1628] text-white flex flex-col justify-between p-7 sm:p-9 overflow-hidden">
          <AnimatePresence mode="wait">
            <motion.img
              key={activeSlide.src}
              src={activeSlide.src}
              alt={`${hotelName} — ${activeSlide.label}`}
              referrerPolicy="no-referrer"
              initial={{ opacity: 0.35, scale: 1.04 }}
              animate={{ opacity: 0.78, scale: 1 }}
              exit={{ opacity: 0.35 }}
              transition={{ duration: 0.45, ease: 'easeOut' }}
              className="absolute inset-0 w-full h-full object-cover"
            />
          </AnimatePresence>
          <div className="absolute inset-0 bg-gradient-to-t from-[#060D1A]/95 via-[#071122]/45 to-[#060D1A]/60" />

          {/* Monogram & Property Name */}
          <div className="relative z-10 flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl border border-[#D1AC66]/55 bg-[#0A1628]/70 backdrop-blur-md flex items-center justify-center shrink-0 overflow-hidden">
              <StorageImage
                src={sanitizeImageUrl(logoUrl)}
                alt={hotelName}
                className="w-full h-full object-contain p-1 bg-white/95"
                fallback={
                  <svg viewBox="0 0 24 24" className="w-5 h-5 text-[#D1AC66]" fill="none" stroke="currentColor" strokeWidth="1.6">
                    <path d="M12 3L4 20h3.2l1.7-3.8h6.2L16.8 20H20L12 3z" />
                    <path d="M9.9 13.5L12 8.7l2.1 4.8H9.9z" />
                  </svg>
                }
              />
            </div>
            <div className="min-w-0">
              <span className="font-display text-base font-semibold tracking-tight text-white block truncate">
                {hotelName}
              </span>
              <span className="text-[11px] text-slate-300/80 block">Aurelia Hospitality Suite</span>
            </div>
          </div>

          {/* Caption & Interactive Gallery Selector */}
          <div className="relative z-10 space-y-5 mt-8 lg:mt-0">
            <div className="space-y-2">
              <p className="text-[11px] uppercase tracking-[0.16em] font-semibold text-[#D1AC66]">
                {activeSlide.label}
              </p>
              <h1 className="font-display text-xl sm:text-2xl font-semibold leading-snug text-white text-balance">
                {activeSlide.caption}
              </h1>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-2">
              {SHOWCASE_SLIDES.map((slide, idx) => (
                <button
                  key={slide.label}
                  type="button"
                  onClick={() => setSlideIdx(idx)}
                  aria-label={`Ver ${slide.label}`}
                  className="group text-left py-1 focus:outline-none"
                >
                  <div
                    className={`h-1 rounded-full transition-all duration-200 ${
                      idx === slideIdx
                        ? 'bg-[#D1AC66]'
                        : 'bg-white/25 group-hover:bg-white/50'
                    }`}
                  />
                  <span
                    className={`mt-1.5 block text-[10px] truncate transition-colors ${
                      idx === slideIdx ? 'text-white font-medium' : 'text-slate-300/70 group-hover:text-white'
                    }`}
                  >
                    {slide.label}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Authentication Sanctuary */}
        <div className="lg:col-span-7 flex flex-col justify-between p-7 sm:p-11 lg:p-14">
          {/* Top Utility Row */}
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5 min-w-0">
              {onBackToPublic && (
                <button
                  type="button"
                  onClick={onBackToPublic}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[#B3883F] dark:hover:text-[#D1AC66] bg-slate-100/90 dark:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Site Público
                </button>
              )}
              <span className="text-xs font-medium text-slate-400 dark:text-slate-500 truncate">
                Portal Administrativo &amp; Operacional
              </span>
            </div>
            <button
              type="button"
              onClick={onToggleDark}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-100/90 dark:bg-white/[0.06] hover:bg-slate-200/80 dark:hover:bg-white/[0.1] transition-colors"
              aria-label="Alternar modo claro e escuro"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5 text-[#D1AC66]" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{darkMode ? 'Claro' : 'Escuro'}</span>
            </button>
          </div>

          {/* Form Container */}
          <div className="w-full max-w-[400px] mx-auto my-8 lg:my-auto py-4">
            <AnimatePresence mode="wait">
              <motion.div
                key={formKey}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.16, ease: 'easeOut' }}
              >
                <div className="mb-7">
                  {needsSetup ? (
                    <>
                      <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B3883F] dark:text-[#D1AC66] mb-2">
                        <ShieldCheck className="w-4 h-4" />
                        <span>Configuração Inicial</span>
                      </div>
                      <h2 className="font-display text-2xl sm:text-[1.85rem] font-semibold tracking-tight text-slate-900 dark:text-white">
                        Conta Direção Geral
                      </h2>
                      <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                        Defina o Superadministrador para inicializar a operação do hotel.
                      </p>
                    </>
                  ) : mode === 'login' ? (
                    <>
                      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B3883F] dark:text-[#D1AC66] mb-2">
                        Bem-vindo
                      </p>
                      <h2 className="font-display text-2xl sm:text-[1.85rem] font-semibold tracking-tight text-slate-900 dark:text-white">
                        Iniciar Sessão
                      </h2>
                      <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
                        Introduza as suas credenciais para aceder a {hotelName}.
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B3883F] dark:text-[#D1AC66] mb-2">
                        Segurança de Conta
                      </p>
                      <h2 className="font-display text-2xl sm:text-[1.85rem] font-semibold tracking-tight text-slate-900 dark:text-white">
                        Recuperar Acesso
                      </h2>
                      <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                        Solicite um código temporário ao Administrador e defina uma nova palavra-passe.
                      </p>
                    </>
                  )}
                </div>

                {error && (
                  <div className="mb-5 px-4 py-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/50 text-xs text-red-700 dark:text-red-300 leading-relaxed">
                    {error}
                  </div>
                )}

                {info && (
                  <div className="mb-5 px-4 py-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/50 text-xs text-emerald-700 dark:text-emerald-300 leading-relaxed">
                    {info}
                  </div>
                )}

                {needsSetup ? (
                  <form onSubmit={handleSetup} className="space-y-4">
                    <div>
                      <label className="hms-label">Nome Completo</label>
                      <div className="relative">
                        <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          required
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="Ex.: Ricardo Manuel Costa"
                          className={inputClass}
                        />
                      </div>
                    </div>
                    <div>
                      <label className="hms-label">Email Institucional</label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="diretor@hotel.ao"
                          className={inputClass}
                        />
                      </div>
                    </div>
                    <div>
                      <label className="hms-label">Palavra-passe (mín. 6 caracteres)</label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="••••••••"
                          className={`${inputClass} pr-11`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                          aria-label={showPassword ? 'Ocultar palavra-passe' : 'Mostrar palavra-passe'}
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="hms-label">Confirmar Palavra-passe</label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="••••••••"
                          className={inputClass}
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="hms-btn-primary w-full h-12 rounded-xl text-sm font-semibold mt-2 shadow-sm"
                    >
                      <span>{loading ? 'A inicializar sistema...' : 'Criar Superadministrador e Entrar'}</span>
                      {!loading && <ArrowRight className="w-4 h-4" />}
                    </button>
                  </form>
                ) : mode === 'login' ? (
                  <form onSubmit={handleLogin} className="space-y-4">
                    <div>
                      <label className="hms-label">Email</label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="email"
                          required
                          autoComplete="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="utilizador@hotel.ao"
                          className={inputClass}
                        />
                      </div>
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="hms-label mb-0">Palavra-passe</label>
                        <button
                          type="button"
                          onClick={() => {
                            setMode('recover');
                            setError('');
                            setInfo('');
                          }}
                          className="text-xs font-medium text-[#B3883F] dark:text-[#D1AC66] hover:underline"
                        >
                          Esqueceu a senha?
                        </button>
                      </div>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          autoComplete="current-password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="••••••••"
                          className={`${inputClass} pr-11`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                          aria-label={showPassword ? 'Ocultar palavra-passe' : 'Mostrar palavra-passe'}
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="hms-btn-primary w-full h-12 rounded-xl text-sm font-semibold mt-2 shadow-sm"
                    >
                      <span>{loading ? 'A autenticar...' : 'Entrar no Sistema'}</span>
                      {!loading && <ArrowRight className="w-4 h-4" />}
                    </button>
                  </form>
                ) : recoverStep === 'request' ? (
                  <form onSubmit={handleRecoverRequest} className="space-y-4">
                    <div>
                      <label className="hms-label">Email da Conta</label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="utilizador@hotel.ao"
                          className={inputClass}
                        />
                      </div>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      O código temporário de 6 dígitos é emitido pelo Administrador em{' '}
                      <strong className="text-slate-700 dark:text-slate-200">Utilizadores &amp; Permissões</strong> (válido por 15 minutos).
                    </p>
                    <div className="flex items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => setMode('login')}
                        className="hms-btn-secondary h-12 px-4 rounded-xl"
                      >
                        <ArrowLeft className="w-4 h-4" />
                        Voltar
                      </button>
                      <button
                        type="submit"
                        disabled={loading}
                        className="hms-btn-primary flex-1 h-12 rounded-xl text-sm font-semibold"
                      >
                        {loading ? 'A registar...' : 'Solicitar Código'}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setRecoverStep('reset')}
                      className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-200 underline block pt-1"
                    >
                      Já possuo um código emitido pelo Administrador
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleRecoverReset} className="space-y-4">
                    <div>
                      <label className="hms-label">Email</label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          className={inputClass}
                        />
                      </div>
                    </div>
                    <div>
                      <label className="hms-label">Código de 6 Dígitos</label>
                      <div className="relative">
                        <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          required
                          value={recoveryCode}
                          onChange={(e) => setRecoveryCode(e.target.value)}
                          placeholder="000000"
                          className={`${inputClass} font-mono`}
                        />
                      </div>
                    </div>
                    <div>
                      <label className="hms-label">Nova Palavra-passe</label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="••••••••"
                          className={`${inputClass} pr-11`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                          aria-label={showPassword ? 'Ocultar palavra-passe' : 'Mostrar palavra-passe'}
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                    <div className="flex items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setRecoverStep('request');
                          setMode('login');
                        }}
                        className="hms-btn-secondary h-12 px-4 rounded-xl"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={loading}
                        className="hms-btn-primary flex-1 h-12 rounded-xl text-sm font-semibold"
                      >
                        {loading ? 'A guardar...' : 'Redefinir Senha'}
                      </button>
                    </div>
                  </form>
                )}
              </motion.div>
            </AnimatePresence>
          </div>

          {/* Quiet Footer */}
          <div className="pt-4 border-t border-slate-200/70 dark:border-white/[0.06] flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500">
            <span>© {currentYear} {hotelName}</span>
            <span>Acesso reservado a colaboradores</span>
          </div>
        </div>
      </div>
    </div>
  );
};
