import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type { GuestRegistrationCard, HotelSettings, Invoice, Reservation } from '../types/hms';
import { formatCurrency, formatDatePT } from './format';

export function exportInvoicePDF(invoice: Invoice, settings: HotelSettings): void {
  const doc = new jsPDF();
  // Navy header bar
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 210, 34, 'F');
  doc.setFillColor(198, 146, 44);
  doc.rect(0, 34, 210, 2, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(17);
  doc.text(settings.hotel_name, 14, 15);
  doc.setFontSize(9);
  doc.setTextColor(210, 218, 230);
  doc.text(`${settings.address} · NIF: ${settings.nif}`, 14, 22);
  doc.text(`Tel: ${settings.phone} · ${settings.email}`, 14, 28);

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text(invoice.doc_type.toUpperCase(), 196, 15, { align: 'right' });
  doc.setFontSize(11);
  doc.setTextColor(232, 195, 114);
  doc.text(invoice.doc_number, 196, 23, { align: 'right' });

  doc.setTextColor(30, 41, 59);
  doc.setFontSize(10);
  doc.text(`Cliente / Hóspede: ${invoice.guest_name || 'Consumidor Final'}`, 14, 46);
  doc.text(`Documento: ${invoice.guest_doc || '—'}`, 14, 52);
  doc.text(`Reserva Ref.: ${invoice.reservation_code || '—'}`, 14, 58);

  doc.text(`Data Emissão: ${formatDatePT(invoice.issue_date)}`, 140, 46);
  doc.text(`Vencimento: ${formatDatePT(invoice.due_date)}`, 140, 52);
  doc.text(`Estado: ${invoice.status}`, 140, 58);

  const rows = (invoice.items || []).map((it) => [
    it.description,
    String(it.quantity),
    formatCurrency(it.unit_price, settings),
    formatCurrency(it.total, settings),
  ]);

  autoTable(doc, {
    startY: 66,
    head: [['Descrição', 'Qtd.', 'Preço Unit.', 'Total']],
    body: rows,
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255] },
    styles: { fontSize: 9.5, cellPadding: 4 },
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } },
  });

  const finalY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;
  doc.setFontSize(10);
  doc.text(`Subtotal: ${formatCurrency(invoice.subtotal, settings)}`, 196, finalY, { align: 'right' });
  doc.text(`Desconto: ${formatCurrency(invoice.discount_amount, settings)}`, 196, finalY + 6, { align: 'right' });
  doc.text(`IVA (${invoice.tax_rate}%): ${formatCurrency(invoice.tax_amount, settings)}`, 196, finalY + 12, { align: 'right' });
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text(`Total Geral: ${formatCurrency(invoice.total_amount, settings)}`, 196, finalY + 20, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`Valor Pago: ${formatCurrency(invoice.paid_amount, settings)}`, 196, finalY + 27, { align: 'right' });
  doc.text(
    `Saldo Pendente: ${formatCurrency(Math.max(0, invoice.total_amount - invoice.paid_amount), settings)}`,
    196,
    finalY + 33,
    { align: 'right' },
  );

  if (invoice.notes) {
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text(`Observações: ${invoice.notes}`, 14, finalY + 45);
  }

  doc.save(`${invoice.doc_number.replace(/[/\s]/g, '_')}.pdf`);
}

