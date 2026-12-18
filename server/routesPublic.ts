import crypto from 'node:crypto';
import type { Express, NextFunction, Request, Response } from 'express';
import { asyncHandler, HttpError } from './auth.ts';
import { db, luandaToday, withTransaction } from './db.ts';
import { dispatchReservationEmail } from './emailService.ts';
import { normalizePhone, recordReservationHistory } from './hotelIntegration.ts';
import { getStorageProvider, parseStorageRef } from './storage/index.ts';
import { isIsoDateString, parseNumberInRange, parsePositiveIntId } from './validation.ts';

const PUBLIC_TOKEN_SECRET =
  process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function diffNights(checkIn: string, checkOut: string): number {
  const a = new Date(`${checkIn}T00:00:00Z`).getTime();
  const b = new Date(`${checkOut}T00:00:00Z`).getTime();
  return Math.max(1, Math.round((b - a) / 86400000));
}

function formatMoneyForEmail(amountAoa: number, currency = 'AOA', rates: Record<string, number> = { AOA: 1 }): string {
  const rate = rates[currency] ?? 1;
  const converted = (Number(amountAoa) || 0) * rate;
  if (currency === 'AOA') {
    return `${new Intl.NumberFormat('pt-PT', { minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(Math.round(converted))} AOA`;
  }
  return new Intl.NumberFormat('pt-PT', { style: 'currency', currency }).format(converted);
}

async function resolvePublicAssetUrl(rawUrl: string | null | undefined): Promise<string> {
  if (!rawUrl) return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('storage://private/')) return '';
  if (trimmed.startsWith('storage://public/')) {
    const parsed = parseStorageRef(trimmed);
    if (!parsed || parsed.visibility !== 'public') return '';
    try {
      return await getStorageProvider().getFileUrl('public', parsed.key);
    } catch {
      return `/api/storage/public/${parsed.key}`;
    }
  }
  if (trimmed.startsWith('/') || /^https?:\/\//i.test(trimmed) || /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)) {
    return trimmed;
  }
  return '';
}

function signBookingFormToken(): string {
  const issuedAt = Date.now();
  const nonce = crypto.randomBytes(8).toString('hex');
  const payload = Buffer.from(JSON.stringify({ ts: issuedAt, n: nonce })).toString('base64url');
  const sig = crypto.createHmac('sha256', PUBLIC_TOKEN_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyBookingFormToken(token: string): { valid: boolean; reason?: string } {
  const parts = token.split('.');
  if (parts.length !== 2) return { valid: false, reason: 'Token de formulário inválido.' };
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', PUBLIC_TOKEN_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, reason: 'Assinatura de segurança do formulário inválida.' };
  }
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { ts?: number };
    if (!decoded || typeof decoded.ts !== 'number') {
      return { valid: false, reason: 'Token de formulário malformado.' };
    }
    const ageMs = Date.now() - decoded.ts;
    if (ageMs < 0 || ageMs > 12 * 3600 * 1000) {
      return { valid: false, reason: 'O formulário expirou. Atualize a página e tente novamente.' };
    }
    return { valid: true };
  } catch {
    return { valid: false, reason: 'Token de formulário inválido.' };
  }
}

function createPublicRateLimiter(maxRequests: number, windowMs: number, message: string) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits.entries()) {
      if (v.resetAt <= now) hits.delete(k);
    }
  }, windowMs);
  cleanup.unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const cur = hits.get(ip);
    if (!cur || cur.resetAt <= now) {
      hits.set(ip, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    if (cur.count >= maxRequests) {
      res.status(429).json({ error: message });
      return;
    }
    cur.count += 1;
    next();
  };
}

function hashClientIp(req: Request): string {
  const ip = req.ip || req.socket.remoteAddress || '';
  if (!ip) return '';
  return crypto.createHash('sha256').update(ip).digest('hex').slice(0, 24);
}

const DEFAULT_SERVICES = [
  {
    name: 'Pequeno-Almoço Buffet',
    description: 'Servido diariamente no restaurante principal com opções locais e internacionais.',
    included: true,
  },
  {
    name: 'Wi-Fi Fibra de Alta Velocidade',
    description: 'Ligação rápida e estável em todos os quartos e áreas comuns.',
    included: true,
  },
  {
    name: 'Receção & Concierge 24h',
    description: 'Apoio permanente para check-in, reservas e recomendações locais.',
    included: true,
  },
  {
    name: 'Transfer Aeroporto',
    description: 'Transporte privativo de/para o aeroporto sob reserva prévia.',
    included: false,
  },
];

