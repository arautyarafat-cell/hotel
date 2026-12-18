import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BedDouble,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Coffee,
  Compass,
  Copy,
  FileText,
  Globe,
  Info,
  Lock,
  Mail,
  MapPin,
  Maximize2,
  Menu,
  Moon,
  Phone,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { diffDays, formatCurrency, formatDatePT, sanitizeImageUrl, todayLuandaISO } from '../lib/format';
import type {
  HotelPhotoItem,
  HotelServiceItem,
  PublicAvailabilityCategory,
  PublicHotelCategory,
  PublicRoomOption,
} from '../types/hms';

interface PublicHotelPayload {
  hotel: {
    hotel_name: string;
    hotel_tagline: string;
    hotel_description: string;
    logo_url: string;
    address: string;
    city: string;
    country: string;
    phone: string;
    whatsapp: string;
    email: string;
    currency: 'AOA' | 'USD' | 'EUR';
    exchange_rates: Record<string, number>;
    timezone: string;
    checkin_time: string;
    checkout_time: string;
    cancellation_policy: string;
    booking_rules: string;
    photos: HotelPhotoItem[];
    services: HotelServiceItem[];
  };
  categories: PublicHotelCategory[];
  rooms: PublicRoomOption[];
  booking_token: string;
}

interface AvailabilityResponse {
  check_in_date: string;
  check_out_date: string;
  nights: number;
  adults: number;
  children: number;
  rooms_count: number;
  total_guests: number;
  available_categories: PublicAvailabilityCategory[];
  available_rooms: Array<PublicRoomOption & { nights: number; total_price: number }>;
  booking_token: string;
}

interface BookingConfirmationResult {
  code: string;
  booking_group_code: string;
  status: string;
  check_in_date: string;
  check_out_date: string;
  nights: number;
  adults: number;
  children: number;
  rooms_count: number;
  total_amount: number;
  currency: string;
  reservations: Array<{
    id: number;
    code: string;
    room_number: string;
    category_name: string;
    nightly_rate: number;
    total_room_amount: number;
  }>;
  email_notification: {
    status: string;
    sent: boolean;
    message: string;
  };
  message: string;
}

interface LookupReservationResult {
  code: string;
  booking_group_code: string;
  status: string;
  guest_name: string;
  room_number: string;
  category_name: string;
  check_in_date: string;
  check_out_date: string;
  nights: number;
  adults: number;
  children: number;
  nightly_rate: number;
  total_room_amount: number;
  rejection_reason: string;
  cancellation_reason: string;
  created_at: string;
}

interface PublicBookingSiteProps {
  darkMode: boolean;
  onToggleDark: () => void;
  onNavigateAdmin: () => void;
}