export function exportCheckInSheetPDF(resv: Reservation, settings: HotelSettings): void {
  const doc = new jsPDF();
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 210, 28, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(15);
  doc.text(`${settings.hotel_name} — Ficha de Hospedagem`, 14, 17);

  doc.setTextColor(30, 41, 59);
  doc.setFontSize(11);
  const lines: Array<[string, string]> = [
    ['Código da Reserva', resv.code],
    ['Hóspede Titular', resv.guest_name || '—'],
    ['Documento', resv.guest_doc || '—'],
    ['Contacto', resv.guest_phone || '—'],
    ['Quarto Atribuído', `${resv.room_number || '—'} (${resv.category_name || ''})`],
    ['Entrada Prevista', formatDatePT(resv.check_in_date)],
    ['Saída Prevista', formatDatePT(resv.check_out_date)],
    ['Hóspedes', `${resv.adults} Adulto(s), ${resv.children} Criança(s)`],
    ['Acompanhantes', resv.companions?.length ? resv.companions.join(', ') : 'Nenhum'],
    ['Tarifa / Noite', formatCurrency(resv.nightly_rate, settings)],
    ['Sinal Pago', formatCurrency(resv.deposit_paid, settings)],
    ['Observações', resv.notes || 'Sem observações'],
  ];

  autoTable(doc, {
    startY: 36,
    head: [['Campo', 'Informação Registada']],
    body: lines,
    headStyles: { fillColor: [15, 23, 42] },
    styles: { fontSize: 10, cellPadding: 4.5 },
  });

  const y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 25;
  doc.line(14, y, 90, y);
  doc.line(120, y, 196, y);
  doc.setFontSize(9);
  doc.text('Assinatura do Hóspede', 52, y + 6, { align: 'center' });
  doc.text('Receção do Hotel', 158, y + 6, { align: 'center' });

  doc.save(`Ficha_Hospedagem_${resv.code}.pdf`);
}

export function exportReportPDF(
  title: string,
  subtitle: string,
  rows: Array<Record<string, unknown>>,
  settings: HotelSettings,
): void {
  const doc = new jsPDF({ orientation: 'landscape' });
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 297, 26, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text(`${settings.hotel_name} — ${title}`, 14, 13);
  doc.setFontSize(9);
  doc.setTextColor(210, 218, 230);
  doc.text(subtitle, 14, 20);

  if (rows.length > 0) {
    const headers = Object.keys(rows[0]).map((h) => h.replace(/_/g, ' '));
    const body = rows.map((r) => Object.values(r).map((v) => String(v ?? '—')));
    autoTable(doc, {
      startY: 32,
      head: [headers],
      body,
      headStyles: { fillColor: [15, 23, 42] },
      styles: { fontSize: 8.5, cellPadding: 3 },
    });
  } else {
    doc.setTextColor(51, 65, 85);
    doc.text('Sem registos encontrados para o período selecionado.', 14, 42);
  }
  doc.save(`${title.replace(/\s+/g, '_')}.pdf`);
}

export function exportReportExcel(filename: string, rows: Array<Record<string, unknown>>): void {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Relatório');
  XLSX.writeFile(wb, `${filename.replace(/\s+/g, '_')}.xlsx`);
}

