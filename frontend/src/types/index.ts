export type UserRole = 'Contractor' | 'Engineer' | 'PM' | 'Admin';

export type RfiStatus =
  | 'Draft'
  | 'Submitted'
  | 'Scheduled'
  | 'Inspected'
  | 'Approved'
  | 'Rejected'
  | 'Partly approved'
  | 'Revoked';

export interface User {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  company: string;
}

export interface Layer {
  id: number;
  package_id: number;
  code: string;
  name: string;
  layer_order: number;
  curing_hours: number;
}

export interface RealignmentEquation {
  back_m: number;
  ahead_m: number;
}

export interface Package {
  id: number;
  code: string;
  name: string;
  contractor_name: string;
  start_chainage_m: number;
  end_chainage_m: number;
  enable_curing_time: boolean;
  enable_revoked_approval: boolean;
  enable_realignment: boolean;
  realignment_equations: RealignmentEquation[];
  enable_min_length: boolean;
  min_length_m: number;
  layers: Layer[];
}

export interface Rfi {
  id: number;
  rfi_no: string;
  base_rfi_no: string;
  revision: number;
  parent_rfi_id: number | null;
  superseded_by_rfi_id: number | null;
  is_split_pending_resubmit: boolean;
  package_id: number;
  package_code: string;
  layer_id: number;
  layer_code: string;
  layer_name: string;
  layer_order: number;
  chainage_from_m: number;
  chainage_to_m: number;
  from_zone: number;
  to_zone: number;
  linear_from_m: number;
  linear_to_m: number;
  approved_from_m: number | null;
  approved_to_m: number | null;
  approved_linear_from_m: number | null;
  approved_linear_to_m: number | null;
  length_m: number;
  approved_length_m: number;
  from_label: string;
  to_label: string;
  range_label: string;
  approved_range_label: string | null;
  status: RfiStatus;
  description: string;
  inspection_notes: string;
  rejection_reason: string;
  revocation_reason: string;
  at_risk: boolean;
  at_risk_reason: string;
  created_by: number;
  created_by_name: string;
  assigned_engineer_id: number | null;
  engineer_name: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  submitted_at: string | null;
  scheduled_at: string | null;
  scheduled_for: string | null;
  inspected_at: string | null;
  approved_at: string | null;
  revoked_at: string | null;
}

export interface AuditLog {
  id: number;
  entity_type: string;
  entity_id: number;
  entity_ref: string;
  action: string;
  field_name: string;
  old_value: string | null;
  new_value: string | null;
  actor_id: number | null;
  actor_name: string;
  actor_role: string;
  reason: string;
  created_at: string;
}

export interface StripSegment {
  linear_from_m: number;
  linear_to_m: number;
  from_label: string;
  to_label: string;
  range_label: string;
  length_m: number;
  status: 'approved' | 'under_inspection' | 'rejected' | 'not_started';
  at_risk: boolean;
  revoked: boolean;
  rfi_ids: number[];
  rfi_nos: string[];
}

export interface StripLayerRow {
  layer_id: number;
  code: string;
  name: string;
  layer_order: number;
  km_done: number;
  segments: StripSegment[];
}

export interface PlannedActualPoint {
  month: string;
  planned_incremental_km: number;
  planned_cumulative_km: number;
  actual_cumulative_km: number;
}

export interface LayerSummaryItem {
  layer_id: number;
  code: string;
  name: string;
  layer_order: number;
  km_done: number;
  at_risk_km: number;
  total_package_km: number;
  percent_done: number;
  planned_to_date_km: number;
  actual_to_date_km: number;
  variance_km: number;
  days_behind: number;
  series: PlannedActualPoint[];
}

export interface DashboardResponse {
  package: Package & { total_package_km: number };
  as_on_date: string;
  layer_summary: LayerSummaryItem[];
  strip_view: {
    total_physical_m: number;
    layers: StripLayerRow[];
  };
  stuck_stretches: {
    stalledNextLayer: {
      package_id: number;
      package_code: string;
      approved_layer_code: string;
      next_layer_code: string;
      linear_from_m: number;
      linear_to_m: number;
      range_label: string;
      length_m: number;
      approved_at: string;
      days_waiting: number;
    }[];
    pendingInspection: {
      rfi_id: number;
      rfi_no: string;
      package_code: string;
      layer_code: string;
      range_label: string;
      status: string;
      submitted_at: string;
      hours_waiting: number;
    }[];
  };
  status_counts: Record<string, number>;
}