export function registerPublicRoutes(app: Express): void {
  const availabilityLimiter = createPublicRateLimiter(
    90,
    60 * 1000,
    'Demasiadas pesquisas de disponibilidade em pouco tempo. Aguarde um momento.',
  );
  const bookingMax = Number(process.env.PUBLIC_BOOKING_RATE_LIMIT_MAX) || 20;
  const bookingLimiter = createPublicRateLimiter(
    bookingMax,
    15 * 60 * 1000,
    'Demasiados pedidos de reserva enviados a partir desta ligação. Aguarde alguns minutos.',
  );

  // Public hotel profile, catalog of categories & rooms (ZERO guest PII or admin fields)
  app.get(
    '/api/public/hotel',
    asyncHandler(async (_req, res) => {
      const settingsRow = await db.get<Record<string, unknown>>(
        `SELECT hotel_name, logo_url, address, phone, whatsapp, email, city, country,
                currency, exchange_rates_json, timezone, checkin_time, checkout_time,
                cancellation_policy, booking_rules, hotel_tagline, hotel_description,
                hotel_photos_json, hotel_services_json
         FROM hotel_settings WHERE id = 1`,
      );

      const categoryRows = await db.all<Record<string, unknown>>(
        `SELECT id, name, description, base_price, max_capacity, default_beds,
                amenities_json, image_url, area_sqm, bed_type, included_services_json,
                gallery_json, conditions
         FROM room_categories
         ORDER BY base_price ASC, id ASC`,
      );

      const roomRows = await db.all<Record<string, unknown>>(
        `SELECT r.id, r.number, r.category_id, rc.name as category_name, r.floor, r.location_wing,
                r.capacity, r.beds, r.price_per_night, r.status, r.features_json, r.photo_url,
                COALESCE(NULLIF(r.area_sqm, 0), rc.area_sqm, 28) as area_sqm,
                COALESCE(NULLIF(trim(r.bed_type), ''), rc.bed_type, 'Cama Queen') as bed_type,
                COALESCE(NULLIF(trim(r.public_description), ''), rc.description, '') as public_description,
                r.gallery_json as room_gallery_json,
                rc.gallery_json as category_gallery_json,
                rc.image_url as category_image_url,
                rc.amenities_json as category_amenities_json,
                rc.included_services_json as category_included_services_json,
                rc.conditions as category_conditions
         FROM rooms r
         JOIN room_categories rc ON rc.id = r.category_id
         ORDER BY r.price_per_night ASC, r.floor ASC, r.number ASC`,
      );

      const rawPhotos = parseJson<Array<{ title?: string; url?: string }>>(
        settingsRow?.hotel_photos_json as string,
        [],
      );
      const resolvedPhotos = (
        await Promise.all(
          rawPhotos.map(async (p) => ({
            title: String(p?.title || '').trim() || 'Instalações do Hotel',
            url: await resolvePublicAssetUrl(p?.url),
          })),
        )
      ).filter((p) => Boolean(p.url));

      if (resolvedPhotos.length === 0) {
        resolvedPhotos.push(
          { title: 'Fachada & Exterior', url: '/src/assets/images/hotel_hero_exterior.jpg' },
          { title: 'Átrio & Receção', url: '/src/assets/images/hotel_hero_lobby_1797092823132.jpg' },
        );
      }

      const rawServices = parseJson<Array<{ name?: string; description?: string; included?: boolean }>>(
        settingsRow?.hotel_services_json as string,
        [],
      );
      const services =
        rawServices.length > 0
          ? rawServices
              .filter((s) => s?.name)
              .map((s) => ({
                name: String(s.name),
                description: String(s.description || ''),
                included: Boolean(s.included),
              }))
          : DEFAULT_SERVICES;

      const roomsByCat = new Map<number, Array<Record<string, unknown>>>();
      for (const rm of roomRows) {
        const cid = Number(rm.category_id);
        const arr = roomsByCat.get(cid) || [];
        arr.push(rm);
        roomsByCat.set(cid, arr);
      }

      const categories = await Promise.all(
        categoryRows.map(async (c) => {
          const catId = Number(c.id);
          const catRooms = roomsByCat.get(catId) || [];
          const bookableRooms = catRooms.filter(
            (r) => r.status !== 'Em manutenção' && r.status !== 'Bloqueado',
          ).length;

          const mainImg = await resolvePublicAssetUrl(c.image_url as string);
          const rawGallery = parseJson<string[]>(c.gallery_json as string, []);
          const resolvedGallery = (
            await Promise.all(rawGallery.map((g) => resolvePublicAssetUrl(g)))
          ).filter(Boolean);
          if (mainImg && !resolvedGallery.includes(mainImg)) {
            resolvedGallery.unshift(mainImg);
          }

          return {
            id: catId,
            name: String(c.name || ''),
            description: String(c.description || ''),
            base_price: Number(c.base_price || 0),
            max_capacity: Number(c.max_capacity || 2),
            default_beds: Number(c.default_beds || 1),
            area_sqm: Number(c.area_sqm || 28),
            bed_type: String(c.bed_type || 'Cama Queen'),
            amenities: parseJson<string[]>(c.amenities_json as string, []),
            included_services: parseJson<string[]>(c.included_services_json as string, []),
            image_url: mainImg || resolvedGallery[0] || '/src/assets/images/room_standard_1797092823439.jpg',
            gallery:
              resolvedGallery.length > 0
                ? resolvedGallery
                : [mainImg || '/src/assets/images/room_standard_1797092823439.jpg'],
            conditions: String(c.conditions || settingsRow?.booking_rules || ''),
            total_rooms: catRooms.length,
            bookable_rooms: bookableRooms,
          };
        }),
      );

      const rooms = await Promise.all(
        roomRows
          .filter((r) => r.status !== 'Em manutenção' && r.status !== 'Bloqueado')
          .map(async (r) => {
            const roomImg = await resolvePublicAssetUrl(r.photo_url as string);
            const catImg = await resolvePublicAssetUrl(r.category_image_url as string);
            const rawRoomGallery = parseJson<string[]>(r.room_gallery_json as string, []);
            const rawCatGallery = parseJson<string[]>(r.category_gallery_json as string, []);
            const resolvedGallery = (
              await Promise.all([...rawRoomGallery, ...rawCatGallery].map((g) => resolvePublicAssetUrl(g)))
            ).filter(Boolean);
            const primaryPhoto = roomImg || catImg || resolvedGallery[0] || '/src/assets/images/room_standard_1797092823439.jpg';
            const mergedGallery = Array.from(new Set([primaryPhoto, ...resolvedGallery]));
            const roomFeatures = parseJson<string[]>(r.features_json as string, []);
            const catAmenities = parseJson<string[]>(r.category_amenities_json as string, []);

            return {
              id: Number(r.id),
              number: String(r.number),
              category_id: Number(r.category_id),
              category_name: String(r.category_name),
              floor: Number(r.floor),
              location_wing: String(r.location_wing || ''),
              capacity: Number(r.capacity),
              beds: Number(r.beds),
              area_sqm: Number(r.area_sqm || 28),
              bed_type: String(r.bed_type || 'Cama Queen'),
              price_per_night: Number(r.price_per_night),
              features: Array.from(new Set([...roomFeatures, ...catAmenities])),
              included_services: parseJson<string[]>(r.category_included_services_json as string, []),
              photo_url: primaryPhoto,
              gallery: mergedGallery,
              description: String(r.public_description || ''),
              conditions: String(r.category_conditions || settingsRow?.booking_rules || ''),
            };
          }),
      );

      res.json({
        hotel: {
          hotel_name: String(settingsRow?.hotel_name || 'Aurelia Hotel'),
          hotel_tagline: String(settingsRow?.hotel_tagline || 'Hospitalidade & Conforto'),
          hotel_description: String(settingsRow?.hotel_description || ''),
          logo_url: await resolvePublicAssetUrl(settingsRow?.logo_url as string),
          address: String(settingsRow?.address || ''),
          city: String(settingsRow?.city || 'Luanda'),
          country: String(settingsRow?.country || 'Angola'),
          phone: String(settingsRow?.phone || ''),
          whatsapp: String(settingsRow?.whatsapp || settingsRow?.phone || ''),
          email: String(settingsRow?.email || ''),
          currency: String(settingsRow?.currency || 'AOA'),
          exchange_rates: parseJson(settingsRow?.exchange_rates_json as string, { AOA: 1, USD: 0.00108, EUR: 0.00101 }),
          timezone: String(settingsRow?.timezone || 'Africa/Luanda'),
          checkin_time: String(settingsRow?.checkin_time || '14:00'),
          checkout_time: String(settingsRow?.checkout_time || '12:00'),
          cancellation_policy: String(settingsRow?.cancellation_policy || ''),
          booking_rules: String(settingsRow?.booking_rules || ''),
          photos: resolvedPhotos,
          services,
        },
        categories,
        rooms,
        booking_token: signBookingFormToken(),
      });
    }),
  );

  // Real-time public availability search
  app.get(
    '/api/public/availability',
    availabilityLimiter,
    asyncHandler(async (req, res) => {
      const checkIn = typeof req.query.checkIn === 'string' ? req.query.checkIn.trim() : '';
      const checkOut = typeof req.query.checkOut === 'string' ? req.query.checkOut.trim() : '';
      const adults = Math.round(parseNumberInRange(req.query.adults, 1, 20, 'Número de adultos', 1));
      const children = Math.round(parseNumberInRange(req.query.children, 0, 20, 'Número de crianças', 0));
      const roomsCount = Math.round(parseNumberInRange(req.query.roomsCount, 1, 10, 'Quantidade de quartos', 1));
      const categoryId = req.query.categoryId ? parsePositiveIntId(req.query.categoryId, 'Categoria') : null;

      const today = luandaToday();
      if (!isIsoDateString(checkIn) || !isIsoDateString(checkOut)) {
        res.status(400).json({ error: 'Informe datas válidas de entrada e saída (AAAA-MM-DD).' });
        return;
      }
      if (checkIn < today) {
        res.status(400).json({ error: 'A data de entrada não pode ser anterior à data de hoje.' });
        return;
      }
      if (checkOut <= checkIn) {
        res.status(400).json({ error: 'A data de saída deve ser posterior à data de entrada.' });
        return;
      }
      const nights = diffNights(checkIn, checkOut);
      if (nights > 90) {
        res.status(400).json({ error: 'Para estadias superiores a 90 noites, contacte diretamente a receção.' });
        return;
      }

      const totalGuests = adults + children;

      let sql = `
        SELECT r.id, r.number, r.category_id, rc.name as category_name, rc.description as category_description,
               rc.base_price as category_base_price, rc.max_capacity as category_max_capacity,
               rc.default_beds as category_default_beds, rc.image_url as category_image_url,
               rc.amenities_json as category_amenities_json, rc.included_services_json as category_included_services_json,
               rc.gallery_json as category_gallery_json, rc.conditions as category_conditions,
               r.floor, r.location_wing, r.capacity, r.beds, r.price_per_night, r.features_json, r.photo_url,
               COALESCE(NULLIF(r.area_sqm, 0), rc.area_sqm, 28) as area_sqm,
               COALESCE(NULLIF(trim(r.bed_type), ''), rc.bed_type, 'Cama Queen') as bed_type,
               COALESCE(NULLIF(trim(r.public_description), ''), rc.description, '') as public_description,
               r.gallery_json as room_gallery_json
        FROM rooms r
        JOIN room_categories rc ON rc.id = r.category_id
        WHERE r.status NOT IN ('Em manutenção', 'Bloqueado')
          AND r.id NOT IN (
            SELECT DISTINCT room_id FROM maintenance_tickets
            WHERE room_id IS NOT NULL AND status IN ('Aberto', 'Em Progresso')
          )
          AND r.id NOT IN (
            SELECT room_id FROM reservations
            WHERE status IN ('Pendente', 'Confirmada', 'Em hospedagem')
              AND check_in_date < $1 AND check_out_date > $2
          )
          AND r.id NOT IN (
            SELECT room_id FROM stays
            WHERE status = 'Ativa'
              AND substr(check_in_at, 1, 10) < $1 AND expected_check_out_date > $2
          )
      `;
      const params: Array<string | number> = [checkOut, checkIn];
      if (categoryId) {
        params.push(categoryId);
        sql += ` AND r.category_id = $${params.length}`;
      }
      sql += ` ORDER BY r.price_per_night ASC, r.capacity DESC, r.number ASC`;

      const rows = await db.all<Record<string, unknown>>(sql, params);
      const settingsRow = await db.get<{ booking_rules: string }>(`SELECT booking_rules FROM hotel_settings WHERE id = 1`);

      const grouped = new Map<
        number,
        {
          meta: Record<string, unknown>;
          rooms: Array<{
            id: number;
            number: string;
            category_id: number;
            category_name: string;
            floor: number;
            location_wing: string;
            capacity: number;
            beds: number;
            area_sqm: number;
            bed_type: string;
            price_per_night: number;
            features: string[];
            included_services: string[];
            photo_url: string;
            gallery: string[];
            description: string;
            conditions: string;
          }>;
        }
      >();

      for (const r of rows) {
        const cid = Number(r.category_id);
        const roomImg = await resolvePublicAssetUrl(r.photo_url as string);
        const catImg = await resolvePublicAssetUrl(r.category_image_url as string);
        const rawRoomGallery = parseJson<string[]>(r.room_gallery_json as string, []);
        const rawCatGallery = parseJson<string[]>(r.category_gallery_json as string, []);
        const resolvedGallery = (
          await Promise.all([...rawRoomGallery, ...rawCatGallery].map((g) => resolvePublicAssetUrl(g)))
        ).filter(Boolean);
        const primaryPhoto = roomImg || catImg || resolvedGallery[0] || '/src/assets/images/room_standard_1797092823439.jpg';
        const roomFeatures = parseJson<string[]>(r.features_json as string, []);
        const catAmenities = parseJson<string[]>(r.category_amenities_json as string, []);

        const mapped = {
          id: Number(r.id),
          number: String(r.number),
          category_id: cid,
          category_name: String(r.category_name),
          floor: Number(r.floor),
          location_wing: String(r.location_wing || ''),
          capacity: Number(r.capacity),
          beds: Number(r.beds),
          area_sqm: Number(r.area_sqm || 28),
          bed_type: String(r.bed_type || 'Cama Queen'),
          price_per_night: Number(r.price_per_night),
          features: Array.from(new Set([...roomFeatures, ...catAmenities])),
          included_services: parseJson<string[]>(r.category_included_services_json as string, []),
          photo_url: primaryPhoto,
          gallery: Array.from(new Set([primaryPhoto, ...resolvedGallery])),
          description: String(r.public_description || ''),
          conditions: String(r.category_conditions || settingsRow?.booking_rules || ''),
        };

        const bucket = grouped.get(cid);
        if (!bucket) {
          grouped.set(cid, { meta: r, rooms: [mapped] });
        } else {
          bucket.rooms.push(mapped);
        }
      }

      const availableCategories: Array<Record<string, unknown>> = [];
      const matchingRooms: Array<Record<string, unknown>> = [];

      for (const [cid, entry] of grouped.entries()) {
        const { meta, rooms: catRooms } = entry;
        // For single room, filter to rooms that individually accommodate totalGuests;
        // for multiple rooms, allow rooms whose combined capacity (top N rooms) meets totalGuests.
        const eligibleRooms =
          roomsCount === 1
            ? catRooms.filter((rm) => rm.capacity >= totalGuests)
            : catRooms;

        if (eligibleRooms.length < roomsCount) {
          continue;
        }

        const topRoomsByCap = [...eligibleRooms]
          .sort((a, b) => b.capacity - a.capacity || a.price_per_night - b.price_per_night)
          .slice(0, roomsCount);
        const combinedCapacity = topRoomsByCap.reduce((sum, rm) => sum + rm.capacity, 0);
        if (combinedCapacity < totalGuests) {
          continue;
        }

        const prices = eligibleRooms.map((rm) => rm.price_per_night);
        const minRate = Math.min(...prices);
        const maxRate = Math.max(...prices);
        const selectedForEstimate = [...eligibleRooms]
          .sort((a, b) => a.price_per_night - b.price_per_night)
          .slice(0, roomsCount);
        const estimatedTotal = selectedForEstimate.reduce((sum, rm) => sum + rm.price_per_night * nights, 0);

        const catImg = await resolvePublicAssetUrl(meta.category_image_url as string);
        const catGallery = (
          await Promise.all(parseJson<string[]>(meta.category_gallery_json as string, []).map((g) => resolvePublicAssetUrl(g)))
        ).filter(Boolean);

        availableCategories.push({
          category_id: cid,
          category_name: String(meta.category_name),
          description: String(meta.category_description || ''),
          base_price: Number(meta.category_base_price || minRate),
          nightly_rate_min: minRate,
          nightly_rate_max: maxRate,
          max_capacity: Number(meta.category_max_capacity || 2),
          default_beds: Number(meta.category_default_beds || 1),
          area_sqm: Number(meta.area_sqm || 28),
          bed_type: String(meta.bed_type || 'Cama Queen'),
          amenities: parseJson<string[]>(meta.category_amenities_json as string, []),
          included_services: parseJson<string[]>(meta.category_included_services_json as string, []),
          image_url: catImg || eligibleRooms[0]?.photo_url || '/src/assets/images/room_standard_1797092823439.jpg',
          gallery: Array.from(new Set([catImg, ...catGallery, ...(eligibleRooms[0]?.gallery || [])].filter(Boolean))),
          conditions: String(meta.category_conditions || settingsRow?.booking_rules || ''),
          available_count: eligibleRooms.length,
          can_fulfill_request: true,
          nights,
          estimated_total: estimatedTotal,
          available_rooms: eligibleRooms,
        });

        for (const rm of eligibleRooms) {
          matchingRooms.push({
            ...rm,
            nights,
            total_price: rm.price_per_night * nights,
          });
        }
      }

      res.json({
        check_in_date: checkIn,
        check_out_date: checkOut,
        nights,
        adults,
        children,
        rooms_count: roomsCount,
        total_guests: totalGuests,
        available_categories: availableCategories,
        available_rooms: matchingRooms,
        booking_token: signBookingFormToken(),
      });
    }),
  );

  // Submit public online booking request (NO authentication required)
  app.post(
    '/api/public/reservations',
    bookingLimiter,
    asyncHandler(async (req, res) => {
      const b = (req.body || {}) as Record<string, unknown>;

      // Anti-spam honeypot protection
      const hp = typeof b.website_url === 'string' ? b.website_url.trim() : typeof b.honeypot === 'string' ? b.honeypot.trim() : '';
      if (hp.length > 0) {
        res.status(400).json({ error: 'Pedido rejeitado pela proteção anti-spam.' });
        return;
      }

      // Optional signed anti-bot token verification (if provided, must be valid)
      if (typeof b.booking_token === 'string' && b.booking_token.trim()) {
        const check = verifyBookingFormToken(b.booking_token.trim());
        if (!check.valid) {
          res.status(400).json({ error: check.reason || 'Token de segurança inválido.' });
          return;
        }
      }

      // Minimum human interaction timing check if form_started_at is supplied
      if (typeof b.form_started_at === 'number' && Number.isFinite(b.form_started_at)) {
        const elapsed = Date.now() - b.form_started_at;
        if (elapsed >= 0 && elapsed < 800) {
          res.status(400).json({ error: 'Submissão demasiado rápida detetada. Aguarde um instante e tente novamente.' });
          return;
        }
      }

      const checkIn = typeof b.check_in_date === 'string' ? b.check_in_date.trim() : '';
      const checkOut = typeof b.check_out_date === 'string' ? b.check_out_date.trim() : '';
      const today = luandaToday();
      if (!isIsoDateString(checkIn) || !isIsoDateString(checkOut)) {
        res.status(400).json({ error: 'Datas de entrada e saída inválidas.' });
        return;
      }
      if (checkIn < today) {
        res.status(400).json({ error: 'A data de check-in não pode ser anterior à data atual.' });
        return;
      }
      if (checkOut <= checkIn) {
        res.status(400).json({ error: 'A data de check-out deve ser posterior à data de check-in.' });
        return;
      }
      const nights = diffNights(checkIn, checkOut);
      if (nights > 90) {
        res.status(400).json({ error: 'Para estadias superiores a 90 noites, contacte diretamente o hotel.' });
        return;
      }

      const adults = Math.round(parseNumberInRange(b.adults, 1, 20, 'Número de adultos', 1));
      const children = Math.round(parseNumberInRange(b.children, 0, 20, 'Número de crianças', 0));
      const roomsCount = Math.round(parseNumberInRange(b.rooms_count, 1, 10, 'Quantidade de quartos', 1));
      const totalGuests = adults + children;

      const fullName = typeof b.full_name === 'string' ? b.full_name.trim() : '';
      const nationality = typeof b.nationality === 'string' ? b.nationality.trim() : '';
      const docType = typeof b.doc_type === 'string' ? b.doc_type.trim() : 'BI';
      const docNumber = typeof b.doc_number === 'string' ? b.doc_number.trim() : '';
      const phone = typeof b.phone === 'string' ? b.phone.trim() : '';
      const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
      const address = typeof b.address === 'string' ? b.address.trim() : '';
      const country = typeof b.country === 'string' && b.country.trim() ? b.country.trim() : 'Angola';
      const city = typeof b.city === 'string' && b.city.trim() ? b.city.trim() : '';
      const specialRequests = typeof b.special_requests === 'string' ? b.special_requests.trim().slice(0, 1000) : '';
      const rawIdem = typeof b.idempotency_key === 'string' ? b.idempotency_key.trim().slice(0, 100) : '';

      if (fullName.length < 3 || fullName.length > 140) {
        res.status(400).json({ error: 'Informe o nome completo (mínimo 3 caracteres).' });
        return;
      }
      if (!nationality || nationality.length < 2) {
        res.status(400).json({ error: 'Informe a sua nacionalidade.' });
        return;
      }
      if (!docType) {
        res.status(400).json({ error: 'Selecione o tipo de documento de identificação.' });
        return;
      }
      const phoneDigits = normalizePhone(phone).replace(/\D/g, '');
      if (phoneDigits.length < 7 || phone.length > 40) {
        res.status(400).json({ error: 'Informe um número de telefone válido.' });
        return;
      }
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ error: 'Informe um endereço de e-mail válido.' });
        return;
      }

      const requestedRoomId = b.room_id ? parsePositiveIntId(b.room_id, 'ID do quarto') : null;
      const requestedCategoryId = b.category_id ? parsePositiveIntId(b.category_id, 'ID da categoria') : null;
      const requestedRoomIds = Array.isArray(b.room_ids)
        ? Array.from(new Set(b.room_ids.map((id) => parsePositiveIntId(id, 'ID do quarto'))))
        : [];

      if (!requestedRoomId && !requestedCategoryId && requestedRoomIds.length === 0) {
        res.status(400).json({ error: 'Selecione o quarto ou categoria pretendida.' });
        return;
      }

      const ipHash = hashClientIp(req);
      const nowIso = new Date().toISOString();
      const year = today.slice(0, 4);

      const txResult = await withTransaction(async (tx) => {
        // Idempotency guard against repeated clicks
        if (rawIdem) {
          const existingByIdem = await tx.all<{
            id: number;
            code: string;
            booking_group_code: string;
            status: string;
            room_id: number;
            check_in_date: string;
            check_out_date: string;
            total_room_amount: number;
          }>(
            `SELECT id, code, booking_group_code, status, room_id, check_in_date, check_out_date, total_room_amount
             FROM reservations
             WHERE idempotency_key = $1 OR idempotency_key LIKE $2
             ORDER BY id ASC`,
            [rawIdem, `${rawIdem}:%`],
          );
          if (existingByIdem.length > 0) {
            const first = existingByIdem[0];
            const totalAmount = existingByIdem.reduce((s, r) => s + Number(r.total_room_amount || 0), 0);
            return {
              idempotentHit: true,
              created: existingByIdem.map((r) => ({
                id: Number(r.id),
                code: r.code,
                room_id: Number(r.room_id),
                total_room_amount: Number(r.total_room_amount),
                status: r.status,
              })),
              primaryCode: first.booking_group_code || first.code,
              firstReservationId: Number(first.id),
              totalAmount,
              roomLabel: `Reserva ${first.code}`,
            };
          }
        }

        // Lock target candidate rooms deterministically to prevent concurrent race conditions
        let candidateQuery = `
          SELECT r.id, r.number, r.category_id, rc.name as category_name, r.capacity, r.price_per_night, r.status
          FROM rooms r
          JOIN room_categories rc ON rc.id = r.category_id
          WHERE 1=1
        `;
        const qParams: unknown[] = [];

        if (requestedRoomIds.length > 0) {
          qParams.push(requestedRoomIds);
          candidateQuery += ` AND r.id = ANY($${qParams.length}::int[])`;
        } else if (requestedRoomId && roomsCount === 1) {
          qParams.push(requestedRoomId);
          candidateQuery += ` AND r.id = $${qParams.length}`;
        } else if (requestedCategoryId) {
          qParams.push(requestedCategoryId);
          candidateQuery += ` AND r.category_id = $${qParams.length}`;
        } else if (requestedRoomId) {
          // If room_id given with rooms_count > 1, derive category from that room
          const baseRoom = await tx.get<{ category_id: number }>(`SELECT category_id FROM rooms WHERE id = $1`, [requestedRoomId]);
          if (!baseRoom) {
            throw new HttpError(404, 'Quarto selecionado não encontrado.');
          }
          qParams.push(baseRoom.category_id);
          candidateQuery += ` AND r.category_id = $${qParams.length}`;
        }
        candidateQuery += ` ORDER BY r.id ASC FOR UPDATE OF r`;

        const lockedCandidates = await tx.all<{
          id: number;
          number: string;
          category_id: number;
          category_name: string;
          capacity: number;
          price_per_night: number;
          status: string;
        }>(candidateQuery, qParams);

        if (lockedCandidates.length === 0) {
          throw new HttpError(404, 'Nenhum quarto encontrado para a seleção efetuada.');
        }

        const candidateIds = lockedCandidates.map((r) => Number(r.id));

        // Guard against recent identical submission without idempotency key
        const recentDup = await tx.get<{ id: number; code: string }>(
          `SELECT id, code FROM reservations
           WHERE status = 'Pendente'
             AND booking_source = 'Site Público'
             AND room_id = ANY($1::int[])
             AND check_in_date = $2
             AND check_out_date = $3
             AND lower(trim(online_guest_email)) = $4
             AND created_at >= $5
           LIMIT 1`,
          [candidateIds, checkIn, checkOut, email, new Date(Date.now() - 3 * 60 * 1000).toISOString()],
        );
        if (recentDup) {
          throw new HttpError(
            409,
            `Já existe um pedido recente idêntico registado com o código ${recentDup.code}. Utilize este código para acompanhar o estado.`,
          );
        }

        const maintTickets = await tx.all<{ room_id: number }>(
          `SELECT DISTINCT room_id FROM maintenance_tickets WHERE room_id = ANY($1::int[]) AND status IN ('Aberto', 'Em Progresso')`,
          [candidateIds],
        );
        const resOverlaps = await tx.all<{ room_id: number }>(
          `SELECT DISTINCT room_id FROM reservations
           WHERE room_id = ANY($1::int[])
             AND status IN ('Pendente', 'Confirmada', 'Em hospedagem')
             AND check_in_date < $2 AND check_out_date > $3`,
          [candidateIds, checkOut, checkIn],
        );
        const stayOverlaps = await tx.all<{ room_id: number }>(
          `SELECT DISTINCT room_id FROM stays
           WHERE room_id = ANY($1::int[])
             AND status = 'Ativa'
             AND substr(check_in_at, 1, 10) < $2 AND expected_check_out_date > $3`,
          [candidateIds, checkOut, checkIn],
        );

        const blockedIds = new Set<number>([
          ...maintTickets.map((m) => Number(m.room_id)),
          ...resOverlaps.map((o) => Number(o.room_id)),
          ...stayOverlaps.map((s) => Number(s.room_id)),
        ]);

        const available = lockedCandidates.filter(
          (rm) =>
            rm.status !== 'Em manutenção' &&
            rm.status !== 'Bloqueado' &&
            !blockedIds.has(Number(rm.id)),
        );

        let selectedRooms = available;
        if (requestedRoomIds.length > 0) {
          if (available.length !== requestedRoomIds.length) {
            throw new HttpError(409, 'Um ou mais quartos selecionados já não estão disponíveis para estas datas.');
          }
        } else if (roomsCount === 1 && requestedRoomId) {
          selectedRooms = available.filter((rm) => Number(rm.id) === requestedRoomId);
          if (selectedRooms.length === 0) {
            throw new HttpError(409, 'Este quarto já não está disponível para as datas selecionadas. Pesquise novamente.');
          }
        } else {
          // Prioritize preferred room_id if specified, then available rooms sorted by price/capacity
          const sorted = [...available].sort((a, b) => {
            if (requestedRoomId) {
              if (Number(a.id) === requestedRoomId) return -1;
              if (Number(b.id) === requestedRoomId) return 1;
            }
            if (a.status === 'Disponível' && b.status !== 'Disponível') return -1;
            if (b.status === 'Disponível' && a.status !== 'Disponível') return 1;
            return Number(a.price_per_night) - Number(b.price_per_night);
          });
          selectedRooms = sorted.slice(0, roomsCount);
          if (selectedRooms.length < roomsCount) {
            throw new HttpError(
              409,
              `Apenas ${selectedRooms.length} quarto(s) disponível(is) nesta categoria para as datas selecionadas (solicitou ${roomsCount}).`,
            );
          }
        }

        const totalCapacity = selectedRooms.reduce((sum, rm) => sum + Number(rm.capacity || 0), 0);
        if (totalCapacity < totalGuests) {
          throw new HttpError(
            400,
            `A capacidade máxima dos quartos selecionados (${totalCapacity} hóspede(s)) é inferior ao total informado (${totalGuests}).`,
          );
        }

        const groupCode =
          selectedRooms.length > 1
            ? `GRP-${year}-${String(crypto.randomInt(1000, 9999))}`
            : '';

        const created: Array<{
          id: number;
          code: string;
          room_id: number;
          room_number: string;
          category_name: string;
          nightly_rate: number;
          total_room_amount: number;
          status: string;
        }> = [];

        for (let idx = 0; idx < selectedRooms.length; idx++) {
          const rm = selectedRooms[idx];
          const nightlyRate = Number(rm.price_per_night);
          const totalRoom = nights * nightlyRate;
          const seqRow = await tx.get<{ next_id: number }>(`SELECT nextval('reservation_code_seq') as next_id`);
          const nextNum = Number(seqRow?.next_id ?? 1);
          const code = `RES-${year}-${String(nextNum).padStart(4, '0')}`;
          const roomAdults = idx === 0 ? adults : 1;
          const roomChildren = idx === 0 ? children : 0;
          const itemIdem = rawIdem ? (selectedRooms.length === 1 ? rawIdem : `${rawIdem}:${idx + 1}`) : null;

          const inserted = await tx.get<{ id: number }>(
            `INSERT INTO reservations (
               code, guest_id, room_id, channel, booking_source, booking_group_code, rooms_requested, idempotency_key,
               check_in_date, check_out_date, adults, children, companions_json, status,
               nightly_rate, discount_amount, deposit_paid, total_room_amount, notes,
               online_guest_name, online_guest_nationality, online_guest_doc_type, online_guest_doc_number,
               online_guest_phone, online_guest_email, online_guest_address, online_guest_country, online_guest_city,
               special_requests, client_ip_hash, created_by, created_at, updated_at
             ) VALUES (
               $1, NULL, $2, 'Online', 'Site Público', $3, $4, $5,
               $6, $7, $8, $9, '[]', 'Pendente',
               $10, 0, 0, $11, $12,
               $13, $14, $15, $16,
               $17, $18, $19, $20, $21,
               $22, $23, 'Site Público', $24, $25
             ) RETURNING id`,
            [
              code,
              rm.id,
              groupCode,
              selectedRooms.length,
              itemIdem,
              checkIn,
              checkOut,
              roomAdults,
              roomChildren,
              nightlyRate,
              totalRoom,
              specialRequests,
              fullName,
              nationality,
              docType,
              docNumber,
              phone,
              email,
              address,
              country,
              city,
              specialRequests,
              ipHash,
              nowIso,
              nowIso,
            ],
          );

          const resId = Number(inserted!.id);
          await recordReservationHistory(tx, {
            reservationId: resId,
            action: 'Pedido Online Recebido',
            previousStatus: '',
            newStatus: 'Pendente',
            details: `Reserva online submetida pelo site público para Quarto ${rm.number} (${rm.category_name}), ${nights} noite(s).`,
            actorType: 'Cliente Online',
            actorName: fullName,
          });

          created.push({
            id: resId,
            code,
            room_id: Number(rm.id),
            room_number: rm.number,
            category_name: rm.category_name,
            nightly_rate: nightlyRate,
            total_room_amount: totalRoom,
            status: 'Pendente',
          });
        }

        const totalAmount = created.reduce((s, r) => s + r.total_room_amount, 0);
        const roomLabel =
          created.length === 1
            ? `Quarto ${created[0].room_number} (${created[0].category_name})`
            : `${created.length} quartos (${created.map((c) => c.room_number).join(', ')})`;

        return {
          idempotentHit: false,
          created,
          primaryCode: created[0].code,
          groupCode,
          firstReservationId: created[0].id,
          totalAmount,
          roomLabel,
        };
      });

      const settings = await db.get<{
        hotel_name: string;
        phone: string;
        email: string;
        currency: string;
        exchange_rates_json: string;
      }>(`SELECT hotel_name, phone, email, currency, exchange_rates_json FROM hotel_settings WHERE id = 1`);

      const currency = settings?.currency || 'AOA';
      const rates = parseJson<Record<string, number>>(settings?.exchange_rates_json, { AOA: 1 });

      let emailNotification: { status: string; sent: boolean; message: string } = {
        status: 'Não configurada',
        sent: false,
        message: 'Pedido registado no sistema; notificação por e-mail não enviada automaticamente.',
      };

      if (!txResult.idempotentHit) {
        const dispatch = await dispatchReservationEmail('booking_received', {
          reservationId: txResult.firstReservationId,
          code: txResult.primaryCode,
          recipientEmail: email,
          recipientName: fullName,
          hotelName: settings?.hotel_name || 'Hotel',
          hotelPhone: settings?.phone || '',
          hotelEmail: settings?.email || '',
          roomLabel: txResult.roomLabel,
          checkInDate: checkIn,
          checkOutDate: checkOut,
          nights,
          totalAmountFormatted: formatMoneyForEmail(txResult.totalAmount, currency, rates),
        });
        emailNotification = {
          status: dispatch.status,
          sent: dispatch.sent,
          message: dispatch.sent
            ? `E-mail de confirmação de receção enviado para ${email}.`
            : dispatch.errorMessage,
        };
      }

      res.status(txResult.idempotentHit ? 200 : 201).json({
        ok: true,
        duplicate_prevented: txResult.idempotentHit,
        code: txResult.primaryCode,
        booking_group_code: txResult.groupCode || '',
        status: 'Pendente',
        check_in_date: checkIn,
        check_out_date: checkOut,
        nights,
        adults,
        children,
        rooms_count: txResult.created.length,
        total_amount: txResult.totalAmount,
        currency,
        reservations: txResult.created,
        email_notification: emailNotification,
        message:
          'O seu pedido de reserva foi recebido com sucesso e encontra-se pendente de aprovação pela equipa do hotel.',
      });
    }),
  );

  // Public booking status lookup (requires BOTH booking code AND matching email or phone)
  app.get(
    '/api/public/reservations/lookup',
    availabilityLimiter,
    asyncHandler(async (req, res) => {
      const code = typeof req.query.code === 'string' ? req.query.code.trim().toUpperCase() : '';
      const contact = typeof req.query.contact === 'string' ? req.query.contact.trim() : '';

      if (!code || !contact) {
        res.status(400).json({ error: 'Informe o código da reserva e o e-mail ou telefone utilizado no pedido.' });
        return;
      }

      const normEmail = contact.toLowerCase();
      const normPhoneDigits = normalizePhone(contact).replace(/\D/g, '');

      const row = await db.get<Record<string, unknown>>(
        `SELECT r.id, r.code, r.booking_group_code, r.status, r.check_in_date, r.check_out_date,
                r.adults, r.children, r.nightly_rate, r.total_room_amount, r.rejection_reason,
                r.cancellation_reason, r.created_at, r.confirmed_at, r.rejected_at, r.cancelled_at,
                rm.number as room_number, rc.name as category_name,
                COALESCE(g.full_name, r.online_guest_name) as guest_name,
                COALESCE(NULLIF(trim(g.email), ''), r.online_guest_email) as match_email,
                COALESCE(NULLIF(trim(g.phone), ''), r.online_guest_phone) as match_phone
         FROM reservations r
         JOIN rooms rm ON rm.id = r.room_id
         JOIN room_categories rc ON rc.id = rm.category_id
         LEFT JOIN guests g ON g.id = r.guest_id
         WHERE upper(trim(r.code)) = $1 OR (trim(r.booking_group_code) <> '' AND upper(trim(r.booking_group_code)) = $1)
         ORDER BY r.id ASC
         LIMIT 1`,
        [code],
      );

      if (!row) {
        res.status(404).json({ error: 'Reserva não encontrada com os dados informados.' });
        return;
      }

      const rowEmail = String(row.match_email || '').trim().toLowerCase();
      const rowPhoneDigits = normalizePhone(String(row.match_phone || '')).replace(/\D/g, '');
      const emailMatches = Boolean(rowEmail && normEmail === rowEmail);
      const phoneMatches = Boolean(normPhoneDigits.length >= 6 && rowPhoneDigits === normPhoneDigits);

      if (!emailMatches && !phoneMatches) {
        res.status(404).json({ error: 'Reserva não encontrada com os dados informados.' });
        return;
      }

      res.json({
        reservation: {
          code: row.code,
          booking_group_code: row.booking_group_code || '',
          status: row.status,
          guest_name: row.guest_name,
          room_number: row.room_number,
          category_name: row.category_name,
          check_in_date: row.check_in_date,
          check_out_date: row.check_out_date,
          nights: diffNights(String(row.check_in_date), String(row.check_out_date)),
          adults: Number(row.adults),
          children: Number(row.children),
          nightly_rate: Number(row.nightly_rate),
          total_room_amount: Number(row.total_room_amount),
          rejection_reason: row.rejection_reason || '',
          cancellation_reason: row.cancellation_reason || '',
          created_at: row.created_at,
          confirmed_at: row.confirmed_at || null,
          rejected_at: row.rejected_at || null,
          cancelled_at: row.cancelled_at || null,
        },
      });
    }),
  );
}
