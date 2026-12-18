import nodemailer from 'nodemailer';
import { db } from './db.ts';

export type ReservationEmailEvent =
  | 'booking_received'
  | 'booking_confirmed'
  | 'booking_rejected'
  | 'booking_cancelled';

export interface EmailDispatchResult {
  status: 'Enviada' | 'Falhada' | 'Não configurada';
  sent: boolean;
  errorMessage: string;
  notificationId?: number;
}

interface ReservationEmailContext {
  reservationId: number;
  code: string;
  recipientEmail: string;
  recipientName: string;
  hotelName: string;
  hotelPhone: string;
  hotelEmail: string;
  roomLabel: string;
  checkInDate: string;
  checkOutDate: string;
  nights: number;
  totalAmountFormatted: string;
  reason?: string;
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildEmailContent(event: ReservationEmailEvent, ctx: ReservationEmailContext): {
  subject: string;
  text: string;
  html: string;
} {
  const safeName = escapeHtml(ctx.recipientName || 'Estimado(a) Hóspede');
  const safeHotel = escapeHtml(ctx.hotelName);
  const safeCode = escapeHtml(ctx.code);
  const safeRoom = escapeHtml(ctx.roomLabel);
  const safeReason = escapeHtml(ctx.reason || '');

  if (event === 'booking_received') {
    const subject = `[${ctx.hotelName}] Pedido de Reserva Recebido — ${ctx.code}`;
    const text = [
      `Olá ${ctx.recipientName},`,
      '',
      `Recebemos o seu pedido de reserva no ${ctx.hotelName}.`,
      `Código de Referência: ${ctx.code}`,
      `Estado Atual: Pendente (aguarda confirmação da receção)`,
      `Alojamento: ${ctx.roomLabel}`,
      `Check-in: ${ctx.checkInDate} | Check-out: ${ctx.checkOutDate} (${ctx.nights} noite(s))`,
      `Valor Total Estimado: ${ctx.totalAmountFormatted}`,
      '',
      `Nota: Este pedido ainda aguarda validação e confirmação pela nossa equipa.`,
      `Contactos do hotel: ${ctx.hotelPhone} · ${ctx.hotelEmail}`,
    ].join('\n');
    const html = `
      <div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;color:#0A1628;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden">
        <div style="background:#0A1628;color:#ffffff;padding:24px 28px">
          <p style="margin:0;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#D1AC66">${safeHotel}</p>
          <h1 style="margin:8px 0 0;font-size:20px">Pedido de Reserva Recebido</h1>
        </div>
        <div style="padding:24px 28px;font-size:14px;line-height:1.6">
          <p>Olá <strong>${safeName}</strong>,</p>
          <p>Recebemos o seu pedido de reserva. A nossa receção irá verificar a disponibilidade final e enviar-lhe a confirmação brevemente.</p>
          <div style="background:#F8F7F4;border:1px solid #E8DFC8;border-radius:8px;padding:16px;margin:16px 0">
            <p style="margin:0 0 6px"><strong>Código de Referência:</strong> <span style="font-family:monospace">${safeCode}</span></p>
            <p style="margin:0 0 6px"><strong>Estado:</strong> Pendente (Aguarda aprovação do hotel)</p>
            <p style="margin:0 0 6px"><strong>Alojamento:</strong> ${safeRoom}</p>
            <p style="margin:0 0 6px"><strong>Estadia:</strong> ${escapeHtml(ctx.checkInDate)} a ${escapeHtml(ctx.checkOutDate)} (${ctx.nights} noite(s))</p>
            <p style="margin:0"><strong>Valor Total Estimado:</strong> ${escapeHtml(ctx.totalAmountFormatted)}</p>
          </div>
          <p style="font-size:12px;color:#64748b">Qualquer questão: ${escapeHtml(ctx.hotelPhone)} · ${escapeHtml(ctx.hotelEmail)}</p>
        </div>
      </div>`;
    return { subject, text, html };
  }

  if (event === 'booking_confirmed') {
    const subject = `[${ctx.hotelName}] Reserva Confirmada — ${ctx.code}`;
    const text = [
      `Olá ${ctx.recipientName},`,
      '',
      `Temos o prazer de informar que a sua reserva ${ctx.code} foi CONFIRMADA pelo ${ctx.hotelName}!`,
      `Alojamento: ${ctx.roomLabel}`,
      `Check-in: ${ctx.checkInDate} | Check-out: ${ctx.checkOutDate} (${ctx.nights} noite(s))`,
      `Valor Total: ${ctx.totalAmountFormatted}`,
      '',
      `Aguardamos por si. Contactos: ${ctx.hotelPhone} · ${ctx.hotelEmail}`,
    ].join('\n');
    const html = `
      <div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;color:#0A1628;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden">
        <div style="background:#0A1628;color:#ffffff;padding:24px 28px">
          <p style="margin:0;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#D1AC66">${safeHotel}</p>
          <h1 style="margin:8px 0 0;font-size:20px">Reserva Confirmada</h1>
        </div>
        <div style="padding:24px 28px;font-size:14px;line-height:1.6">
          <p>Olá <strong>${safeName}</strong>,</p>
          <p>A sua reserva foi <strong>confirmada</strong> pela nossa equipa de receção.</p>
          <div style="background:#ECFDF5;border:1px solid #A7F3D0;border-radius:8px;padding:16px;margin:16px 0">
            <p style="margin:0 0 6px"><strong>Código de Referência:</strong> <span style="font-family:monospace">${safeCode}</span></p>
            <p style="margin:0 0 6px"><strong>Estado:</strong> Confirmada</p>
            <p style="margin:0 0 6px"><strong>Alojamento:</strong> ${safeRoom}</p>
            <p style="margin:0 0 6px"><strong>Estadia:</strong> ${escapeHtml(ctx.checkInDate)} a ${escapeHtml(ctx.checkOutDate)} (${ctx.nights} noite(s))</p>
            <p style="margin:0"><strong>Valor Total:</strong> ${escapeHtml(ctx.totalAmountFormatted)}</p>
          </div>
          <p style="font-size:12px;color:#64748b">Contactos do hotel: ${escapeHtml(ctx.hotelPhone)} · ${escapeHtml(ctx.hotelEmail)}</p>
        </div>
      </div>`;
    return { subject, text, html };
  }

  if (event === 'booking_rejected') {
    const subject = `[${ctx.hotelName}] Atualização sobre Pedido de Reserva — ${ctx.code}`;
    const text = [
      `Olá ${ctx.recipientName},`,
      '',
      `Lamentamos informar que o pedido de reserva ${ctx.code} no ${ctx.hotelName} não pôde ser aceite.`,
      ctx.reason ? `Motivo: ${ctx.reason}` : '',
      `Alojamento solicitado: ${ctx.roomLabel} (${ctx.checkInDate} a ${ctx.checkOutDate})`,
      '',
      `Por favor contacte a nossa receção para alternativas: ${ctx.hotelPhone} · ${ctx.hotelEmail}`,
    ]
      .filter(Boolean)
      .join('\n');
    const html = `
      <div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;color:#0A1628;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden">
        <div style="background:#0A1628;color:#ffffff;padding:24px 28px">
          <p style="margin:0;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#D1AC66">${safeHotel}</p>
          <h1 style="margin:8px 0 0;font-size:20px">Pedido de Reserva Não Aprovado</h1>
        </div>
        <div style="padding:24px 28px;font-size:14px;line-height:1.6">
          <p>Olá <strong>${safeName}</strong>,</p>
          <p>Infelizmente o pedido de reserva <span style="font-family:monospace"><strong>${safeCode}</strong></span> foi recusado.</p>
          ${safeReason ? `<p style="background:#FEF2F2;border:1px solid #FECACA;border-radius:8px;padding:12px"><strong>Motivo:</strong> ${safeReason}</p>` : ''}
          <p style="font-size:12px;color:#64748b">Para verificar novas datas ou alternativas: ${escapeHtml(ctx.hotelPhone)} · ${escapeHtml(ctx.hotelEmail)}</p>
        </div>
      </div>`;
    return { subject, text, html };
  }

  const subject = `[${ctx.hotelName}] Reserva Cancelada — ${ctx.code}`;
  const text = [
    `Olá ${ctx.recipientName},`,
    '',
    `A reserva ${ctx.code} no ${ctx.hotelName} foi cancelada.`,
    ctx.reason ? `Motivo: ${ctx.reason}` : '',
    `Alojamento: ${ctx.roomLabel} (${ctx.checkInDate} a ${ctx.checkOutDate})`,
    `Contactos: ${ctx.hotelPhone} · ${ctx.hotelEmail}`,
  ]
    .filter(Boolean)
    .join('\n');
  const html = `
    <div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;color:#0A1628;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden">
      <div style="background:#0A1628;color:#ffffff;padding:24px 28px">
        <p style="margin:0;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#D1AC66">${safeHotel}</p>
        <h1 style="margin:8px 0 0;font-size:20px">Reserva Cancelada</h1>
      </div>
      <div style="padding:24px 28px;font-size:14px;line-height:1.6">
        <p>Olá <strong>${safeName}</strong>,</p>
        <p>Informamos que a reserva <span style="font-family:monospace"><strong>${safeCode}</strong></span> foi cancelada.</p>
        ${safeReason ? `<p style="background:#FFFBEB;border:1px solid #FDE68A;border-radius:8px;padding:12px"><strong>Motivo:</strong> ${safeReason}</p>` : ''}
        <p style="font-size:12px;color:#64748b">Contactos: ${escapeHtml(ctx.hotelPhone)} · ${escapeHtml(ctx.hotelEmail)}</p>
      </div>
    </div>`;
  return { subject, text, html };
}

export function isEmailProviderConfigured(): boolean {
  const hasSmtp = Boolean(process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim());
  const hasResend = Boolean(process.env.RESEND_API_KEY?.trim());
  return hasSmtp || hasResend;
}

export async function dispatchReservationEmail(
  event: ReservationEmailEvent,
  ctx: ReservationEmailContext,
): Promise<EmailDispatchResult> {
  const recipientEmail = (ctx.recipientEmail || '').trim();
  const { subject, text, html } = buildEmailContent(event, ctx);
  const nowIso = new Date().toISOString();

  if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
    const errMsg = 'E-mail do destinatário ausente ou inválido.';
    const ins = await db.get<{ id: number }>(
      `INSERT INTO reservation_notifications
       (reservation_id, recipient_email, recipient_name, event_type, channel, subject, body_preview, status, error_message, created_at)
       VALUES ($1, $2, $3, $4, 'email', $5, $6, 'Falhada', $7, $8) RETURNING id`,
      [ctx.reservationId, recipientEmail, ctx.recipientName, event, subject, text.slice(0, 500), errMsg, nowIso],
    );
    return { status: 'Falhada', sent: false, errorMessage: errMsg, notificationId: ins ? Number(ins.id) : undefined };
  }