export function exportGuestRegistrationCardPDF(
  card: Omit<GuestRegistrationCard, 'id'>,
  settings?: HotelSettings | null,
): void {
  const hotelName = settings?.hotel_name?.trim() || 'Aurelia HMS';
  const hotelNif = settings?.nif?.trim() || '—';
  const hotelPhone = settings?.phone?.trim() || '—';
  const hotelEmail = settings?.email?.trim() || '—';
  const hotelAddress = settings?.address?.trim() || '—';
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const m = 11;
  const w = 210 - m * 2; // 188mm
  const darkBar: [number, number, number] = [84, 88, 94];
  const borderGray: [number, number, number] = [63, 67, 73];
  const textDark: [number, number, number] = [31, 35, 40];
  const mutedGray: [number, number, number] = [95, 100, 108];

  const drawCheck = (x: number, y: number, checked: boolean, label: string) => {
    doc.setDrawColor(...borderGray);
    doc.setLineWidth(0.25);
    doc.rect(x, y - 2.6, 2.8, 2.8);
    if (checked) {
      doc.setFillColor(...textDark);
      doc.rect(x + 0.5, y - 2.1, 1.8, 1.8, 'F');
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(...textDark);
    doc.text(label, x + 3.8, y - 0.2);
  };

  const drawSectionBar = (y: number, ptTitle: string, enTitle: string) => {
    doc.setFillColor(...darkBar);
    doc.rect(m, y, w, 5.2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.setTextColor(255, 255, 255);
    doc.text(ptTitle, m + 2, y + 3.6);
    const ptW = doc.getTextWidth(ptTitle);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.2);
    doc.text(` / ${enTitle}`, m + 2 + ptW, y + 3.6);
    return y + 5.2;
  };

  const drawFieldLabel = (x: number, y: number, pt: string, en?: string) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    doc.setTextColor(...textDark);
    doc.text(pt, x, y);
    if (en) {
      const ptW = doc.getTextWidth(pt);
      doc.setFont('helvetica', 'italic');
      doc.setTextColor(...mutedGray);
      doc.text(` / ${en}`, x + ptW, y);
    }
  };

  // Top centered crest/title
  doc.setDrawColor(...borderGray);
  doc.setLineWidth(0.35);
  doc.line(82, 16, 95, 16);
  doc.line(115, 16, 128, 16);
  doc.setFont('times', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...textDark);
  doc.text('HOTEL', 105, 17, { align: 'center' });
  doc.setFontSize(14);
  doc.text(hotelName.toUpperCase(), 105, 22.5, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(...mutedGray);
  doc.text('*  *  *', 105, 25.5, { align: 'center' });

  // 2-column Header box
  let y = 28;
  const hBoxH = 16;
  const leftW = w * 0.53;
  doc.setDrawColor(...borderGray);
  doc.setLineWidth(0.3);
  doc.rect(m, y, w, hBoxH);
  doc.line(m + leftW, y, m + leftW, y + hBoxH);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...textDark);
  doc.text(hotelName, m + 2.5, y + 5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.3);
  doc.text(`NIF: ${hotelNif} | Tel: ${hotelPhone}`, m + 2.5, y + 9.5);
  doc.text(`Endereço: ${hotelAddress}`.slice(0, 68), m + 2.5, y + 13.5);

  const rCenter = m + leftW + (w - leftW) / 2;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.2);
  doc.text('FICHA DE REGISTO DE HÓSPEDE', rCenter, y + 5.2, { align: 'center' });
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7.5);
  doc.text('GUEST REGISTRATION CARD', rCenter, y + 9.2, { align: 'center' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.3);
  doc.text(`Registo Nº / Reg. No.:  ${card.reg_number || '________________'}`, rCenter, y + 13.6, { align: 'center' });

  // SECTION 1
  y = drawSectionBar(y + hBoxH + 2.5, '1. DADOS PESSOAIS DO HÓSPEDE', 'GUEST PERSONAL DETAILS');
  const s1Rows = [9.5, 9.5, 9.5, 9.5, 9.5];
  const s1H = s1Rows.reduce((a, b) => a + b, 0);
  doc.setDrawColor(...borderGray);
  doc.rect(m, y, w, s1H);

  // Row 1
  const r1c1 = w * 0.68;
  doc.line(m + r1c1, y, m + r1c1, y + s1Rows[0]);
  doc.line(m, y + s1Rows[0], m + w, y + s1Rows[0]);
  drawFieldLabel(m + 2, y + 3.2, 'Nome Completo', 'Full Name');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(...textDark);
  doc.text(card.full_name || '', m + 2, y + 7.8);
  drawFieldLabel(m + r1c1 + 2, y + 3.2, 'Data de Nascimento', 'Date of Birth');
  doc.setFontSize(8);
  doc.text(card.birth_date || '____ / ____ / ____', m + r1c1 + 2, y + 7.8);

  // Row 2
  let ry = y + s1Rows[0];
  const r2c1 = w * 0.38;
  const r2c2 = w * 0.22;
  doc.line(m + r2c1, ry, m + r2c1, ry + s1Rows[1]);
  doc.line(m + r2c1 + r2c2, ry, m + r2c1 + r2c2, ry + s1Rows[1]);
  doc.line(m, ry + s1Rows[1], m + w, ry + s1Rows[1]);
  drawFieldLabel(m + 2, ry + 3.2, 'Nacionalidade', 'Nationality');
  doc.setFontSize(8);
  doc.text(card.nationality || '', m + 2, ry + 7.8);
  drawFieldLabel(m + r2c1 + 2, ry + 3.2, 'Sexo', 'Gender');
  drawCheck(m + r2c1 + 2, ry + 7.6, card.gender === 'M', 'M');
  drawCheck(m + r2c1 + 14, ry + 7.6, card.gender === 'F', 'F');
  drawFieldLabel(m + r2c1 + r2c2 + 2, ry + 3.2, 'Profissão', 'Occupation');
  doc.setFontSize(8);
  doc.text(card.occupation || '', m + r2c1 + r2c2 + 2, ry + 7.8);

  // Row 3
  ry += s1Rows[1];
  const r3c1 = w * 0.37;
  const r3c2 = w * 0.37;
  doc.line(m + r3c1, ry, m + r3c1, ry + s1Rows[2]);
  doc.line(m + r3c1 + r3c2, ry, m + r3c1 + r3c2, ry + s1Rows[2]);
  doc.line(m, ry + s1Rows[2], m + w, ry + s1Rows[2]);
  drawFieldLabel(m + 2, ry + 3.2, 'Tipo de Documento', 'ID Type');
  drawCheck(m + 2, ry + 7.6, card.doc_type === 'B.I.', 'B.I.');
  drawCheck(m + 14, ry + 7.6, card.doc_type === 'Passaporte', 'Passaporte');
  drawCheck(m + 34, ry + 7.6, card.doc_type === 'C. Residente', 'C. Residente');
  drawFieldLabel(m + r3c1 + 2, ry + 3.2, 'Nº do Documento', 'ID / Passport No.');
  doc.setFontSize(8);
  doc.text(card.doc_number || '', m + r3c1 + 2, ry + 7.8);
  drawFieldLabel(m + r3c1 + r3c2 + 2, ry + 3.2, 'Data de Validade', 'Expiry Date');
  doc.setFontSize(8);
  doc.text(card.doc_expiry_date || '____ / ____ / ____', m + r3c1 + r3c2 + 2, ry + 7.8);

  // Row 4
  ry += s1Rows[2];
  const r4c1 = w * 0.35;
  const r4c2 = w * 0.32;
  doc.line(m + r4c1, ry, m + r4c1, ry + s1Rows[3]);
  doc.line(m + r4c1 + r4c2, ry, m + r4c1 + r4c2, ry + s1Rows[3]);
  doc.line(m, ry + s1Rows[3], m + w, ry + s1Rows[3]);
  drawFieldLabel(m + 2, ry + 3.2, 'Nº de Visto (Estrangeiros)', 'Visa No.');
  doc.setFontSize(8);
  doc.text(card.visa_number || '', m + 2, ry + 7.8);
  drawFieldLabel(m + r4c1 + 2, ry + 3.2, 'Data Entrada no País', 'Entry Date');
  doc.setFontSize(8);
  doc.text(card.country_entry_date || '____ / ____ / ____', m + r4c1 + 2, ry + 7.8);
  drawFieldLabel(m + r4c1 + r4c2 + 2, ry + 3.2, 'Cidade / País de Residência', 'City / Country');
  doc.setFontSize(8);
  doc.text(card.residence_city_country || '', m + r4c1 + r4c2 + 2, ry + 7.8);

  // Row 5
  ry += s1Rows[3];
  const r5c1 = w * 0.45;
  doc.line(m + r5c1, ry, m + r5c1, ry + s1Rows[4]);
  drawFieldLabel(m + 2, ry + 3.2, 'Telefone / WhatsApp', 'Phone Number');
  doc.setFontSize(8);
  doc.text(card.phone || '', m + 2, ry + 7.8);
  drawFieldLabel(m + r5c1 + 2, ry + 3.2, 'Correio Eletrónico', 'E-mail Address');
  doc.setFontSize(8);
  doc.text(card.email || '', m + r5c1 + 2, ry + 7.8);

  // SECTION 2
  y = drawSectionBar(y + s1H + 2, '2. INSTITUIÇÃO / EMPRESA (FATURAÇÃO CORPORATIVA)', 'INSTITUTION / COMPANY DETAILS');
  const s2H = 10;
  doc.setDrawColor(...borderGray);
  doc.rect(m, y, w, s2H);
  doc.line(m + w * 0.68, y, m + w * 0.68, y + s2H);
  drawFieldLabel(m + 2, y + 3.3, 'Nome da Instituição / Empresa', 'Institution / Company Name');
  doc.setFontSize(8);
  doc.text(card.company_name || '', m + 2, y + 8);
  drawFieldLabel(m + w * 0.68 + 2, y + 3.3, 'NIF da Empresa', 'Company Tax ID');
  doc.setFontSize(8);
  doc.text(card.company_nif || '', m + w * 0.68 + 2, y + 8);

  // SECTION 3
  y = drawSectionBar(y + s2H + 2, '3. DADOS DA ESTADIA', 'STAY DETAILS');
  const s3Rows = [10, 10, 10];
  const s3H = 30;
  doc.setDrawColor(...borderGray);
  doc.rect(m, y, w, s3H);

  // Row 1
  const s3r1c1 = w * 0.25;
  const s3r1c2 = w * 0.43;
  doc.line(m + s3r1c1, y, m + s3r1c1, y + s3Rows[0]);
  doc.line(m + s3r1c1 + s3r1c2, y, m + s3r1c1 + s3r1c2, y + s3Rows[0]);
  doc.line(m, y + s3Rows[0], m + w, y + s3Rows[0]);
  drawFieldLabel(m + 2, y + 3.3, 'Nº de Quarto', 'Room No.');
  doc.setFontSize(8.2);
  doc.text(card.room_number || '', m + 2, y + 8);
  drawFieldLabel(m + s3r1c1 + 2, y + 3.3, 'Tipo de Quarto', 'Room Type');
  drawCheck(m + s3r1c1 + 2, y + 7.8, card.room_type === 'Single', 'Single');
  drawCheck(m + s3r1c1 + 19, y + 7.8, card.room_type === 'Vip', 'Vip');
  drawCheck(m + s3r1c1 + 33, y + 7.8, card.room_type === 'Casal', 'Casal');
  drawCheck(m + s3r1c1 + 49, y + 7.8, card.room_type === 'W', 'W');
  drawFieldLabel(m + s3r1c1 + s3r1c2 + 2, y + 3.3, 'Nº de Hóspedes', 'No. of Guests');
  doc.setFontSize(7.5);
  doc.text(`Adultos: ${card.adults || '___'}   Crianças: ${card.children || '___'}`, m + s3r1c1 + s3r1c2 + 2, y + 8);

  // Row 2
  ry = y + s3Rows[0];
  const s3r2c1 = w * 0.34;
  const s3r2c2 = w * 0.34;
  const s3r2c3 = w * 0.13;
  doc.line(m + s3r2c1, ry, m + s3r2c1, ry + s3Rows[1]);
  doc.line(m + s3r2c1 + s3r2c2, ry, m + s3r2c1 + s3r2c2, ry + s3Rows[1]);
  doc.line(m + s3r2c1 + s3r2c2 + s3r2c3, ry, m + s3r2c1 + s3r2c2 + s3r2c3, ry + s3Rows[1]);
  doc.line(m, ry + s3Rows[1], m + w, ry + s3Rows[1]);
  drawFieldLabel(m + 2, ry + 3.3, 'Entrada (Data / Hora)', 'Check-in');
  doc.setFontSize(7.8);
  doc.text(card.checkin_datetime || '____/____/____   ___:___', m + 2, ry + 8);
  drawFieldLabel(m + s3r2c1 + 2, ry + 3.3, 'Saída Prevista (Data / Hora)', 'Check-out');
  doc.setFontSize(7.8);
  doc.text(card.checkout_datetime || '____/____/____   ___:___', m + s3r2c1 + 2, ry + 8);
  drawFieldLabel(m + s3r2c1 + s3r2c2 + 2, ry + 3.3, 'Nº Noites', 'Nights');
  doc.setFontSize(8);
  doc.text(card.nights || '', m + s3r2c1 + s3r2c2 + 2, ry + 8);
  drawFieldLabel(m + s3r2c1 + s3r2c2 + s3r2c3 + 2, ry + 3.3, 'Matrícula Viatura', 'Vehicle Plate');
  doc.setFontSize(7.8);
  doc.text(card.vehicle_plate || '', m + s3r2c1 + s3r2c2 + s3r2c3 + 2, ry + 8);

  // Row 3
  ry += s3Rows[1];
  const s3r3c1 = w * 0.41;
  const s3r3c2 = w * 0.22;
  doc.line(m + s3r3c1, ry, m + s3r3c1, ry + s3Rows[2]);
  doc.line(m + s3r3c1 + s3r3c2, ry, m + s3r3c1 + s3r3c2, ry + s3Rows[2]);
  drawFieldLabel(m + 2, ry + 3.3, 'Motivo da Viagem', 'Purpose of Visit');
  drawCheck(m + 2, ry + 7.8, card.purpose_of_visit === 'Lazer', 'Lazer');
  drawCheck(m + 18, ry + 7.8, card.purpose_of_visit === 'Negócios', 'Negócios');
  drawCheck(m + 38, ry + 7.8, card.purpose_of_visit === 'Evento', 'Evento');
  drawCheck(m + 56, ry + 7.8, card.purpose_of_visit === 'Outro', 'Outro');
  drawFieldLabel(m + s3r3c1 + 2, ry + 3.3, 'Tarifa Diária', 'Daily Rate');
  doc.setFontSize(8);
  doc.text(`${card.daily_rate || '________'} Kz / USD`, m + s3r3c1 + 2, ry + 8);
  drawFieldLabel(m + s3r3c1 + s3r3c2 + 2, ry + 3.3, 'Forma de Pagamento', 'Payment Method');
  const px = m + s3r3c1 + s3r3c2 + 2;
  drawCheck(px, ry + 7.8, card.payment_method === 'TPA', 'TPA');
  drawCheck(px + 13, ry + 7.8, card.payment_method === 'Dinheiro', 'Dinheiro');
  drawCheck(px + 30, ry + 7.8, card.payment_method === 'Transf.', 'Transf.');
  drawCheck(px + 46, ry + 7.8, card.payment_method === 'Empres', 'Empres');

  // SECTION 4
  y = drawSectionBar(y + s3H + 2, '4. TERMOS, REGULAMENTO E ASSINATURAS', 'TERMS & SIGNATURES');
  const s4H = 54;
  doc.setDrawColor(...borderGray);
  doc.rect(m, y, w, s4H);

  // Terms box
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.2);
  doc.setTextColor(...textDark);
  const termsPt1 = doc.splitTextToSize(
    'OBS: O hóspede responsabilizar-se-á por qualquer extravio ou dano causado ao mobiliário e equipamentos do quarto. O pequeno-almoço é servido no restaurante das 07h30 às 09h30. Não efetuamos reembolso de valores.',
    w - 5,
  );
  doc.text(termsPt1, m + 2.5, y + 3.5);
  const termsPt2 = doc.splitTextToSize(
    'ATENÇÃO: O cliente deve conferir atentamente todos os dados, serviços, quantidades, cálculos, valores e condições constantes neste documento antes de assinar ou efetuar qualquer pagamento. A assinatura e o pagamento confirmam a conferência e a aceitação das informações e dos valores apresentados.',
    w - 5,
  );
  doc.text(termsPt2, m + 2.5, y + 9.2);

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(5.9);
  doc.setTextColor(...mutedGray);
  const termsEn = doc.splitTextToSize(
    'NOTE: The guest shall be held responsible for any loss or damage caused to the room furniture and equipment. Breakfast is served in the restaurant from 7:30 AM to 9:30 AM. No refunds are issued.\nATTENTION: The customer must carefully verify all details, services, quantities, calculations, amounts, and terms stated in this document before signing or making any payment. Signing and making payment confirm the review and acceptance of the information and amounts presented.',
    w - 5,
  );
  doc.text(termsEn, m + 2.5, y + 17.5);

  const sigLineY = y + 48;
  doc.line(m, y + 32.5, m + w, y + 32.5);
  doc.line(m + w / 2, y + 32.5, m + w / 2, y + s4H);
  doc.line(m + 8, sigLineY, m + w / 2 - 8, sigLineY);
  doc.line(m + w / 2 + 8, sigLineY, m + w - 8, sigLineY);

  if (card.guest_signature_data) {
    try {
      doc.addImage(card.guest_signature_data, 'PNG', m + 18, y + 33.5, 52, 13.5);
    } catch {
      // Ignore invalid signature image data
    }
  }
  if (card.receptionist_signature_data) {
    try {
      doc.addImage(card.receptionist_signature_data, 'PNG', m + w / 2 + 18, y + 33.5, 52, 13.5);
    } catch {
      // Ignore invalid signature image data
    }
  } else if (card.receptionist_name) {
    doc.setFont('times', 'italic');
    doc.setFontSize(9);
    doc.setTextColor(...textDark);
    doc.text(card.receptionist_name, m + w * 0.75, sigLineY - 2, { align: 'center' });
  }

  drawFieldLabel(m + w * 0.25 - 26, sigLineY + 3.6, 'Assinatura do Hóspede', 'Guest Signature');
  drawFieldLabel(m + w * 0.75 - 28, sigLineY + 3.6, 'Rececionista Responsável', 'Receptionist');

  // SECTION 5
  y = drawSectionBar(y + s4H + 2, '5. USO EXCLUSIVO DA RECEÇÃO (CHECK-OUT & CONTROLO)', 'FOR RECEPTION USE ONLY');
  const s5H = 12;
  doc.setDrawColor(...borderGray);
  doc.rect(m, y, w, s5H);
  const c5 = w / 3;
  doc.line(m + c5, y, m + c5, y + s5H);
  doc.line(m + c5 * 2, y, m + c5 * 2, y + s5H);

  drawFieldLabel(m + 2, y + 3.6, 'Chave / Cartão Entregue', 'Key Delivered');
  drawCheck(m + 2, y + 9.2, Boolean(card.key_delivered), 'Sim / Yes');
  doc.setFontSize(7.2);
  doc.text(`Nº Chaves: ${card.key_count || '______'}`, m + 25, y + 9);

  drawFieldLabel(m + c5 + 2, y + 3.6, 'Cópia Doc. Anexada', 'ID Copy Attached');
  drawCheck(m + c5 + 2, y + 9.2, card.id_copy_attached === true, 'Sim / Yes');
  drawCheck(m + c5 + 24, y + 9.2, card.id_copy_attached === false, 'Não / No');

  drawFieldLabel(m + c5 * 2 + 2, y + 3.6, 'Chave Devolvida no Check-out', 'Key Returned');
  drawCheck(m + c5 * 2 + 2, y + 9.2, Boolean(card.key_returned), 'Sim / Yes');
  doc.setFontSize(7.2);
  doc.text(`Visto: ${card.checkout_verified_by || '________'}`, m + c5 * 2 + 24, y + 9);

  // Date & Location line
  y += s5H + 7;
  doc.setFont('times', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(...textDark);
  const dStr = card.signed_day || '____';
  const mStr = card.signed_month || '________________';
  const yStr = card.signed_year || '____';
  doc.text(`${hotelName}, aos  ${dStr}  /  ${mStr}  /  ${yStr} .`, 105, y, { align: 'center' });

  // Two-tone angled footer banner at bottom of A4
  const fy = 281;
  const fh = 16;
  doc.setFillColor(226, 225, 220);
  doc.rect(0, fy, 112, fh, 'F');
  doc.setFillColor(71, 75, 81);
  doc.triangle(104, fy + fh, 114, fy, 210, fy, 'F');
  doc.triangle(104, fy + fh, 210, fy, 210, fy + fh, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(31, 35, 40);
  doc.text(hotelPhone, 10, fy + 6);
  doc.text(hotelEmail, 10, fy + 10.5);
  doc.text(hotelAddress.slice(0, 34), 60, fy + 8.5);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.text(`NIF: ${hotelNif}`, 118, fy + 9);
  doc.line(154, fy + 4, 154, fy + 12);
  doc.setFont('times', 'bold');
  doc.setFontSize(8.4);
  doc.text(hotelName.toUpperCase().slice(0, 26), 158, fy + 9);

  const safeName = (card.reg_number || card.full_name || 'Ficha_Registo').replace(/[^\w-]+/g, '_');
  doc.save(`${safeName}.pdf`);
}