function addDaysISO(iso: string, offset: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

function generateClientUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const BOOKING_STEPS = [
  { id: 1, title: 'Escolher Quarto' },
  { id: 2, title: 'Dados da Estadia' },
  { id: 3, title: 'Dados Pessoais' },
  { id: 4, title: 'Rever Pedido' },
  { id: 5, title: 'Confirmação' },
] as const;

export const PublicBookingSite: React.FC<PublicBookingSiteProps> = ({
  darkMode,
  onToggleDark,
  onNavigateAdmin,
}) => {
  const today = todayLuandaISO();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [hotelData, setHotelData] = useState<PublicHotelPayload | null>(null);
  const [heroSlideIdx, setHeroSlideIdx] = useState(0);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Availability search state
  const [searchForm, setSearchForm] = useState({
    checkIn: today,
    checkOut: addDaysISO(today, 2),
    adults: 2,
    children: 0,
    roomsCount: 1,
    categoryId: 0,
  });
  const [searchingAvail, setSearchingAvail] = useState(false);
  const [availError, setAvailError] = useState('');
  const [availResult, setAvailResult] = useState<AvailabilityResponse | null>(null);

  // Room/Category details modal
  const [inspectCategory, setInspectCategory] = useState<PublicHotelCategory | null>(null);
  const [inspectRoom, setInspectRoom] = useState<PublicRoomOption | null>(null);
  const [galleryIdx, setGalleryIdx] = useState(0);

  // 5-step Booking Flow modal/drawer
  const [bookingOpen, setBookingOpen] = useState(false);
  const [bookingStep, setBookingStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [bookingToken, setBookingToken] = useState('');
  const [formStartedAt, setFormStartedAt] = useState<number>(Date.now());
  const [idempotencyKey, setIdempotencyKey] = useState<string>(generateClientUuid());
  const [honeypot, setHoneypot] = useState('');

  const [selectedCategoryId, setSelectedCategoryId] = useState<number>(0);
  const [selectedRoomId, setSelectedRoomId] = useState<number>(0);
  const [stayData, setStayData] = useState({
    check_in_date: today,
    check_out_date: addDaysISO(today, 2),
    adults: 2,
    children: 0,
    rooms_count: 1,
  });
  const [guestData, setGuestData] = useState({
    full_name: '',
    nationality: 'Angolana',
    doc_type: 'BI',
    doc_number: '',
    phone: '',
    email: '',
    address: '',
    country: 'Angola',
    city: 'Luanda',
    special_requests: '',
  });
  const [acceptRules, setAcceptRules] = useState(true);
  const [bookingStepError, setBookingStepError] = useState('');
  const [submittingBooking, setSubmittingBooking] = useState(false);
  const [confirmation, setConfirmation] = useState<BookingConfirmationResult | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  // Status Lookup Modal
  const [lookupOpen, setLookupOpen] = useState(false);
  const [lookupCode, setLookupCode] = useState('');
  const [lookupContact, setLookupContact] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [lookupResult, setLookupResult] = useState<LookupReservationResult | null>(null);

  const roomsSectionRef = useRef<HTMLElement | null>(null);

  const loadHotel = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await apiFetch<PublicHotelPayload>('/api/public/hotel');
      setHotelData(res);
      setBookingToken(res.booking_token);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Não foi possível carregar os dados do hotel.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadHotel();
  }, []);

  useEffect(() => {
    const photosCount = hotelData?.hotel.photos.length || 0;
    if (photosCount <= 1) return;
    const timer = setInterval(() => {
      setHeroSlideIdx((i) => (i + 1) % photosCount);
    }, 6500);
    return () => clearInterval(timer);
  }, [hotelData?.hotel.photos.length]);

  const currencySettings = useMemo(
    () =>
      hotelData
        ? { currency: hotelData.hotel.currency, exchange_rates: hotelData.hotel.exchange_rates }
        : { currency: 'AOA' as const, exchange_rates: { AOA: 1 } },
    [hotelData],
  );

  const runAvailabilitySearch = async (paramsOverride?: Partial<typeof searchForm>, scrollToResults = false) => {
    const f = { ...searchForm, ...paramsOverride };
    setAvailError('');
    if (!f.checkIn || !f.checkOut || f.checkOut <= f.checkIn) {
      setAvailError('A data de saída deve ser posterior à data de entrada.');
      return null;
    }
    if (f.checkIn < today) {
      setAvailError('A data de entrada não pode ser anterior a hoje.');
      return null;
    }
    setSearchingAvail(true);
    try {
      const qs = new URLSearchParams({
        checkIn: f.checkIn,
        checkOut: f.checkOut,
        adults: String(f.adults),
        children: String(f.children),
        roomsCount: String(f.roomsCount),
      });
      if (f.categoryId > 0) qs.set('categoryId', String(f.categoryId));
      const res = await apiFetch<AvailabilityResponse>(`/api/public/availability?${qs.toString()}`);
      setAvailResult(res);
      setBookingToken(res.booking_token);
      if (scrollToResults && roomsSectionRef.current) {
        roomsSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      return res;
    } catch (err) {
      setAvailError(err instanceof Error ? err.message : 'Erro ao consultar disponibilidade.');
      return null;
    } finally {
      setSearchingAvail(false);
    }
  };

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await runAvailabilitySearch(undefined, true);
  };

  const startBookingFlow = async (opts?: { categoryId?: number; roomId?: number }) => {
    setBookingStepError('');
    setConfirmation(null);
    setHoneypot('');
    setFormStartedAt(Date.now());
    setIdempotencyKey(generateClientUuid());
    setAcceptRules(true);

    const ci = searchForm.checkIn >= today ? searchForm.checkIn : today;
    const co = searchForm.checkOut > ci ? searchForm.checkOut : addDaysISO(ci, 2);

    setStayData({
      check_in_date: ci,
      check_out_date: co,
      adults: searchForm.adults,
      children: searchForm.children,
      rooms_count: searchForm.roomsCount,
    });

    if (opts?.categoryId) setSelectedCategoryId(opts.categoryId);
    if (opts?.roomId) setSelectedRoomId(opts.roomId);

    setBookingStep(1);
    setBookingOpen(true);

    if (!availResult || availResult.check_in_date !== ci || availResult.check_out_date !== co) {
      const fresh = await runAvailabilitySearch({ checkIn: ci, checkOut: co }, false);
      if (fresh && opts?.categoryId) {
        const matchedCat = fresh.available_categories.find((c) => c.category_id === opts.categoryId);
        if (matchedCat && !opts?.roomId && matchedCat.available_rooms.length > 0) {
          setSelectedRoomId(matchedCat.available_rooms[0].id);
        }
      }
    } else if (opts?.categoryId && !opts?.roomId) {
      const matchedCat = availResult.available_categories.find((c) => c.category_id === opts.categoryId);
      if (matchedCat && matchedCat.available_rooms.length > 0) {
        setSelectedRoomId(matchedCat.available_rooms[0].id);
      }
    }
  };

  // Current selected room/category option for booking flow
  const bookingSelectionSummary = useMemo(() => {
    if (!hotelData) return null;
    const availCats = availResult?.available_categories || [];
    const matchedAvailCat =
      availCats.find((c) => c.category_id === selectedCategoryId) ||
      availCats.find((c) => c.available_rooms.some((r) => r.id === selectedRoomId)) ||
      null;

    const matchedRoom =
      matchedAvailCat?.available_rooms.find((r) => r.id === selectedRoomId) ||
      matchedAvailCat?.available_rooms[0] ||
      hotelData.rooms.find((r) => r.id === selectedRoomId) ||
      hotelData.rooms.find((r) => r.category_id === selectedCategoryId) ||
      null;

    const fallbackCategory =
      hotelData.categories.find((c) => c.id === (matchedRoom?.category_id || selectedCategoryId)) || null;

    const nights = diffDays(stayData.check_in_date, stayData.check_out_date);
    const nightlyRate = matchedRoom?.price_per_night ?? fallbackCategory?.base_price ?? 0;
    const estimatedTotal = nightlyRate * nights * stayData.rooms_count;

    return {
      categoryId: matchedAvailCat?.category_id ?? fallbackCategory?.id ?? selectedCategoryId,
      categoryName: matchedAvailCat?.category_name ?? fallbackCategory?.name ?? matchedRoom?.category_name ?? 'Quarto',
      roomId: matchedRoom?.id ?? selectedRoomId,
      roomNumber: matchedRoom?.number ?? '',
      photoUrl:
        matchedRoom?.photo_url ||
        matchedAvailCat?.image_url ||
        fallbackCategory?.image_url ||
        '/src/assets/images/room_standard_1797092823439.jpg',
      areaSqm: matchedRoom?.area_sqm ?? fallbackCategory?.area_sqm ?? 28,
      bedType: matchedRoom?.bed_type ?? fallbackCategory?.bed_type ?? 'Cama Queen',
      capacity: matchedRoom?.capacity ?? fallbackCategory?.max_capacity ?? 2,
      includedServices:
        matchedRoom?.included_services ??
        matchedAvailCat?.included_services ??
        fallbackCategory?.included_services ??
        [],
      nightlyRate,
      nights,
      estimatedTotal,
      isAvailableForCurrentDates: Boolean(matchedAvailCat),
      availableCount: matchedAvailCat?.available_count ?? 0,
    };
  }, [hotelData, availResult, selectedCategoryId, selectedRoomId, stayData]);

  const validateAndAdvanceStep = async (nextStep: 2 | 3 | 4) => {
    setBookingStepError('');
    if (nextStep === 2) {
      if (availResult && availResult.available_categories.length > 0 && !bookingSelectionSummary?.categoryId && !bookingSelectionSummary?.roomId) {
        setBookingStepError('Selecione um quarto ou categoria disponível para avançar.');
        return;
      }
      setBookingStep(2);
      return;
    }

    if (nextStep === 3) {
      if (!stayData.check_in_date || !stayData.check_out_date || stayData.check_out_date <= stayData.check_in_date) {
        setBookingStepError('A data de saída deve ser posterior à data de entrada.');
        return;
      }
      if (stayData.check_in_date < today) {
        setBookingStepError('A data de entrada não pode ser anterior à data de hoje.');
        return;
      }
      const res = await runAvailabilitySearch(
        {
          checkIn: stayData.check_in_date,
          checkOut: stayData.check_out_date,
          adults: stayData.adults,
          children: stayData.children,
          roomsCount: stayData.rooms_count,
          categoryId: 0,
        },
        false,
      );
      if (!res) {
        setBookingStepError('Não foi possível validar a disponibilidade para as datas informadas.');
        return;
      }
      if (res.available_categories.length === 0) {
        setBookingStepError('Não há quartos disponíveis para estas datas e capacidade. Ajuste as datas ou a quantidade de quartos.');
        return;
      }
      const targetCatId = bookingSelectionSummary?.categoryId || selectedCategoryId;
      const catStillAvail = targetCatId
        ? res.available_categories.find((c) => c.category_id === targetCatId)
        : null;
      if (!catStillAvail) {
        // Take user to Step 1 with refreshed available options for the new dates
        setSelectedCategoryId(res.available_categories[0].category_id);
        setSelectedRoomId(res.available_categories[0].available_rooms[0]?.id || 0);
        setBookingStep(1);
        setBookingStepError(
          targetCatId
            ? 'A tipologia anterior não está disponível para as novas datas. Selecione uma das opções disponíveis abaixo.'
            : 'Selecione uma das opções disponíveis para as datas escolhidas.',
        );
        return;
      }
      if (catStillAvail.available_rooms.length > 0 && !catStillAvail.available_rooms.some((r) => r.id === selectedRoomId)) {
        setSelectedRoomId(catStillAvail.available_rooms[0].id);
      }
      setBookingStep(3);
      return;
    }

    if (nextStep === 4) {
      if (guestData.full_name.trim().length < 3) {
        setBookingStepError('Informe o seu nome completo (mínimo 3 caracteres).');
        return;
      }
      if (guestData.nationality.trim().length < 2) {
        setBookingStepError('Informe a sua nacionalidade.');
        return;
      }
      const phoneDigits = guestData.phone.replace(/\D/g, '');
      if (phoneDigits.length < 7) {
        setBookingStepError('Informe um número de telefone válido com pelo menos 7 dígitos.');
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guestData.email.trim())) {
        setBookingStepError('Informe um endereço de e-mail válido.');
        return;
      }
      setBookingStep(4);
    }
  };

  const submitOnlineBooking = async () => {
    setBookingStepError('');
    if (!acceptRules) {
      setBookingStepError('Confirme que leu as condições de hospedagem e política de cancelamento.');
      return;
    }
    if (!bookingSelectionSummary) return;

    setSubmittingBooking(true);
    try {
      const payload = {
        check_in_date: stayData.check_in_date,
        check_out_date: stayData.check_out_date,
        adults: stayData.adults,
        children: stayData.children,
        rooms_count: stayData.rooms_count,
        category_id: bookingSelectionSummary.categoryId,
        room_id: stayData.rooms_count === 1 ? bookingSelectionSummary.roomId : undefined,
        full_name: guestData.full_name.trim(),
        nationality: guestData.nationality.trim(),
        doc_type: guestData.doc_type,
        doc_number: guestData.doc_number.trim(),
        phone: guestData.phone.trim(),
        email: guestData.email.trim(),
        address: guestData.address.trim(),
        country: guestData.country.trim() || 'Angola',
        city: guestData.city.trim(),
        special_requests: guestData.special_requests.trim(),
        idempotency_key: idempotencyKey,
        booking_token: bookingToken,
        form_started_at: formStartedAt,
        website_url: honeypot,
      };

      const res = await apiFetch<BookingConfirmationResult>('/api/public/reservations', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setConfirmation(res);
      setBookingStep(5);
      // Refresh availability in background so occupied rooms immediately reflect
      void runAvailabilitySearch(
        {
          checkIn: stayData.check_in_date,
          checkOut: stayData.check_out_date,
          adults: stayData.adults,
          children: stayData.children,
          roomsCount: stayData.rooms_count,
        },
        false,
      );
    } catch (err) {
      setBookingStepError(err instanceof Error ? err.message : 'Não foi possível enviar o pedido de reserva.');
    } finally {
      setSubmittingBooking(false);
    }
  };

  const handleLookupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLookupError('');
    setLookupResult(null);
    if (!lookupCode.trim() || !lookupContact.trim()) {
      setLookupError('Informe o código da reserva e o e-mail ou telefone.');
      return;
    }
    setLookupLoading(true);
    try {
      const qs = new URLSearchParams({
        code: lookupCode.trim(),
        contact: lookupContact.trim(),
      });
      const res = await apiFetch<{ reservation: LookupReservationResult }>(
        `/api/public/reservations/lookup?${qs.toString()}`,
      );
      setLookupResult(res.reservation);
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Reserva não encontrada.');
    } finally {
      setLookupLoading(false);
    }
  };

  const copyRefCode = (code: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2500);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#FAF9F5] dark:bg-[#060B14] gap-3">
        <div className="w-10 h-10 rounded-full border-2 border-[#B3883F] border-t-transparent animate-spin" />
        <p className="text-xs uppercase tracking-[0.2em] text-slate-500">A preparar o portal do hotel...</p>
      </div>
    );
  }

  if (loadError || !hotelData) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#FAF9F5] dark:bg-[#060B14] p-6 text-center gap-4">
        <p className="text-sm text-rose-600 dark:text-rose-400">{loadError || 'Erro ao carregar portal.'}</p>
        <div className="flex gap-3">
          <button type="button" onClick={loadHotel} className="hms-btn-primary">
            Tentar Novamente
          </button>
          <button type="button" onClick={onNavigateAdmin} className="hms-btn-secondary">
            Área Administrativa
          </button>
        </div>
      </div>
    );
  }

  const { hotel, categories, rooms } = hotelData;
  const heroPhoto = hotel.photos[heroSlideIdx] || hotel.photos[0];
  const logoSrc = sanitizeImageUrl(hotel.logo_url);
  const hotelInitial = hotel.hotel_name.trim().charAt(0).toUpperCase() || 'H';

  return (
    <div className="min-h-screen bg-[#FAF9F5] dark:bg-[#060B14] text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Sticky Luxury Navigation Header */}
      <header className="sticky top-0 z-40 bg-[#0A1628]/95 backdrop-blur-md border-b border-white/[0.08] text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 sm:h-18 flex items-center justify-between gap-4">
          <a href="#inicio" className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl border border-[#D1AC66]/50 bg-[#102038] flex items-center justify-center overflow-hidden shrink-0">
              {logoSrc ? (
                <img src={logoSrc} alt={hotel.hotel_name} className="w-full h-full object-contain p-0.5 bg-white/95" />
              ) : (
                <span className="font-display text-lg font-semibold text-[#D1AC66]">{hotelInitial}</span>
              )}
            </div>
            <div className="min-w-0">
              <span className="font-display font-semibold text-base sm:text-lg tracking-tight text-white block truncate">
                {hotel.hotel_name}
              </span>
              <span className="text-[10px] uppercase tracking-[0.18em] text-[#D1AC66] block truncate">
                {hotel.city}, {hotel.country}
              </span>
            </div>
          </a>

          {/* Desktop Navigation */}
          <nav className="hidden lg:flex items-center gap-7 text-xs font-medium text-slate-300">
            <a href="#quartos" className="hover:text-[#D1AC66] transition-colors">
              Quartos &amp; Suites
            </a>
            <a href="#servicos" className="hover:text-[#D1AC66] transition-colors">
              Serviços
            </a>
            <a href="#sobre" className="hover:text-[#D1AC66] transition-colors">
              O Hotel
            </a>
            <a href="#contactos" className="hover:text-[#D1AC66] transition-colors">
              Contactos
            </a>
            <button
              type="button"
              onClick={() => {
                setLookupResult(null);
                setLookupError('');
                setLookupOpen(true);
              }}
              className="hover:text-[#D1AC66] transition-colors cursor-pointer"
            >
              Consultar Reserva
            </button>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleDark}
              className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/[0.08] transition-colors"
              title="Alternar tema"
            >
              {darkMode ? <Sun className="w-4 h-4 text-[#D1AC66]" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onNavigateAdmin}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/15 bg-white/[0.05] hover:bg-white/[0.12] text-xs font-medium text-slate-200 transition-colors cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5 text-[#D1AC66]" />
              Área Administrativa
            </button>
            <button
              type="button"
              onClick={() => startBookingFlow()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#D1AC66] hover:bg-[#dfc082] text-[#060B14] text-xs font-bold tracking-wide transition-colors cursor-pointer"
            >
              Reservar Agora
            </button>
            <button
              type="button"
              onClick={() => setMobileNavOpen((v) => !v)}
              className="lg:hidden p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/[0.08]"
              aria-label="Abrir menu"
            >
              {mobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Nav Drawer */}
        {mobileNavOpen && (
          <div className="lg:hidden border-t border-white/10 bg-[#0A1628] px-4 py-4 space-y-2 text-sm">
            <a href="#quartos" onClick={() => setMobileNavOpen(false)} className="block py-2 text-slate-200">
              Quartos &amp; Suites
            </a>
            <a href="#servicos" onClick={() => setMobileNavOpen(false)} className="block py-2 text-slate-200">
              Serviços
            </a>
            <a href="#sobre" onClick={() => setMobileNavOpen(false)} className="block py-2 text-slate-200">
              O Hotel
            </a>
            <a href="#contactos" onClick={() => setMobileNavOpen(false)} className="block py-2 text-slate-200">
              Contactos
            </a>
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                setLookupOpen(true);
              }}
              className="block w-full text-left py-2 text-slate-200"
            >
              Consultar Reserva
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                onNavigateAdmin();
              }}
              className="flex items-center gap-2 w-full py-2 text-[#D1AC66] font-medium"
            >
              <Lock className="w-4 h-4" />
              Área Administrativa
            </button>
          </div>
        )}
      </header>

      {/* Hero Section with Floating Availability Search */}
      <section id="inicio" className="relative bg-[#0A1628] text-white">
        <div className="relative min-h-[520px] sm:min-h-[580px] flex items-center">
          <img
            src={heroPhoto?.url || '/src/assets/images/hotel_hero_exterior.jpg'}
            alt={heroPhoto?.title || hotel.hotel_name}
            className="absolute inset-0 w-full h-full object-cover opacity-55 transition-opacity duration-700"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#060B14] via-[#0A1628]/55 to-[#060B14]/70" />

          <div className="relative z-10 max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-16 sm:py-24">
            <div className="max-w-3xl space-y-5">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 backdrop-blur-md border border-white/15 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#D1AC66]">
                <Sparkles className="w-3.5 h-3.5" />
                Reserva Online Direta · Sem Conta Necessária
              </div>
              <h1 className="font-display text-3xl sm:text-5xl lg:text-6xl font-bold leading-[1.08] tracking-tight text-white">
                {hotel.hotel_name}
              </h1>
              <p className="text-base sm:text-xl text-slate-200 font-light leading-relaxed max-w-2xl">
                {hotel.hotel_tagline || hotel.hotel_description}
              </p>
              <div className="flex flex-wrap items-center gap-5 pt-2 text-xs text-slate-300">
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-[#D1AC66]" />
                  Check-in {hotel.checkin_time} · Check-out {hotel.checkout_time}
                </span>
                {hotel.address && (
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 text-[#D1AC66]" />
                    {hotel.address}
                  </span>
                )}
              </div>
            </div>

            {/* Availability Search Bar */}
            <form
              onSubmit={handleSearchSubmit}
              className="mt-10 bg-white dark:bg-[#0C1424] text-slate-900 dark:text-white rounded-2xl shadow-2xl border border-slate-200/80 dark:border-white/[0.1] p-4 sm:p-5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3.5 items-end">
                <div>
                  <label className="hms-label flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-[#B3883F]" />
                    Check-in
                  </label>
                  <input
                    type="date"
                    required
                    min={today}
                    value={searchForm.checkIn}
                    onChange={(e) => {
                      const nextIn = e.target.value;
                      setSearchForm((prev) => ({
                        ...prev,
                        checkIn: nextIn,
                        checkOut: prev.checkOut <= nextIn ? addDaysISO(nextIn, 1) : prev.checkOut,
                      }));
                    }}
                    className="hms-input font-mono"
                  />
                </div>

                <div>
                  <label className="hms-label flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-[#B3883F]" />
                    Check-out
                  </label>
                  <input
                    type="date"
                    required
                    min={addDaysISO(searchForm.checkIn, 1)}
                    value={searchForm.checkOut}
                    onChange={(e) => setSearchForm((prev) => ({ ...prev, checkOut: e.target.value }))}
                    className="hms-input font-mono"
                  />
                </div>

                <div>
                  <label className="hms-label flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-[#B3883F]" />
                    Adultos
                  </label>
                  <select
                    value={searchForm.adults}
                    onChange={(e) => setSearchForm((prev) => ({ ...prev, adults: Number(e.target.value) }))}
                    className="hms-input font-mono"
                  >
                    {[1, 2, 3, 4, 5, 6, 8, 10].map((n) => (
                      <option key={n} value={n}>
                        {n} {n === 1 ? 'Adulto' : 'Adultos'}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="hms-label">Crianças</label>
                  <select
                    value={searchForm.children}
                    onChange={(e) => setSearchForm((prev) => ({ ...prev, children: Number(e.target.value) }))}
                    className="hms-input font-mono"
                  >
                    {[0, 1, 2, 3, 4, 5, 6].map((n) => (
                      <option key={n} value={n}>
                        {n} {n === 1 ? 'Criança' : 'Crianças'}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="hms-label flex items-center gap-1.5">
                    <BedDouble className="w-3.5 h-3.5 text-[#B3883F]" />
                    Quartos
                  </label>
                  <select
                    value={searchForm.roomsCount}
                    onChange={(e) => setSearchForm((prev) => ({ ...prev, roomsCount: Number(e.target.value) }))}
                    className="hms-input font-mono"
                  >
                    {[1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        {n} {n === 1 ? 'Quarto' : 'Quartos'}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="submit"
                  disabled={searchingAvail}
                  className="h-[42px] px-5 rounded-xl bg-[#0A1628] hover:bg-[#132542] dark:bg-[#D1AC66] dark:hover:bg-[#dfc082] text-white dark:text-[#060B14] font-semibold text-xs tracking-wide inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Search className="w-4 h-4" />
                  {searchingAvail ? 'A verificar...' : 'Pesquisar Disponibilidade'}
                </button>
              </div>
              {availError && (
                <p className="mt-3 text-xs text-rose-600 dark:text-rose-400 font-medium">{availError}</p>
              )}
            </form>
          </div>
        </div>
      </section>

      {/* Main Content */}
      <main className="flex-1">
        {/* Room Catalog & Real-Time Availability Results */}
        <section id="quartos" ref={roomsSectionRef} className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 space-y-8">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div>
              <p className="text-[11px] uppercase tracking-[0.18em] text-[#B3883F] dark:text-[#D1AC66] font-semibold">
                {availResult ? 'Disponibilidade em Tempo Real' : 'Catálogo Oficial de Alojamento'}
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-bold text-[#0A1628] dark:text-white mt-1">
                {availResult
                  ? `Quartos Disponíveis (${formatDatePT(availResult.check_in_date)} → ${formatDatePT(availResult.check_out_date)})`
                  : 'Quartos & Suites do Hotel'}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 max-w-2xl">
                {availResult
                  ? `${availResult.nights} noite(s) · ${availResult.adults} adulto(s)${availResult.children > 0 ? `, ${availResult.children} criança(s)` : ''} · ${availResult.rooms_count} quarto(s). Tarifas calculadas automaticamente.`
                  : 'Consulte todas as tipologias disponíveis diretamente sincronizadas com o sistema do hotel.'}
              </p>
            </div>

            {availResult && (
              <button
                type="button"
                onClick={() => setAvailResult(null)}
                className="hms-btn-secondary self-start md:self-auto"
              >
                Ver Todas as Categorias
              </button>
            )}
          </div>

          {availResult ? (
            availResult.available_categories.length === 0 ? (
              <div className="hms-surface p-10 text-center space-y-3">
                <BedDouble className="w-10 h-10 mx-auto text-slate-400 opacity-60" />
                <h3 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                  Sem disponibilidade exata para os critérios selecionados
                </h3>
                <p className="text-sm text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
                  Não existem quartos livres que cumpram simultaneamente as datas e capacidade pretendidas. Tente alterar as datas, aumentar a quantidade de quartos ou explore o catálogo abaixo.
                </p>
                <div className="pt-2">
                  <button type="button" onClick={() => setAvailResult(null)} className="hms-btn-primary">
                    Explorar Catálogo Completo
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {availResult.available_categories.map((cat) => (
                  <div
                    key={cat.category_id}
                    className="hms-surface overflow-hidden flex flex-col sm:flex-row shadow-sm hover:shadow-md transition-shadow"
                  >
                    <div className="sm:w-56 md:w-64 relative h-56 sm:h-auto shrink-0 bg-slate-100 dark:bg-[#070D19]">
                      <img
                        src={sanitizeImageUrl(cat.image_url)}
                        alt={cat.category_name}
                        className="w-full h-full object-cover"
                      />
                      <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-emerald-600/95 text-white text-[11px] font-semibold shadow-sm">
                        {cat.available_count} disponível(is)
                      </span>
                    </div>

                    <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                      <div className="space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h3 className="font-display text-xl font-bold text-[#0A1628] dark:text-white">
                              {cat.category_name}
                            </h3>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                              {cat.description}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-3 text-xs text-slate-600 dark:text-slate-300 pt-1">
                          <span className="inline-flex items-center gap-1">
                            <Maximize2 className="w-3.5 h-3.5 text-[#B3883F]" />
                            {cat.area_sqm} m²
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Users className="w-3.5 h-3.5 text-[#B3883F]" />
                            Até {cat.max_capacity} hósp.
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <BedDouble className="w-3.5 h-3.5 text-[#B3883F]" />
                            {cat.bed_type}
                          </span>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          {cat.amenities.slice(0, 4).map((am) => (
                            <span
                              key={am}
                              className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-white/[0.06] text-[11px] text-slate-600 dark:text-slate-300"
                            >
                              {am}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="pt-3 border-t border-slate-100 dark:border-white/[0.07] flex flex-wrap items-end justify-between gap-3">
                        <div>
                          <span className="text-[11px] uppercase tracking-wider text-slate-400 block">
                            Total ({cat.nights} noite{cat.nights > 1 ? 's' : ''} · {availResult.rooms_count} quarto{availResult.rooms_count > 1 ? 's' : ''})
                          </span>
                          <p className="font-mono text-xl font-bold text-[#0A1628] dark:text-[#D1AC66] tabular-nums">
                            {formatCurrency(cat.estimated_total, currencySettings)}
                          </p>
                          <span className="text-[11px] text-slate-400 font-mono">
                            desde {formatCurrency(cat.nightly_rate_min, currencySettings)}/noite
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const fullCat = categories.find((c) => c.id === cat.category_id) || null;
                              setInspectCategory(fullCat);
                              setInspectRoom(cat.available_rooms[0] || null);
                              setGalleryIdx(0);
                            }}
                            className="hms-btn-secondary"
                          >
                            Detalhes
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              startBookingFlow({
                                categoryId: cat.category_id,
                                roomId: cat.available_rooms[0]?.id,
                              })
                            }
                            className="hms-btn-primary"
                          >
                            Reservar
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-2 gap-6">
              {categories.map((cat) => {
                const catRooms = rooms.filter((r) => r.category_id === cat.id);
                return (
                  <div
                    key={cat.id}
                    className="hms-surface overflow-hidden flex flex-col shadow-xs hover:shadow-md transition-all"
                  >
                    <div className="relative h-60 bg-slate-100 dark:bg-[#070D19] overflow-hidden">
                      <img
                        src={sanitizeImageUrl(cat.image_url)}
                        alt={cat.name}
                        className="w-full h-full object-cover hover:scale-[1.03] transition-transform duration-500"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
                      <div className="absolute bottom-4 left-5 right-5 flex items-end justify-between text-white">
                        <div>
                          <span className="text-[11px] uppercase tracking-[0.14em] text-[#D1AC66] font-semibold">
                            {cat.bookable_rooms} unidade(s) ativa(s)
                          </span>
                          <h3 className="font-display text-2xl font-bold leading-tight">{cat.name}</h3>
                        </div>
                        <div className="text-right">
                          <span className="text-[10px] uppercase tracking-wider text-slate-300 block">Desde</span>
                          <span className="font-mono text-lg font-bold text-white tabular-nums">
                            {formatCurrency(cat.base_price, currencySettings)}
                          </span>
                          <span className="text-[10px] text-slate-300 block">/ noite</span>
                        </div>
                      </div>
                    </div>

                    <div className="p-6 flex-1 flex flex-col justify-between gap-5">
                      <div className="space-y-4">
                        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                          {cat.description}
                        </p>

                        <div className="grid grid-cols-3 gap-2 py-3 px-3.5 rounded-xl bg-[#FAF9F5] dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06] text-xs">
                          <div>
                            <span className="text-[10px] uppercase tracking-wider text-slate-400 block">Dimensão</span>
                            <span className="font-semibold text-slate-800 dark:text-slate-200">{cat.area_sqm} m²</span>
                          </div>
                          <div>
                            <span className="text-[10px] uppercase tracking-wider text-slate-400 block">Capacidade</span>
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              Até {cat.max_capacity} hósp.
                            </span>
                          </div>
                          <div>
                            <span className="text-[10px] uppercase tracking-wider text-slate-400 block">Camas</span>
                            <span className="font-semibold text-slate-800 dark:text-slate-200 truncate block">
                              {cat.bed_type}
                            </span>
                          </div>
                        </div>

                        <div>
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                            Comodidades &amp; Regalias
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {cat.amenities.map((am) => (
                              <span
                                key={am}
                                className="px-2.5 py-1 rounded-full bg-slate-100 dark:bg-white/[0.06] text-xs text-slate-700 dark:text-slate-300"
                              >
                                {am}
                              </span>
                            ))}
                          </div>
                        </div>

                        {cat.included_services.length > 0 && (
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-emerald-700 dark:text-emerald-400">
                            {cat.included_services.map((srv) => (
                              <span key={srv} className="inline-flex items-center gap-1">
                                <Check className="w-3.5 h-3.5" />
                                {srv}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="pt-4 border-t border-slate-100 dark:border-white/[0.07] flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            setInspectCategory(cat);
                            setInspectRoom(catRooms[0] || null);
                            setGalleryIdx(0);
                          }}
                          className="hms-btn-secondary"
                        >
                          Ver Fotos &amp; Condições
                        </button>
                        <button
                          type="button"
                          onClick={() => startBookingFlow({ categoryId: cat.id, roomId: catRooms[0]?.id })}
                          className="hms-btn-primary"
                        >
                          Solicitar Reserva
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Additional Services Section */}
        <section id="servicos" className="bg-white dark:bg-[#0B1322] border-y border-slate-200/75 dark:border-white/[0.07] py-16">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
            <div className="max-w-2xl">
              <p className="text-[11px] uppercase tracking-[0.18em] text-[#B3883F] dark:text-[#D1AC66] font-semibold">
                Experiência Completa
              </p>
              <h2 className="font-display text-3xl font-bold text-[#0A1628] dark:text-white mt-1">
                Serviços &amp; Instalações do Hotel
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5">
                Comodidades pensadas para tornar a sua estadia produtiva, confortável e memorável.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {hotel.services.map((srv, idx) => (
                <div
                  key={`${srv.name}-${idx}`}
                  className="p-5 rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-[#FAF9F5] dark:bg-[#070D19] space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="w-9 h-9 rounded-xl bg-[#0A1628] dark:bg-[#D1AC66]/15 text-[#D1AC66] flex items-center justify-center">
                      {srv.name.toLowerCase().includes('wi-fi') ? (
                        <Wifi className="w-4 h-4" />
                      ) : srv.name.toLowerCase().includes('pequeno') ? (
                        <Coffee className="w-4 h-4" />
                      ) : (
                        <Compass className="w-4 h-4" />
                      )}
                    </div>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider ${
                        srv.included
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'
                      }`}
                    >
                      {srv.included ? 'Incluído' : 'Serviço Adicional'}
                    </span>
                  </div>
                  <h3 className="font-semibold text-slate-900 dark:text-white text-sm">{srv.name}</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{srv.description}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Hotel Presentation & Gallery */}
        <section id="sobre" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-5 space-y-5">
              <p className="text-[11px] uppercase tracking-[0.18em] text-[#B3883F] dark:text-[#D1AC66] font-semibold">
                Sobre Nós
              </p>
              <h2 className="font-display text-3xl font-bold text-[#0A1628] dark:text-white">
                {hotel.hotel_name}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {hotel.hotel_description ||
                  'Um refúgio urbano elegante pensado para viajantes exigentes, com atendimento personalizado, conforto superior e localização estratégica.'}
              </p>

              {(hotel.booking_rules || hotel.cancellation_policy) && (
                <div className="space-y-3 pt-2">
                  {hotel.booking_rules && (
                    <div className="p-4 rounded-xl bg-white dark:bg-[#0C1424] border border-slate-200/80 dark:border-white/[0.08] text-xs space-y-1">
                      <span className="font-semibold text-slate-900 dark:text-white block">Condições da Hospedagem</span>
                      <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{hotel.booking_rules}</p>
                    </div>
                  )}
                  {hotel.cancellation_policy && (
                    <div className="p-4 rounded-xl bg-white dark:bg-[#0C1424] border border-slate-200/80 dark:border-white/[0.08] text-xs space-y-1">
                      <span className="font-semibold text-slate-900 dark:text-white block">Política de Cancelamento</span>
                      <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{hotel.cancellation_policy}</p>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="lg:col-span-7 grid grid-cols-2 gap-4">
              {hotel.photos.slice(0, 4).map((photo, idx) => (
                <div
                  key={`${photo.url}-${idx}`}
                  className={`relative rounded-2xl overflow-hidden bg-slate-200 dark:bg-[#0C1424] ${
                    idx === 0 ? 'col-span-2 h-64' : 'h-44'
                  }`}
                >
                  <img src={photo.url} alt={photo.title} className="w-full h-full object-cover" />
                  <div className="absolute inset-x-0 bottom-0 p-3 bg-gradient-to-t from-black/75 to-transparent">
                    <p className="text-xs font-medium text-white">{photo.title}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Contacts & Location */}
        <section id="contactos" className="bg-[#0A1628] text-white py-16">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 md:grid-cols-3 gap-8">
            <div className="space-y-3">
              <p className="text-[11px] uppercase tracking-[0.18em] text-[#D1AC66] font-semibold">Contactos &amp; Localização</p>
              <h3 className="font-display text-2xl font-bold">{hotel.hotel_name}</h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                A nossa receção funciona 24 horas por dia para apoio a reservas, pedidos especiais e check-in.
              </p>
            </div>

            <div className="space-y-3 text-xs text-slate-200">
              <div className="flex items-start gap-2.5">
                <MapPin className="w-4 h-4 text-[#D1AC66] shrink-0 mt-0.5" />
                <span>{hotel.address || `${hotel.city}, ${hotel.country}`}</span>
              </div>
              <div className="flex items-center gap-2.5">
                <Phone className="w-4 h-4 text-[#D1AC66] shrink-0" />
                <span className="font-mono">{hotel.phone}</span>
              </div>
              <div className="flex items-center gap-2.5">
                <Mail className="w-4 h-4 text-[#D1AC66] shrink-0" />
                <span>{hotel.email}</span>
              </div>
              <div className="flex items-center gap-2.5">
                <Clock className="w-4 h-4 text-[#D1AC66] shrink-0" />
                <span>
                  Check-in: {hotel.checkin_time} · Check-out: {hotel.checkout_time}
                </span>
              </div>
            </div>

            <div className="space-y-3 flex flex-col justify-between">
              <div className="space-y-2">
                <p className="text-xs font-semibold text-white">Já efetuou um pedido de reserva?</p>
                <p className="text-xs text-slate-400">
                  Consulte o estado em tempo real usando o código de referência atribuído.
                </p>
              </div>
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={() => setLookupOpen(true)}
                  className="px-4 py-2 rounded-lg border border-white/20 hover:bg-white/10 text-xs font-semibold text-white transition-colors cursor-pointer"
                >
                  Consultar Reserva
                </button>
                <button
                  type="button"
                  onClick={onNavigateAdmin}
                  className="px-4 py-2 rounded-lg bg-[#D1AC66] hover:bg-[#dfc082] text-[#060B14] text-xs font-bold transition-colors cursor-pointer"
                >
                  Acesso Funcionários
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="bg-[#060B14] text-slate-400 py-5 px-4 text-center text-xs border-t border-white/[0.06]">
        © {new Date().getFullYear()} {hotel.hotel_name} · Sistema Integrado de Gestão &amp; Reservas Online
      </footer>

      {/* Room/Category Details Modal */}
      {inspectCategory && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-[#0C1424] border border-slate-200 dark:border-white/10 rounded-2xl max-w-3xl w-full overflow-hidden shadow-2xl my-auto">
            {(() => {
              const gallery =
                inspectRoom?.gallery && inspectRoom.gallery.length > 0
                  ? inspectRoom.gallery
                  : inspectCategory.gallery;
              const activePhoto = gallery[galleryIdx] || inspectCategory.image_url;
              return (
                <>
                  <div className="relative h-64 sm:h-80 bg-slate-900">
                    <img src={sanitizeImageUrl(activePhoto)} alt={inspectCategory.name} className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={() => setInspectCategory(null)}
                      className="absolute top-3 right-3 w-9 h-9 rounded-full bg-black/60 text-white flex items-center justify-center hover:bg-black/80 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                    {gallery.length > 1 && (
                      <div className="absolute inset-x-3 top-1/2 -translate-y-1/2 flex justify-between pointer-events-none">
                        <button
                          type="button"
                          onClick={() => setGalleryIdx((i) => (i - 1 + gallery.length) % gallery.length)}
                          className="pointer-events-auto w-9 h-9 rounded-full bg-black/55 text-white flex items-center justify-center hover:bg-black/80 cursor-pointer"
                        >
                          <ChevronLeft className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setGalleryIdx((i) => (i + 1) % gallery.length)}
                          className="pointer-events-auto w-9 h-9 rounded-full bg-black/55 text-white flex items-center justify-center hover:bg-black/80 cursor-pointer"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="p-6 space-y-5 max-h-[60vh] overflow-y-auto">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <span className="text-[11px] uppercase tracking-widest text-[#B3883F] dark:text-[#D1AC66] font-semibold">
                          Tipologia de Quarto
                        </span>
                        <h3 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                          {inspectCategory.name}
                        </h3>
                      </div>
                      <div className="text-right">
                        <span className="font-mono text-2xl font-bold text-[#0A1628] dark:text-[#D1AC66]">
                          {formatCurrency(inspectRoom?.price_per_night ?? inspectCategory.base_price, currencySettings)}
                        </span>
                        <span className="text-xs text-slate-400 block">por noite</span>
                      </div>
                    </div>

                    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                      {inspectRoom?.description || inspectCategory.description}
                    </p>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 rounded-xl bg-[#FAF9F5] dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.07] text-xs">
                      <div>
                        <span className="text-slate-400 block text-[10px] uppercase">Dimensão</span>
                        <strong>{inspectRoom?.area_sqm ?? inspectCategory.area_sqm} m²</strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px] uppercase">Capacidade</span>
                        <strong>Até {inspectRoom?.capacity ?? inspectCategory.max_capacity} hóspedes</strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px] uppercase">Camas</span>
                        <strong>{inspectRoom?.bed_type ?? inspectCategory.bed_type}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px] uppercase">Horários</span>
                        <strong>
                          {hotel.checkin_time} / {hotel.checkout_time}
                        </strong>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                      <div>
                        <h4 className="hms-label">Comodidades do Quarto</h4>
                        <ul className="space-y-1 text-slate-600 dark:text-slate-300">
                          {inspectCategory.amenities.map((a) => (
                            <li key={a} className="flex items-center gap-1.5">
                              <Check className="w-3.5 h-3.5 text-[#B3883F]" />
                              {a}
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <h4 className="hms-label">Serviços Incluídos</h4>
                        <ul className="space-y-1 text-slate-600 dark:text-slate-300">
                          {inspectCategory.included_services.map((s) => (
                            <li key={s} className="flex items-center gap-1.5">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                              {s}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    {(inspectCategory.conditions || hotel.booking_rules || hotel.cancellation_policy) && (
                      <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.07] text-xs space-y-1 text-slate-600 dark:text-slate-400">
                        <strong className="text-slate-800 dark:text-slate-200 block">Condições da Hospedagem</strong>
                        <p>{inspectCategory.conditions || hotel.booking_rules}</p>
                        {hotel.cancellation_policy && <p>{hotel.cancellation_policy}</p>}
                      </div>
                    )}

                    <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-white/[0.07]">
                      <button type="button" onClick={() => setInspectCategory(null)} className="hms-btn-secondary">
                        Fechar
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const cid = inspectCategory.id;
                          const rid = inspectRoom?.id;
                          setInspectCategory(null);
                          void startBookingFlow({ categoryId: cid, roomId: rid });
                        }}
                        className="hms-btn-primary"
                      >
                        Selecionar e Reservar
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* 5-Step Online Booking Modal (No Account Required) */}
      {bookingOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
          <div className="bg-white dark:bg-[#0C1424] border border-slate-200 dark:border-white/10 rounded-2xl max-w-4xl w-full overflow-hidden shadow-2xl my-auto flex flex-col max-h-[92vh]">
            {/* Modal Header + Stepper */}
            <div className="px-5 sm:px-7 py-4 bg-[#0A1628] text-white flex items-center justify-between gap-4 shrink-0">
              <div>
                <p className="text-[10px] uppercase tracking-[0.18em] text-[#D1AC66] font-semibold">
                  Reserva Online Direta · Sem Conta
                </p>
                <h3 className="font-display text-lg sm:text-xl font-bold">{hotel.hotel_name}</h3>
              </div>
              <button
                type="button"
                onClick={() => setBookingOpen(false)}
                className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-5 sm:px-7 py-3 bg-slate-50 dark:bg-[#070D19] border-b border-slate-200/80 dark:border-white/[0.07] shrink-0 overflow-x-auto">
              <div className="flex items-center justify-between min-w-[540px] gap-2">
                {BOOKING_STEPS.map((st, idx) => {
                  const isDone = bookingStep > st.id || (st.id === 5 && Boolean(confirmation));
                  const isCurrent = bookingStep === st.id;
                  return (
                    <div key={st.id} className="flex items-center gap-2 flex-1">
                      <span
                        className={`w-6 h-6 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 ${
                          isDone
                            ? 'bg-emerald-600 text-white'
                            : isCurrent
                              ? 'bg-[#0A1628] text-white dark:bg-[#D1AC66] dark:text-[#060B14]'
                              : 'bg-slate-200 text-slate-500 dark:bg-white/10 dark:text-slate-400'
                        }`}
                      >
                        {isDone ? <Check className="w-3.5 h-3.5" /> : st.id}
                      </span>
                      <span
                        className={`text-xs whitespace-nowrap ${
                          isCurrent
                            ? 'font-semibold text-slate-900 dark:text-white'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {st.title}
                      </span>
                      {idx < BOOKING_STEPS.length - 1 && (
                        <div className="h-px flex-1 bg-slate-200 dark:bg-white/10 mx-1" />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Step Body */}
            <div className="p-5 sm:p-7 overflow-y-auto flex-1 space-y-5">
              {bookingStepError && (
                <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 text-xs text-rose-700 dark:text-rose-300 font-medium flex items-start gap-2">
                  <Info className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{bookingStepError}</span>
                </div>
              )}

              {/* STEP 1: Choose Room / Category */}
              {bookingStep === 1 && (
                <div className="space-y-4">
                  <div>
                    <h4 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      Etapa 1 — Escolha o quarto ou categoria
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Opções disponíveis para {formatDatePT(stayData.check_in_date)} → {formatDatePT(stayData.check_out_date)} ({stayData.adults} adulto(s), {stayData.children} criança(s)).
                    </p>
                  </div>

                  {searchingAvail ? (
                    <p className="text-xs text-slate-500 py-6 text-center">A verificar disponibilidade em tempo real...</p>
                  ) : !availResult || availResult.available_categories.length === 0 ? (
                    <div className="p-6 rounded-xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/40 text-xs text-amber-800 dark:text-amber-200 space-y-2">
                      <p className="font-semibold">Não há quartos disponíveis para estas datas no momento.</p>
                      <p>Avance para a Etapa 2 para escolher novas datas de entrada e saída.</p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {availResult.available_categories.map((cat) => {
                        const isSelected = bookingSelectionSummary?.categoryId === cat.category_id;
                        return (
                          <div
                            key={cat.category_id}
                            onClick={() => {
                              setSelectedCategoryId(cat.category_id);
                              if (cat.available_rooms.length > 0) {
                                setSelectedRoomId(cat.available_rooms[0].id);
                              }
                            }}
                            className={`p-4 rounded-xl border transition-all cursor-pointer flex flex-col sm:flex-row gap-4 items-start sm:items-center ${
                              isSelected
                                ? 'border-[#B3883F] bg-[#B3883F]/5 dark:bg-[#D1AC66]/10 ring-1 ring-[#B3883F]'
                                : 'border-slate-200 dark:border-white/10 hover:border-slate-300'
                            }`}
                          >
                            <img
                              src={sanitizeImageUrl(cat.image_url)}
                              alt={cat.category_name}
                              className="w-full sm:w-28 h-24 rounded-lg object-cover shrink-0"
                            />
                            <div className="flex-1 min-w-0 space-y-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <h5 className="font-semibold text-slate-900 dark:text-white">{cat.category_name}</h5>
                                <span className="px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold">
                                  {cat.available_count} disponível(is)
                                </span>
                              </div>
                              <p className="text-xs text-slate-500 dark:text-slate-400">
                                {cat.area_sqm} m² · Até {cat.max_capacity} hóspedes · {cat.bed_type}
                              </p>
                              <div className="flex flex-wrap gap-1.5 pt-1">
                                {cat.included_services.slice(0, 3).map((s) => (
                                  <span key={s} className="text-[11px] text-emerald-700 dark:text-emerald-400">
                                    ✓ {s}
                                  </span>
                                ))}
                              </div>
                              {isSelected && stayData.rooms_count === 1 && cat.available_rooms.length > 1 && (
                                <div className="pt-2" onClick={(e) => e.stopPropagation()}>
                                  <label className="text-[11px] font-semibold text-slate-500 mr-2">Quarto específico:</label>
                                  <select
                                    value={selectedRoomId}
                                    onChange={(e) => setSelectedRoomId(Number(e.target.value))}
                                    className="px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#070D19]"
                                  >
                                    {cat.available_rooms.map((rm) => (
                                      <option key={rm.id} value={rm.id}>
                                        Quarto {rm.number} (Piso {rm.floor} · {formatCurrency(rm.price_per_night, currencySettings)}/noite)
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              )}
                            </div>
                            <div className="text-right shrink-0">
                              <p className="font-mono text-base font-bold text-[#0A1628] dark:text-[#D1AC66]">
                                {formatCurrency(cat.estimated_total, currencySettings)}
                              </p>
                              <span className="text-[11px] text-slate-400">
                                {cat.nights} noite(s)
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* STEP 2: Stay Details */}
              {bookingStep === 2 && (
                <div className="space-y-4">
                  <div>
                    <h4 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      Etapa 2 — Confirme os dados da hospedagem
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Ao avançar, o sistema volta a confirmar a disponibilidade em tempo real no servidor.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    <div>
                      <label className="hms-label">Data de Entrada (Check-in)</label>
                      <input
                        type="date"
                        required
                        min={today}
                        value={stayData.check_in_date}
                        onChange={(e) => {
                          const ci = e.target.value;
                          setStayData((s) => ({
                            ...s,
                            check_in_date: ci,
                            check_out_date: s.check_out_date <= ci ? addDaysISO(ci, 1) : s.check_out_date,
                          }));
                        }}
                        className="hms-input font-mono"
                      />
                    </div>
                    <div>
                      <label className="hms-label">Data de Saída (Check-out)</label>
                      <input
                        type="date"
                        required
                        min={addDaysISO(stayData.check_in_date, 1)}
                        value={stayData.check_out_date}
                        onChange={(e) => setStayData((s) => ({ ...s, check_out_date: e.target.value }))}
                        className="hms-input font-mono"
                      />
                    </div>
                    <div>
                      <label className="hms-label">Quantidade de Quartos</label>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={stayData.rooms_count}
                        onChange={(e) => setStayData((s) => ({ ...s, rooms_count: Math.max(1, Number(e.target.value)) }))}
                        className="hms-input font-mono"
                      />
                    </div>
                    <div>
                      <label className="hms-label">Adultos</label>
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={stayData.adults}
                        onChange={(e) => setStayData((s) => ({ ...s, adults: Math.max(1, Number(e.target.value)) }))}
                        className="hms-input font-mono"
                      />
                    </div>
                    <div>
                      <label className="hms-label">Crianças</label>
                      <input
                        type="number"
                        min={0}
                        max={20}
                        value={stayData.children}
                        onChange={(e) => setStayData((s) => ({ ...s, children: Math.max(0, Number(e.target.value)) }))}
                        className="hms-input font-mono"
                      />
                    </div>
                  </div>

                  {bookingSelectionSummary && (
                    <div className="p-4 rounded-xl bg-[#FAF9F5] dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-4 text-xs">
                      <div>
                        <span className="text-slate-400 block">Alojamento Selecionado</span>
                        <strong className="text-sm text-slate-900 dark:text-white">
                          {bookingSelectionSummary.categoryName}
                          {stayData.rooms_count === 1 && bookingSelectionSummary.roomNumber
                            ? ` — Quarto ${bookingSelectionSummary.roomNumber}`
                            : ''}
                        </strong>
                      </div>
                      <div className="text-right">
                        <span className="text-slate-400 block">
                          {bookingSelectionSummary.nights} noite(s) × {stayData.rooms_count} quarto(s)
                        </span>
                        <strong className="font-mono text-base text-[#0A1628] dark:text-[#D1AC66]">
                          {formatCurrency(bookingSelectionSummary.estimatedTotal, currencySettings)}
                        </strong>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* STEP 3: Guest Personal Data (No Account / No Password) */}
              {bookingStep === 3 && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                        Etapa 3 — Os seus dados pessoais
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Não é necessário criar conta nem palavra-passe. Estes dados são usados apenas para a sua reserva.
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Sem criação de conta
                    </span>
                  </div>

                  {/* Honeypot anti-spam trap */}
                  <div className="hidden" aria-hidden="true">
                    <label htmlFor="website_url_hp">Website</label>
                    <input
                      id="website_url_hp"
                      type="text"
                      tabIndex={-1}
                      autoComplete="off"
                      value={honeypot}
                      onChange={(e) => setHoneypot(e.target.value)}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="sm:col-span-2">
                      <label className="hms-label">Nome Completo *</label>
                      <input
                        type="text"
                        required
                        value={guestData.full_name}
                        onChange={(e) => setGuestData((g) => ({ ...g, full_name: e.target.value }))}
                        placeholder="Ex.: Ana Paula Domingos"
                        className="hms-input"
                      />
                    </div>
                    <div>
                      <label className="hms-label">Nacionalidade *</label>
                      <input
                        type="text"
                        required
                        value={guestData.nationality}
                        onChange={(e) => setGuestData((g) => ({ ...g, nationality: e.target.value }))}
                        placeholder="Ex.: Angolana"
                        className="hms-input"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="hms-label">Tipo Documento *</label>
                        <select
                          value={guestData.doc_type}
                          onChange={(e) => setGuestData((g) => ({ ...g, doc_type: e.target.value }))}
                          className="hms-input"
                        >
                          <option value="BI">BI</option>
                          <option value="Passaporte">Passaporte</option>
                          <option value="Cartão de Residente">C. Residente</option>
                          <option value="Carta de Condução">Carta Condução</option>
                        </select>
                      </div>
                      <div>
                        <label className="hms-label">Nº Documento</label>
                        <input
                          type="text"
                          value={guestData.doc_number}
                          onChange={(e) => setGuestData((g) => ({ ...g, doc_number: e.target.value }))}
                          placeholder="Opcional"
                          className="hms-input font-mono"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="hms-label">Telefone / WhatsApp *</label>
                      <input
                        type="tel"
                        required
                        value={guestData.phone}
                        onChange={(e) => setGuestData((g) => ({ ...g, phone: e.target.value }))}
                        placeholder="+244 923 000 000"
                        className="hms-input font-mono"
                      />
                    </div>
                    <div>
                      <label className="hms-label">E-mail *</label>
                      <input
                        type="email"
                        required
                        value={guestData.email}
                        onChange={(e) => setGuestData((g) => ({ ...g, email: e.target.value }))}
                        placeholder="nome@exemplo.com"
                        className="hms-input"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="hms-label">Endereço (Opcional)</label>
                      <input
                        type="text"
                        value={guestData.address}
                        onChange={(e) => setGuestData((g) => ({ ...g, address: e.target.value }))}
                        placeholder="Rua, bairro, cidade..."
                        className="hms-input"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="hms-label">Observações ou Pedidos Especiais (Opcional)</label>
                      <textarea
                        rows={2}
                        value={guestData.special_requests}
                        onChange={(e) => setGuestData((g) => ({ ...g, special_requests: e.target.value }))}
                        placeholder="Ex.: Chegada tardia, berço, preferência de andar alto..."
                        className="hms-input"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 4: Review Summary */}
              {bookingStep === 4 && bookingSelectionSummary && (
                <div className="space-y-5">
                  <div>
                    <h4 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      Etapa 4 — Reveja o seu pedido de reserva
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Confirme todas as informações antes de enviar o pedido para a receção do hotel.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
                    <div className="md:col-span-7 space-y-4">
                      <div className="p-4 rounded-xl border border-slate-200/80 dark:border-white/10 flex gap-4 items-center">
                        <img
                          src={sanitizeImageUrl(bookingSelectionSummary.photoUrl)}
                          alt={bookingSelectionSummary.categoryName}
                          className="w-24 h-20 rounded-lg object-cover shrink-0"
                        />
                        <div className="space-y-1 text-xs">
                          <span className="text-[10px] uppercase tracking-wider text-[#B3883F] font-semibold">
                            Alojamento Selecionado
                          </span>
                          <p className="font-display text-base font-bold text-slate-900 dark:text-white">
                            {bookingSelectionSummary.categoryName}
                            {stayData.rooms_count === 1 && bookingSelectionSummary.roomNumber
                              ? ` · Quarto ${bookingSelectionSummary.roomNumber}`
                              : ` (${stayData.rooms_count} quartos)`}
                          </p>
                          <p className="text-slate-500">
                            {bookingSelectionSummary.areaSqm} m² · {bookingSelectionSummary.bedType}
                          </p>
                        </div>
                      </div>

                      <div className="p-4 rounded-xl bg-[#FAF9F5] dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 grid grid-cols-2 gap-3 text-xs">
                        <div>
                          <span className="text-slate-400 block">Check-in</span>
                          <strong className="font-mono">{formatDatePT(stayData.check_in_date)} ({hotel.checkin_time})</strong>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Check-out</span>
                          <strong className="font-mono">{formatDatePT(stayData.check_out_date)} ({hotel.checkout_time})</strong>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Duração</span>
                          <strong>{bookingSelectionSummary.nights} noite(s)</strong>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Hóspedes</span>
                          <strong>
                            {stayData.adults} adulto(s){stayData.children > 0 ? `, ${stayData.children} criança(s)` : ''}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Tarifa por Noite</span>
                          <strong className="font-mono">{formatCurrency(bookingSelectionSummary.nightlyRate, currencySettings)}</strong>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Valor Total Estimado</span>
                          <strong className="font-mono text-sm text-[#0A1628] dark:text-[#D1AC66]">
                            {formatCurrency(bookingSelectionSummary.estimatedTotal, currencySettings)}
                          </strong>
                        </div>
                      </div>

                      {bookingSelectionSummary.includedServices.length > 0 && (
                        <div className="text-xs space-y-1">
                          <span className="hms-label">Serviços Incluídos</span>
                          <div className="flex flex-wrap gap-2">
                            {bookingSelectionSummary.includedServices.map((srv) => (
                              <span
                                key={srv}
                                className="px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                              >
                                ✓ {srv}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="md:col-span-5 space-y-4">
                      <div className="p-4 rounded-xl border border-slate-200/80 dark:border-white/10 text-xs space-y-2">
                        <span className="hms-label">Dados do Responsável</span>
                        <p className="font-semibold text-sm text-slate-900 dark:text-white">{guestData.full_name}</p>
                        <p className="text-slate-600 dark:text-slate-300">
                          {guestData.doc_type}{guestData.doc_number ? `: ${guestData.doc_number}` : ''} · {guestData.nationality}
                        </p>
                        <p className="font-mono text-slate-600 dark:text-slate-300">{guestData.phone}</p>
                        <p className="text-slate-600 dark:text-slate-300">{guestData.email}</p>
                        {guestData.address && <p className="text-slate-500">{guestData.address}</p>}
                        {guestData.special_requests && (
                          <p className="pt-1 border-t border-slate-100 dark:border-white/10 text-slate-500">
                            <strong>Pedidos:</strong> {guestData.special_requests}
                          </p>
                        )}
                      </div>

                      <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-800/40 text-xs text-amber-900 dark:text-amber-200">
                        <strong>Nota importante:</strong> O envio do pedido regista a solicitação como{' '}
                        <strong>Pendente</strong>. A reserva só fica garantida após confirmação pela receção do hotel.
                      </div>

                      <label className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={acceptRules}
                          onChange={(e) => setAcceptRules(e.target.checked)}
                          className="mt-0.5 rounded border-slate-300"
                        />
                        <span>
                          Concordo com as regras de hospedagem e política de cancelamento do {hotel.hotel_name}.
                        </span>
                      </label>
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 5: Submitted & Pending Confirmation */}
              {bookingStep === 5 && confirmation && (
                <div className="py-4 text-center max-w-xl mx-auto space-y-5">
                  <div className="w-14 h-14 rounded-2xl bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 flex items-center justify-center mx-auto">
                    <CheckCircle2 className="w-8 h-8" />
                  </div>
                  <div className="space-y-1.5">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 text-xs font-semibold">
                      Estado: Pendente · Aguarda Aprovação do Hotel
                    </span>
                    <h4 className="font-display text-2xl font-bold text-slate-900 dark:text-white pt-1">
                      Pedido de Reserva Recebido!
                    </h4>
                    <p className="text-sm text-slate-600 dark:text-slate-300">{confirmation.message}</p>
                  </div>

                  <div className="p-5 rounded-2xl bg-[#FAF9F5] dark:bg-[#070D19] border border-slate-200 dark:border-white/10 space-y-3">
                    <span className="text-[11px] uppercase tracking-[0.16em] text-slate-400 block">
                      Código de Referência da Reserva
                    </span>
                    <div className="flex items-center justify-center gap-2.5">
                      <span className="font-mono text-2xl font-bold tracking-wider text-[#0A1628] dark:text-[#D1AC66]">
                        {confirmation.code}
                      </span>
                      <button
                        type="button"
                        onClick={() => copyRefCode(confirmation.code)}
                        className="p-2 rounded-lg border border-slate-200 dark:border-white/10 hover:bg-white dark:hover:bg-white/5 cursor-pointer"
                        title="Copiar código"
                      >
                        {copiedCode ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                      </button>
                    </div>
                    {confirmation.reservations.length > 1 && (
                      <p className="text-xs text-slate-500 font-mono">
                        Códigos individuais: {confirmation.reservations.map((r) => r.code).join(' · ')}
                      </p>
                    )}
                    <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-200/70 dark:border-white/10 text-xs">
                      <div>
                        <span className="text-slate-400 block">Entrada</span>
                        <strong className="font-mono">{formatDatePT(confirmation.check_in_date)}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Saída</span>
                        <strong className="font-mono">{formatDatePT(confirmation.check_out_date)}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Total Estimado</span>
                        <strong className="font-mono">{formatCurrency(confirmation.total_amount, currencySettings)}</strong>
                      </div>
                    </div>
                  </div>

                  <div
                    className={`p-3.5 rounded-xl text-xs border text-left ${
                      confirmation.email_notification.sent
                        ? 'bg-emerald-50 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/40 text-emerald-800 dark:text-emerald-200'
                        : 'bg-slate-50 dark:bg-white/[0.04] border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <strong>Notificação por E-mail ({confirmation.email_notification.status}):</strong>{' '}
                    {confirmation.email_notification.message}
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-5 sm:px-7 py-4 border-t border-slate-200/80 dark:border-white/[0.07] bg-slate-50 dark:bg-[#070D19] flex items-center justify-between gap-3 shrink-0">
              {bookingStep < 5 ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      if (bookingStep === 1) setBookingOpen(false);
                      else setBookingStep((s) => (s - 1) as 1 | 2 | 3 | 4);
                    }}
                    className="hms-btn-secondary"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    {bookingStep === 1 ? 'Cancelar' : 'Voltar'}
                  </button>

                  {bookingStep < 4 ? (
                    <button
                      type="button"
                      disabled={searchingAvail}
                      onClick={() => validateAndAdvanceStep((bookingStep + 1) as 2 | 3 | 4)}
                      className="hms-btn-primary"
                    >
                      {searchingAvail ? 'A verificar...' : 'Continuar'}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={submittingBooking}
                      onClick={submitOnlineBooking}
                      className="px-6 py-2.5 rounded-xl bg-[#B3883F] hover:bg-[#9c7432] dark:bg-[#D1AC66] dark:hover:bg-[#dfc082] text-white dark:text-[#060B14] font-bold text-xs tracking-wide inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      {submittingBooking ? 'A enviar pedido...' : 'Enviar Pedido de Reserva'}
                    </button>
                  )}
                </>
              ) : (
                <div className="w-full flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setBookingOpen(false);
                      setLookupCode(confirmation?.code || '');
                      setLookupContact(guestData.email || guestData.phone);
                      setLookupOpen(true);
                    }}
                    className="hms-btn-secondary"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Acompanhar Estado da Reserva
                  </button>
                  <button type="button" onClick={() => setBookingOpen(false)} className="hms-btn-primary">
                    Concluir
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Lookup Booking Status Modal */}
      {lookupOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#0C1424] border border-slate-200 dark:border-white/10 rounded-2xl max-w-lg w-full p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] uppercase tracking-widest text-[#B3883F] font-semibold">
                  Acompanhamento Online
                </p>
                <h3 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                  Consultar Estado da Reserva
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setLookupOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleLookupSubmit} className="space-y-3.5">
              <div>
                <label className="hms-label">Código da Reserva</label>
                <input
                  type="text"
                  required
                  value={lookupCode}
                  onChange={(e) => setLookupCode(e.target.value.toUpperCase())}
                  placeholder="Ex.: RES-2026-0009"
                  className="hms-input font-mono"
                />
              </div>
              <div>
                <label className="hms-label">E-mail ou Telefone utilizado no pedido</label>
                <input
                  type="text"
                  required
                  value={lookupContact}
                  onChange={(e) => setLookupContact(e.target.value)}
                  placeholder="nome@exemplo.com ou +244..."
                  className="hms-input"
                />
              </div>
              {lookupError && <p className="text-xs text-rose-600 dark:text-rose-400">{lookupError}</p>}
              <button type="submit" disabled={lookupLoading} className="hms-btn-primary w-full justify-center">
                {lookupLoading ? 'A consultar...' : 'Consultar Estado'}
              </button>
            </form>

            {lookupResult && (
              <div className="p-4 rounded-xl bg-[#FAF9F5] dark:bg-[#070D19] border border-slate-200 dark:border-white/10 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-sm">{lookupResult.code}</span>
                  <span
                    className={`px-2.5 py-0.5 rounded-full font-semibold ${
                      lookupResult.status === 'Confirmada' || lookupResult.status === 'Em hospedagem'
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300'
                        : lookupResult.status === 'Pendente'
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                          : 'bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300'
                    }`}
                  >
                    {lookupResult.status}
                  </span>
                </div>
                <p>
                  <strong>Hóspede:</strong> {lookupResult.guest_name}
                </p>
                <p>
                  <strong>Alojamento:</strong> {lookupResult.category_name} · Quarto {lookupResult.room_number}
                </p>
                <p>
                  <strong>Estadia:</strong> {formatDatePT(lookupResult.check_in_date)} →{' '}
                  {formatDatePT(lookupResult.check_out_date)} ({lookupResult.nights} noite(s))
                </p>
                <p>
                  <strong>Total:</strong>{' '}
                  <span className="font-mono font-semibold">
                    {formatCurrency(lookupResult.total_room_amount, currencySettings)}
                  </span>
                </p>
                {lookupResult.rejection_reason && (
                  <p className="text-rose-600 dark:text-rose-400">
                    <strong>Motivo da recusa:</strong> {lookupResult.rejection_reason}
                  </p>
                )}
                {lookupResult.cancellation_reason && (
                  <p className="text-amber-700 dark:text-amber-300">
                    <strong>Motivo do cancelamento:</strong> {lookupResult.cancellation_reason}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
