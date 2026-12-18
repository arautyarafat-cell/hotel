export type UserRole =
  | 'Superadministrador'
  | 'Administrador'
  | 'Gerente'
  | 'Rececionista'
  | 'Contabilista'
  | 'Funcionário'
  | 'Responsável de limpeza'
  | 'Responsável de armazém';

export const SERVICES_OPERATIONS_ROLES: readonly UserRole[] = [
  'Superadministrador',
  'Administrador',
  'Gerente',
];

export function hasServicesOperationsAccess(role: UserRole): boolean {
  return SERVICES_OPERATIONS_ROLES.includes(role);
}

export interface UserPermissions {
  view: boolean;
  create: boolean;
  edit: boolean;
  delete: boolean;
  reports: boolean;
  finance: boolean;
  users: boolean;
  settings: boolean;
}

export interface AuthUser {
  id: number;
  employee_id?: number | null;
  employee_code?: string | null;
  employee_status?: string | null;
  employee_department?: string | null;
  employee_role_title?: string | null;
  employee_hire_date?: string | null;
  employee_shift?: string | null;
  full_name: string;
  email: string;
  role: UserRole;
  permissions: UserPermissions;
  is_active: boolean;
  avatar_url?: string | null;
  phone?: string;
  alt_phone?: string;
  birth_date?: string;
  gender?: string;
  nationality?: string;
  doc_type?: string;
  doc_number?: string;
  nif?: string;
  address?: string;
  city?: string;
  department?: string;
  job_title?: string;
  emergency_contact_name?: string;
  emergency_contact_phone?: string;
  bio?: string;
  last_login?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface UnlinkedEmployeeSummary {
  id: number;
  employee_code: string;
  full_name: string;
  photo_url?: string;
  birth_date?: string;
  gender?: string;
  nationality?: string;
  doc_type?: string;
  doc_number?: string;
  nif?: string;
  role_title: string;
  department: string;
  phone: string;
  alt_phone?: string;
  email: string;
  address?: string;
  city?: string;
  emergency_contact_name?: string;
  emergency_contact_phone?: string;
  shift: string;
  hire_date: string;
  status: Employee['status'];
}

export type RoomStatus =
  | 'Disponível'
  | 'Ocupado'
  | 'Reservado'
  | 'Em limpeza'
  | 'Em manutenção'
  | 'Bloqueado';

export interface RoomCategory {
  id: number;
  name: string;
  description: string;
  base_price: number;
  max_capacity: number;
  default_beds: number;
  amenities: string[];
  image_url: string;
  area_sqm?: number;
  bed_type?: string;
  included_services?: string[];
  gallery?: string[];
  conditions?: string;
}

export interface Room {
  id: number;
  number: string;
  category_id: number;
  category_name?: string;
  floor: number;
  location_wing: string;
  capacity: number;
  beds: number;
  price_per_night: number;
  status: RoomStatus;
  features: string[];
  photo_url: string;
  area_sqm?: number | null;
  bed_type?: string;
  public_description?: string;
  gallery?: string[];
  notes: string;
  updated_at?: string;
}

export interface Guest {
  id: number;
  guest_id?: number;
  guest_uid?: string;
  full_name: string;
  photo_url?: string;
  gender?: string;
  birth_date?: string;
  nationality?: string;
  doc_type: string;
  doc_number: string;
  phone: string;
  whatsapp?: string;
  email?: string;
  address?: string;
  country?: string;
  city?: string;
  preferences?: string;
  notes?: string;
  is_vip: boolean;
  registration_source?: string;
  total_stays?: number;
  total_spent?: number;
  created_at: string;
}

export type ReservationStatus =
  | 'Pendente'
  | 'Confirmada'
  | 'Recusada'
  | 'Cancelada'
  | 'No-show'
  | 'Em hospedagem'
  | 'Concluída';

export interface LinkedGuest {
  id: number;
  guest_uid?: string;
  full_name: string;
  doc_type: string;
  doc_number: string;
  phone: string;
  is_primary: boolean;
  role: string;
}

export type ReservationChannel = 'Presencial' | 'Telefone' | 'Online';
export type BookingSource = 'Painel Administrativo' | 'Site Público';

export interface ReservationHistoryEntry {
  id: number;
  reservation_id: number;
  action: string;
  previous_status: string;
  new_status: string;
  reason: string;
  details: string;
  actor_type: string;
  actor_id?: number | null;
  actor_name: string;
  created_at: string;
}

export interface ReservationNotificationLog {
  id: number;
  reservation_id: number;
  recipient_email: string;
  recipient_name: string;
  event_type: string;
  channel: string;
  subject: string;
  body_preview: string;
  status: 'Enviada' | 'Falhada' | 'Não configurada' | 'Pendente';
  error_message: string;
  sent_at?: string | null;
  created_at: string;
}

export interface Reservation {
  id: number;
  code: string;
  guest_id: number | null;
  guest_uid?: string;
  guest_name?: string;
  guest_phone?: string;
  guest_email?: string;
  guest_doc_type?: string;
  guest_doc?: string;
  guest_nationality?: string;
  guest_address?: string;
  room_id: number;
  room_number?: string;
  category_name?: string;
  channel: ReservationChannel;
  booking_source?: BookingSource;
  booking_group_code?: string;
  rooms_requested?: number;
  check_in_date: string;
  check_out_date: string;
  actual_check_in?: string | null;
  actual_check_out?: string | null;
  adults: number;
  children: number;
  companions: string[];
  linked_guests?: LinkedGuest[];
  stay_id?: number | null;
  stay_code?: string | null;
  stay_status?: 'Ativa' | 'Concluída' | null;
  reg_card_id?: number | null;
  reg_number?: string | null;
  status: ReservationStatus;
  nightly_rate: number;
  discount_amount: number;
  deposit_paid: number;
  total_room_amount: number;
  charges_total?: number;
  notes: string;
  special_requests?: string;
  rejection_reason?: string;
  cancellation_reason?: string;
  reviewed_by?: string;
  reviewed_at?: string | null;
  confirmed_at?: string | null;
  rejected_at?: string | null;
  cancelled_at?: string | null;
  confirmation_sent_at?: string | null;
  online_guest_name?: string;
  online_guest_nationality?: string;
  online_guest_doc_type?: string;
  online_guest_doc_number?: string;
  online_guest_phone?: string;
  online_guest_email?: string;
  online_guest_address?: string;
  created_by?: string;
  created_at: string;
}

export interface Stay {
  id: number;
  stay_code: string;
  reservation_id?: number | null;
  reservation_code?: string | null;
  primary_guest_id: number;
  primary_guest_uid?: string;
  primary_guest_name?: string;
  primary_guest_doc_type?: string;
  primary_guest_doc?: string;
  primary_guest_phone?: string;
  primary_guest_nationality?: string;
  room_id: number;
  room_number?: string;
  category_name?: string;
  status: 'Ativa' | 'Concluída';
  check_in_at: string;
  expected_check_out_date: string;
  check_out_at?: string | null;
  adults: number;
  children: number;
  nightly_rate: number;
  discount_amount: number;
  deposit_paid: number;
  total_room_amount: number;
  charges_total?: number;
  reg_card_id?: number | null;
  reg_number?: string | null;
  stay_guests?: LinkedGuest[];
  notes: string;
  created_by?: string;
  created_at: string;
}

export interface RoomCharge {
  id: number;
  reservation_id: number;
  room_id: number;
  source: 'Restaurante' | 'Bar' | 'Lavandaria' | 'Eventos' | 'Outros Serviços';
  description: string;
  quantity: number;
  unit_price: number;
  total_amount: number;
  created_at: string;
  created_by?: string;
}

export interface InvoiceItem {
  description: string;
  quantity: number;
  unit_price: number;
  total: number;
}

export interface Invoice {
  id: number;
  doc_number: string;
  doc_type: 'Fatura' | 'Recibo' | 'Nota de Pagamento';
  reservation_id?: number | null;
  reservation_code?: string | null;
  guest_id?: number | null;
  guest_name?: string | null;
  guest_doc?: string | null;
  issue_date: string;
  due_date: string;
  subtotal: number;
  discount_amount: number;
  tax_rate: number;
  tax_amount: number;
  total_amount: number;
  paid_amount: number;
  status: 'Pendente' | 'Parcial' | 'Pago' | 'Cancelado';
  items: InvoiceItem[];
  notes: string;
  created_by?: string;
  created_at: string;
}

export interface Payment {
  id: number;
  invoice_id: number;
  invoice_number?: string;
  reservation_id?: number | null;
  guest_id?: number | null;
  guest_name?: string | null;
  amount: number;
  method: string;
  reference: string;
  payment_date: string;
  notes: string;
  created_by?: string;
  created_at: string;
}

export interface FinancialTransaction {
  id: number;
  type: 'Receita' | 'Despesa';
  category: string;
  description: string;
  amount: number;
  due_date: string;
  paid_date?: string | null;
  status: 'Pago' | 'Pendente' | 'Atrasado';
  payment_method: string;
  reference_type?: string;
  reference_id?: number;
  created_by?: string;
  created_at: string;
}

export interface Supplier {
  id: number;
  name: string;
  nif: string;
  phone: string;
  email: string;
  address: string;
  category: string;
}

export interface StockItem {
  id: number;
  name: string;
  sku: string;
  category: string;
  unit: string;
  quantity: number;
  min_stock: number;
  unit_cost: number;
  expiry_date?: string | null;
  supplier_id?: number | null;
  supplier_name?: string | null;
  location: string;
  updated_at: string;
}

export interface StockMovement {
  id: number;
  item_id: number;
  item_name?: string;
  type: 'Entrada' | 'Saída' | 'Ajuste';
  quantity: number;
  reason: string;
  unit_cost: number;
  supplier_id?: number | null;
  created_by?: string;
  created_at: string;
}

export type EmployeeDocumentCategory =
  | 'Identificação (BI/Passaporte)'
  | 'NIF / Fiscal'
  | 'INSS / Segurança Social'
  | 'Contrato de Trabalho'
  | 'Registo Criminal'
  | 'Cartão de Sanidade / Médico'
  | 'Certificado / Formação'
  | 'Comprovativo Bancário'
  | 'Outro';

export interface EmployeeDocument {
  id: string;
  title: string;
  category: EmployeeDocumentCategory;
  doc_number?: string;
  issue_date?: string;
  expiry_date?: string;
  file_url?: string;
  file_name?: string;
  notes?: string;
}

export interface Employee {
  id: number;
  employee_code: string;
  full_name: string;
  photo_url?: string;
  birth_date?: string;
  gender?: string;
  marital_status?: string;
  nationality?: string;
  doc_type?: string;
  doc_number?: string;
  doc_issue_date?: string;
  doc_expiry_date?: string;
  nif?: string;
  inss_number?: string;
  health_card_expiry?: string;
  criminal_record_status?: string;
  role_title: string;
  department: string;
  phone: string;
  alt_phone?: string;
  email: string;
  address?: string;
  city?: string;
  emergency_contact_name?: string;
  emergency_contact_phone?: string;
  contract_type?: string;
  contract_end_date?: string;
  salary: number;
  allowances?: number;
  shift: string;
  schedule_days: string;
  hire_date: string;
  status: 'Ativo' | 'Férias' | 'Suspenso' | 'Inativo';
  bank_name?: string;
  bank_account_holder?: string;
  bank_account_number?: string;
  iban?: string;
  payment_preference?: string;
  documents?: EmployeeDocument[];
  notes: string;
  user_id?: number | null;
  user_role?: UserRole | null;
  user_email?: string | null;
  user_is_active?: boolean | null;
}

export interface AttendanceRecord {
  id: number;
  employee_id: number;
  employee_name?: string;
  department?: string;
  date: string;
  status: 'Presente' | 'Falta' | 'Atraso' | 'Folga';
  check_in_time?: string;
  check_out_time?: string;
  notes: string;
}

export interface LeaveRecord {
  id: number;
  employee_id: number;
  employee_name?: string;
  department?: string;
  type: 'Férias' | 'Licença Médica' | 'Licença Pessoal';
  start_date: string;
  end_date: string;
  status: 'Aprovada' | 'Pendente' | 'Rejeitada';
  notes: string;
}

export interface HousekeepingTask {
  id: number;
  room_id: number;
  room_number?: string;
  floor?: number;
  room_status?: RoomStatus;
  assigned_employee_id?: number | null;
  employee_name?: string | null;
  task_type: 'Limpeza Diária' | 'Limpeza Check-out' | 'Limpeza Profunda' | 'Inspeção';
  status: 'Pendente' | 'Em Limpeza' | 'Concluída' | 'Inspecionada';
  priority: 'Normal' | 'Urgente';
  scheduled_date: string;
  completed_at?: string | null;
  inspected_by?: string | null;
  notes: string;
}

export interface MaintenanceTicket {
  id: number;
  room_id?: number | null;
  room_number?: string | null;
  area: string;
  title: string;
  description: string;
  photo_url?: string;
  priority: 'Baixa' | 'Média' | 'Alta' | 'Crítica';
  assigned_employee_id?: number | null;
  employee_name?: string | null;
  status: 'Aberto' | 'Em Progresso' | 'Resolvido' | 'Cancelado';
  cost: number;
  opened_at: string;
  resolved_at?: string | null;
  notes: string;
}

export interface AuditLog {
  id: number;
  user_id?: number | null;
  user_name: string;
  user_role: string;
  action: string;
  module: string;
  entity_id?: string | null;
  details: string;
  created_at: string;
}

export interface BackupRecord {
  id: number;
  filename: string;
  type: 'Automático' | 'Manual';
  size_bytes: number;
  created_by: string;
  created_at: string;
}

export interface HotelPhotoItem {
  title: string;
  url: string;
}

export interface HotelServiceItem {
  name: string;
  description: string;
  included: boolean;
}

export interface HotelSettings {
  id: number;
  hotel_name: string;
  logo_url: string;
  address: string;
  phone: string;
  email: string;
  nif: string;
  currency: 'AOA' | 'USD' | 'EUR';
  exchange_rates: Record<string, number>;
  language: string;
  timezone: string;
  tax_rate: number;
  invoice_prefix: string;
  receipt_prefix: string;
  note_prefix: string;
  next_doc_number: number;
  invoice_template: 'classic' | 'modern' | 'executive';
  checkin_time: string;
  checkout_time: string;
  cancellation_policy: string;
  booking_rules: string;
  payment_methods: string[];
  auto_backup_hours: number;
  hotel_tagline?: string;
  hotel_description?: string;
  whatsapp?: string;
  city?: string;
  country?: string;
  hotel_photos?: HotelPhotoItem[];
  hotel_services?: HotelServiceItem[];
}

export interface PublicHotelCategory {
  id: number;
  name: string;
  description: string;
  base_price: number;
  max_capacity: number;
  default_beds: number;
  area_sqm: number;
  bed_type: string;
  amenities: string[];
  included_services: string[];
  image_url: string;
  gallery: string[];
  conditions: string;
  total_rooms: number;
  bookable_rooms: number;
}

export interface PublicRoomOption {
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
}

export interface PublicAvailabilityCategory {
  category_id: number;
  category_name: string;
  description: string;
  base_price: number;
  nightly_rate_min: number;
  nightly_rate_max: number;
  max_capacity: number;
  default_beds: number;
  area_sqm: number;
  bed_type: string;
  amenities: string[];
  included_services: string[];
  image_url: string;
  gallery: string[];
  conditions: string;
  available_count: number;
  can_fulfill_request: boolean;
  nights: number;
  estimated_total: number;
  available_rooms: PublicRoomOption[];
}

export interface NotificationItem {
  id: string;
  category: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  description: string;
  targetModule: string;
  timestamp: string;
}

export interface DashboardData {
  kpis: {
    totalRooms: number;
    availableRooms: number;
    occupiedRooms: number;
    reservedRooms: number;
    maintenanceRooms: number;
    cleaningRooms: number;
    occupancyRate: number;
    occupancyDelta?: number;
    newReservations?: number;
    newReservationsDelta?: number;
    activeGuests?: number;
    activeGuestsDelta?: number;
    totalGuests?: number;
    todayCheckIns: number;
    todayCheckInsDelta?: number;
    todayCheckOuts: number;
    todayCheckOutsDelta?: number;
    futureReservations: number;
    futureReservationsDelta?: number;
    cancelledReservations: number;
    cancelledReservationsDelta?: number;
    dailyRevenue: number;
    monthlyRevenue: number;
    annualRevenue: number;
    totalExpenses: number;
    netProfit: number;
    netProfitDelta?: number;
    revpar: number;
    adr: number;
  };
  charts: {
    monthlySeries: Array<{
      month: string;
      revenue: number;
      expenses: number;
      bookings: number;
      occupancy: number;
    }>;
    categoryPerformance: Array<{
      category: string;
      rooms: number;
      occupied: number;
      revenue: number;
    }>;
    paymentMethods: Array<{
      method: string;
      total: number;
      count: number;
    }>;
  };
  recentActivities: AuditLog[];
  alerts: NotificationItem[];
}

export interface AttachedRegistrationDocument {
  id: string;
  name: string;
  mime_type: string;
  data_url: string;
  uploaded_at: string;
}

export interface GuestRegistrationCard {
  id: number;
  reg_number: string;
  guest_id?: number | null;
  guest_uid?: string | null;
  linked_guest_name?: string | null;
  reservation_id?: number | null;
  reservation_code?: string | null;
  stay_id?: number | null;
  stay_code?: string | null;
  full_name: string;
  birth_date: string;
  nationality: string;
  gender: '' | 'M' | 'F';
  occupation: string;
  doc_type: '' | 'B.I.' | 'Passaporte' | 'C. Residente';
  doc_number: string;
  doc_expiry_date: string;
  visa_number: string;
  country_entry_date: string;
  residence_city_country: string;
  phone: string;
  email: string;
  company_name: string;
  company_nif: string;
  room_number: string;
  room_type: '' | 'Single' | 'Vip' | 'Casal' | 'W';
  adults: string;
  children: string;
  checkin_datetime: string;
  checkout_datetime: string;
  nights: string;
  vehicle_plate: string;
  purpose_of_visit: '' | 'Lazer' | 'Negócios' | 'Evento' | 'Outro';
  daily_rate: string;
  payment_method: '' | 'TPA' | 'Dinheiro' | 'Transf.' | 'Empres';
  guest_signature_data: string;
  receptionist_name: string;
  receptionist_signature_data: string;
  key_delivered: boolean;
  key_count: string;
  id_copy_attached: boolean | null;
  key_returned: boolean;
  checkout_verified_by: string;
  signed_day: string;
  signed_month: string;
  signed_year: string;
  attached_documents: AttachedRegistrationDocument[];
  created_by?: string;
  created_at?: string;
  updated_at?: string;
}