  const smtpHost = process.env.SMTP_HOST?.trim();
  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.trim();
  const resendApiKey = process.env.RESEND_API_KEY?.trim();

  if (!smtpHost && !resendApiKey) {
    const errMsg = 'Serviço de envio de e-mail não configurado no servidor (SMTP_HOST ou RESEND_API_KEY).';
    const ins = await db.get<{ id: number }>(
      `INSERT INTO reservation_notifications
       (reservation_id, recipient_email, recipient_name, event_type, channel, subject, body_preview, status, error_message, created_at)
       VALUES ($1, $2, $3, $4, 'email', $5, $6, 'Não configurada', $7, $8) RETURNING id`,
      [ctx.reservationId, recipientEmail, ctx.recipientName, event, subject, text.slice(0, 500), errMsg, nowIso],
    );
    return { status: 'Não configurada', sent: false, errorMessage: errMsg, notificationId: ins ? Number(ins.id) : undefined };
  }

  try {
    if (smtpHost && smtpUser && smtpPass) {
      const port = Number(process.env.SMTP_PORT) || 587;
      const secure = process.env.SMTP_SECURE?.trim().toLowerCase() === 'true' || port === 465;
      const from = process.env.SMTP_FROM?.trim() || process.env.EMAIL_FROM?.trim() || `${ctx.hotelName} <${smtpUser}>`;
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port,
        secure,
        auth: { user: smtpUser, pass: smtpPass },
        connectionTimeout: 8000,
        greetingTimeout: 8000,
        socketTimeout: 10000,
      });
      await transporter.sendMail({
        from,
        to: recipientEmail,
        subject,
        text,
        html,
      });
    } else if (resendApiKey) {
      const from = process.env.EMAIL_FROM?.trim() || process.env.SMTP_FROM?.trim() || `${ctx.hotelName} <${ctx.hotelEmail || 'reservas@hotel.local'}>`;
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [recipientEmail],
          subject,
          text,
          html,
        }),
      });
      if (!response.ok) {
        const bodyErr = await response.text().catch(() => '');
        throw new Error(`Resend HTTP ${response.status}: ${bodyErr || 'Falha no envio.'}`);
      }
    }

    const ins = await db.get<{ id: number }>(
      `INSERT INTO reservation_notifications
       (reservation_id, recipient_email, recipient_name, event_type, channel, subject, body_preview, status, error_message, sent_at, created_at)
       VALUES ($1, $2, $3, $4, 'email', $5, $6, 'Enviada', '', $7, $8) RETURNING id`,
      [ctx.reservationId, recipientEmail, ctx.recipientName, event, subject, text.slice(0, 500), nowIso, nowIso],
    );
    return { status: 'Enviada', sent: true, errorMessage: '', notificationId: ins ? Number(ins.id) : undefined };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Erro desconhecido ao enviar e-mail.';
    const ins = await db.get<{ id: number }>(
      `INSERT INTO reservation_notifications
       (reservation_id, recipient_email, recipient_name, event_type, channel, subject, body_preview, status, error_message, created_at)
       VALUES ($1, $2, $3, $4, 'email', $5, $6, 'Falhada', $7, $8) RETURNING id`,
      [ctx.reservationId, recipientEmail, ctx.recipientName, event, subject, text.slice(0, 500), errMsg, nowIso],
    );
    return { status: 'Falhada', sent: false, errorMessage: errMsg, notificationId: ins ? Number(ins.id) : undefined };
  }
}
