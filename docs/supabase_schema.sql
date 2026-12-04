-- ============================================================================
-- CIVITAS ESTATE & MAINTENANCE — VERSION 2.1 ENTERPRISE MANAGEMENT SYSTEM SQL
-- Project: https://bkjhlivrqwluvkcgdmsx.supabase.co
-- Production Portal: https://mos.civitasestate.com
-- Security Model: ZERO Anonymous Access · Authenticated Staff Only · Private Storage
-- Safe to run repeatedly (100% idempotent) in Supabase SQL Editor.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. MASTER WORKSPACE SNAPSHOT TABLE (Real-Time Multi-Device State Sync)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.civitas_workspaces (
  workspace_id TEXT PRIMARY KEY,
  company_name TEXT NOT NULL DEFAULT 'Civitas Estate & Maintenance',
  reporting_year INT NOT NULL DEFAULT 2026,
  state_json JSONB NOT NULL,
  version BIGINT NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL DEFAULT 'Founder / CEO',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 2. DOCUMENT ATTACHMENTS INDEX (Uploaded Invoices, Quotes, Receipts)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.civitas_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id TEXT NOT NULL DEFAULT 'civitas-prod',
  doc_type TEXT NOT NULL,
  entity_id TEXT,
  party_name TEXT,
  file_name TEXT NOT NULL,
  storage_path TEXT NOT NULL UNIQUE,
  public_url TEXT,
  mime_type TEXT,
  size_bytes BIGINT,
  uploaded_by TEXT NOT NULL DEFAULT 'Founder / CEO',
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_civitas_documents_workspace
  ON public.civitas_documents (workspace_id, uploaded_at DESC);

-- ----------------------------------------------------------------------------
-- 3. IMMUTABLE CRYPTOGRAPHIC AUDIT LOGS (Append-Only; Blocks UPDATE/DELETE)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.civitas_audit_logs (
  id TEXT PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  details TEXT,
  previous_value TEXT,
  new_value TEXT,
  reason TEXT,
  auth_reference TEXT,
  entry_hash TEXT NOT NULL
);

CREATE OR REPLACE FUNCTION public.prevent_audit_log_modification()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Audit logs are immutable and cannot be modified or deleted.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_audit_logs ON public.civitas_audit_logs;
CREATE TRIGGER trg_immutable_audit_logs
BEFORE UPDATE OR DELETE ON public.civitas_audit_logs
FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_log_modification();

-- ----------------------------------------------------------------------------
-- 4. RELATIONAL REPORTING TABLES (Optional BI / SQL Audit Views)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.civitas_users (
  user_id VARCHAR(16) PRIMARY KEY,
  full_name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  phone TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN (
    'Founder / CEO',
    'Operations Coordinator',
    'Finance & Accounts Officer',
    'Field Supervisor',
    'Board / Internal Auditor'
  )),
  department TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  failed_login_attempts INT NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Suspended')),
  created_date DATE NOT NULL DEFAULT CURRENT_DATE,
  last_login TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS public.civitas_customers (
  customer_id VARCHAR(16) PRIMARY KEY,
  customer_name TEXT NOT NULL,
  category TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  preferred_channel TEXT NOT NULL,
  area TEXT NOT NULL,
  lead_source TEXT NOT NULL,
  first_contact_date DATE NOT NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.civitas_properties (
  property_id VARCHAR(16) PRIMARY KEY,
  customer_id VARCHAR(16) NOT NULL REFERENCES public.civitas_customers(customer_id),
  property_type TEXT NOT NULL,
  area TEXT NOT NULL,
  address_or_description TEXT NOT NULL,
  gps_or_landmark TEXT,
  occupancy_or_use TEXT NOT NULL,
  active TEXT NOT NULL DEFAULT 'Yes'
);

CREATE TABLE IF NOT EXISTS public.civitas_jobs (
  job_id VARCHAR(16) PRIMARY KEY,
  quote_id VARCHAR(16),
  customer_id VARCHAR(16) NOT NULL REFERENCES public.civitas_customers(customer_id),
  property_id VARCHAR(16) NOT NULL REFERENCES public.civitas_properties(property_id),
  division TEXT NOT NULL,
  service_id VARCHAR(16) NOT NULL,
  description TEXT,
  scheduled_date DATE NOT NULL,
  due_date DATE,
  completed_date DATE,
  status TEXT NOT NULL,
  quality_result TEXT NOT NULL DEFAULT 'Not inspected',
  rework_or_complaint TEXT NOT NULL DEFAULT 'No',
  quoted_price NUMERIC(12,2) DEFAULT 0,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS public.civitas_invoices (
  invoice_no VARCHAR(16) PRIMARY KEY,
  customer_id VARCHAR(16) NOT NULL REFERENCES public.civitas_customers(customer_id),
  job_id VARCHAR(16) REFERENCES public.civitas_jobs(job_id),
  subscription_id TEXT,
  invoice_date DATE NOT NULL,
  amount_before_tax NUMERIC(12,2) NOT NULL CHECK (amount_before_tax >= 0),
  credit_note_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (credit_note_amount >= 0),
  cancelled TEXT NOT NULL DEFAULT 'No',
  notes TEXT
);

CREATE TABLE IF NOT EXISTS public.civitas_payments (
  payment_id VARCHAR(16) PRIMARY KEY,
  payment_date DATE NOT NULL,
  invoice_no VARCHAR(16) NOT NULL REFERENCES public.civitas_invoices(invoice_no),
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  wht_deducted_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (wht_deducted_amount >= 0),
  wht_certificate_ref TEXT,
  method TEXT NOT NULL,
  reference TEXT,
  received_by TEXT,
  reconciliation_status TEXT NOT NULL DEFAULT 'Unreconciled',
  reconciled_date DATE,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS public.civitas_expenses (
  expense_id VARCHAR(16) PRIMARY KEY,
  expense_date DATE NOT NULL,
  supplier TEXT NOT NULL,
  supplier_reference TEXT,
  category TEXT NOT NULL,
  job_id VARCHAR(16) REFERENCES public.civitas_jobs(job_id),
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  payment_method TEXT NOT NULL,
  payment_status TEXT NOT NULL DEFAULT 'Unpaid',
  approval_status TEXT NOT NULL DEFAULT 'Pending',
  submitted_by TEXT,
  submitted_at TIMESTAMPTZ,
  approved_by TEXT,
  approved_at TIMESTAMPTZ,
  rejection_reason TEXT,
  self_approval_override_reason TEXT,
  evidence_reference TEXT,
  funding_source TEXT
);

CREATE TABLE IF NOT EXISTS public.civitas_funding (
  funding_id VARCHAR(16) PRIMARY KEY,
  source TEXT NOT NULL,
  financing_class TEXT,
  lender_or_grantor TEXT,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Received',
  amount_requested NUMERIC(12,2) NOT NULL DEFAULT 0,
  amount_approved NUMERIC(12,2) NOT NULL DEFAULT 0,
  amount_received NUMERIC(12,2) NOT NULL DEFAULT 0,
  date_received DATE,
  payment_method TEXT,
  document_reference TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS public.civitas_period_close (
  month DATE PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('Open', 'Closed')),
  closed_by TEXT,
  closed_date DATE,
  invoices_at_close INT DEFAULT 0,
  payments_at_close INT DEFAULT 0,
  expenses_at_close INT DEFAULT 0,
  assignments_at_close INT DEFAULT 0,
  open_check_items_at_close INT DEFAULT 0,
  reopened_by TEXT,
  reopened_date DATE,
  reopen_reason TEXT
);

-- ----------------------------------------------------------------------------
-- 5. ZERO-ANON PRIVILEGE LOCKDOWN & STRICT AUTHENTICATED RLS POLICIES
-- ----------------------------------------------------------------------------
-- Explicitly revoke all privileges from public / anon roles
REVOKE ALL ON public.civitas_workspaces FROM anon, public;
REVOKE ALL ON public.civitas_documents FROM anon, public;
REVOKE ALL ON public.civitas_audit_logs FROM anon, public;
REVOKE ALL ON public.civitas_users FROM anon, public;
REVOKE ALL ON public.civitas_customers FROM anon, public;
REVOKE ALL ON public.civitas_properties FROM anon, public;
REVOKE ALL ON public.civitas_jobs FROM anon, public;
REVOKE ALL ON public.civitas_invoices FROM anon, public;
REVOKE ALL ON public.civitas_payments FROM anon, public;
REVOKE ALL ON public.civitas_expenses FROM anon, public;
REVOKE ALL ON public.civitas_funding FROM anon, public;
REVOKE ALL ON public.civitas_period_close FROM anon, public;

-- Grant strictly required privileges ONLY to authenticated Supabase users
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.civitas_workspaces TO authenticated;
GRANT SELECT, INSERT ON public.civitas_documents TO authenticated;
GRANT SELECT, INSERT ON public.civitas_audit_logs TO authenticated;

-- Enable Row-Level Security on all management tables
ALTER TABLE public.civitas_workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.civitas_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.civitas_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.civitas_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.civitas_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.civitas_properties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.civitas_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.civitas_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.civitas_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.civitas_expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.civitas_funding ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.civitas_period_close ENABLE ROW LEVEL SECURITY;

-- Workspace policies: authenticated staff only, scoped to civitas-prod
DROP POLICY IF EXISTS "civitas_workspaces_select" ON public.civitas_workspaces;
CREATE POLICY "civitas_workspaces_select"
  ON public.civitas_workspaces FOR SELECT
  TO authenticated
  USING (auth.role() = 'authenticated' AND workspace_id = 'civitas-prod');

DROP POLICY IF EXISTS "civitas_workspaces_insert" ON public.civitas_workspaces;
CREATE POLICY "civitas_workspaces_insert"
  ON public.civitas_workspaces FOR INSERT
  TO authenticated
  WITH CHECK (auth.role() = 'authenticated' AND workspace_id = 'civitas-prod');

DROP POLICY IF EXISTS "civitas_workspaces_update" ON public.civitas_workspaces;
CREATE POLICY "civitas_workspaces_update"
  ON public.civitas_workspaces FOR UPDATE
  TO authenticated
  USING (auth.role() = 'authenticated' AND workspace_id = 'civitas-prod')
  WITH CHECK (auth.role() = 'authenticated' AND workspace_id = 'civitas-prod');

-- Document index policies: authenticated staff only
DROP POLICY IF EXISTS "civitas_documents_select" ON public.civitas_documents;
CREATE POLICY "civitas_documents_select"
  ON public.civitas_documents FOR SELECT
  TO authenticated
  USING (auth.role() = 'authenticated' AND workspace_id = 'civitas-prod');

DROP POLICY IF EXISTS "civitas_documents_insert" ON public.civitas_documents;
CREATE POLICY "civitas_documents_insert"
  ON public.civitas_documents FOR INSERT
  TO authenticated
  WITH CHECK (auth.role() = 'authenticated' AND workspace_id = 'civitas-prod');

-- Immutable Audit Logs: authenticated SELECT and INSERT only (UPDATE/DELETE blocked)
DROP POLICY IF EXISTS "civitas_audit_logs_select" ON public.civitas_audit_logs;
CREATE POLICY "civitas_audit_logs_select"
  ON public.civitas_audit_logs FOR SELECT
  TO authenticated
  USING (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "civitas_audit_logs_insert" ON public.civitas_audit_logs;
CREATE POLICY "civitas_audit_logs_insert"
  ON public.civitas_audit_logs FOR INSERT
  TO authenticated
  WITH CHECK (auth.role() = 'authenticated');

-- ----------------------------------------------------------------------------
-- 6. PRIVATE SUPABASE STORAGE BUCKET (SIGNED URLS ONLY — NO PUBLIC ACCESS)
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'civitas-documents',
  'civitas-documents',
  false, -- PRIVATE bucket: files are only accessible via time-limited authenticated signed URLs
  15728640, -- 15 MB per file
  ARRAY['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/csv', 'text/plain', 'application/json']
)
ON CONFLICT (id) DO UPDATE SET public = false;

DROP POLICY IF EXISTS "civitas_docs_storage_select" ON storage.objects;
CREATE POLICY "civitas_docs_storage_select"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (bucket_id = 'civitas-documents' AND auth.role() = 'authenticated');

DROP POLICY IF EXISTS "civitas_docs_storage_insert" ON storage.objects;
CREATE POLICY "civitas_docs_storage_insert"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'civitas-documents' AND auth.role() = 'authenticated');

-- ----------------------------------------------------------------------------
-- 7. ENABLE REALTIME MULTI-DEVICE SYNC ON WORKSPACES
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'civitas_workspaces'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.civitas_workspaces;
  END IF;
END $$;
