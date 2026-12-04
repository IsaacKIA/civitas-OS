-- ============================================================================
-- CIVITAS ESTATE & MAINTENANCE — VERSION 2.1 ZERO-TRUST ENTERPRISE LOCKDOWN SQL
-- Project: https://bkjhlivrqwluvkcgdmsx.supabase.co
-- Production Portal: https://mos.civitasestate.com
-- Security Model:
--   1. ZERO Anonymous Access (REVOKE ALL FROM anon, public)
--   2. Database-Kernel Email Whitelist (civitas_authorized_staff) — even if an
--      outsider somehow obtained an authenticated JWT, Postgres returns 0 rows.
--   3. Database-Kernel Role Enforcement — Board/Internal Auditors are READ-ONLY
--      at the PostgreSQL layer; ONLY Founder/CEO can modify staff permissions.
--   4. PRIVATE Signed-URL-Only Receipt Storage (civitas-documents).
-- Safe to run repeatedly (100% idempotent) in Supabase SQL Editor.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. DATABASE-KERNEL AUTHORIZED STAFF WHITELIST (SOURCE OF TRUTH FOR RLS)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.civitas_authorized_staff (
  email TEXT PRIMARY KEY,
  user_id VARCHAR(16) NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN (
    'Founder / CEO',
    'Operations Coordinator',
    'Finance & Accounts Officer',
    'Field Supervisor',
    'Board / Internal Auditor'
  )),
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Suspended')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed Primary Founder (Isaac Agya Koomson) — idempotent
INSERT INTO public.civitas_authorized_staff (email, user_id, full_name, role, status)
VALUES ('admin@civitasestate.com', 'U0001', 'Isaac Agya Koomson', 'Founder / CEO', 'Active')
ON CONFLICT (email) DO UPDATE
SET role = 'Founder / CEO', status = 'Active', updated_at = NOW();

-- SECURITY DEFINER helper functions (cannot be bypassed by client JWT tampering)
CREATE OR REPLACE FUNCTION public.civitas_current_email()
RETURNS TEXT AS $$
  SELECT lower(coalesce(auth.jwt() ->> 'email', ''));
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_civitas_active_staff()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.civitas_authorized_staff
    WHERE lower(email) = public.civitas_current_email()
      AND status = 'Active'
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_civitas_writer()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.civitas_authorized_staff
    WHERE lower(email) = public.civitas_current_email()
      AND status = 'Active'
      AND role <> 'Board / Internal Auditor'
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_civitas_founder()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.civitas_authorized_staff
    WHERE lower(email) = public.civitas_current_email()
      AND status = 'Active'
      AND role = 'Founder / CEO'
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- ----------------------------------------------------------------------------
-- 2. MASTER WORKSPACE SNAPSHOT TABLE (Real-Time Multi-Device State Sync)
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
-- 3. DOCUMENT ATTACHMENTS INDEX (Uploaded Invoices, Quotes, Receipts)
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
-- 4. IMMUTABLE CRYPTOGRAPHIC AUDIT LOGS (Append-Only; Blocks UPDATE/DELETE)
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
-- 5. ZERO-ANON PRIVILEGE REVOCATION & DATABASE-KERNEL RLS POLICIES
-- ----------------------------------------------------------------------------
REVOKE ALL ON public.civitas_authorized_staff FROM anon, public;
REVOKE ALL ON public.civitas_workspaces FROM anon, public;
REVOKE ALL ON public.civitas_documents FROM anon, public;
REVOKE ALL ON public.civitas_audit_logs FROM anon, public;

GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.civitas_authorized_staff TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.civitas_workspaces TO authenticated;
GRANT SELECT, INSERT ON public.civitas_documents TO authenticated;
GRANT SELECT, INSERT ON public.civitas_audit_logs TO authenticated;

ALTER TABLE public.civitas_authorized_staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.civitas_workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.civitas_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.civitas_audit_logs ENABLE ROW LEVEL SECURITY;

-- Authorized Staff Whitelist: Active staff can read; ONLY Founder/CEO can modify
DROP POLICY IF EXISTS "civitas_staff_select" ON public.civitas_authorized_staff;
CREATE POLICY "civitas_staff_select"
  ON public.civitas_authorized_staff FOR SELECT TO authenticated
  USING (public.is_civitas_active_staff());

DROP POLICY IF EXISTS "civitas_staff_insert_founder" ON public.civitas_authorized_staff;
CREATE POLICY "civitas_staff_insert_founder"
  ON public.civitas_authorized_staff FOR INSERT TO authenticated
  WITH CHECK (public.is_civitas_founder());

DROP POLICY IF EXISTS "civitas_staff_update_founder" ON public.civitas_authorized_staff;
CREATE POLICY "civitas_staff_update_founder"
  ON public.civitas_authorized_staff FOR UPDATE TO authenticated
  USING (public.is_civitas_founder())
  WITH CHECK (public.is_civitas_founder());

DROP POLICY IF EXISTS "civitas_staff_delete_founder" ON public.civitas_authorized_staff;
CREATE POLICY "civitas_staff_delete_founder"
  ON public.civitas_authorized_staff FOR DELETE TO authenticated
  USING (public.is_civitas_founder() AND lower(email) <> 'admin@civitasestate.com');

-- Master Workspace: Active staff read; Active non-auditor writers write
DROP POLICY IF EXISTS "civitas_workspaces_select" ON public.civitas_workspaces;
CREATE POLICY "civitas_workspaces_select"
  ON public.civitas_workspaces FOR SELECT TO authenticated
  USING (public.is_civitas_active_staff() AND workspace_id = 'civitas-prod');

DROP POLICY IF EXISTS "civitas_workspaces_insert" ON public.civitas_workspaces;
CREATE POLICY "civitas_workspaces_insert"
  ON public.civitas_workspaces FOR INSERT TO authenticated
  WITH CHECK (public.is_civitas_writer() AND workspace_id = 'civitas-prod');

DROP POLICY IF EXISTS "civitas_workspaces_update" ON public.civitas_workspaces;
CREATE POLICY "civitas_workspaces_update"
  ON public.civitas_workspaces FOR UPDATE TO authenticated
  USING (public.is_civitas_writer() AND workspace_id = 'civitas-prod')
  WITH CHECK (public.is_civitas_writer() AND workspace_id = 'civitas-prod');

-- Document Metadata: Active staff read; Writers insert
DROP POLICY IF EXISTS "civitas_documents_select" ON public.civitas_documents;
CREATE POLICY "civitas_documents_select"
  ON public.civitas_documents FOR SELECT TO authenticated
  USING (public.is_civitas_active_staff() AND workspace_id = 'civitas-prod');

DROP POLICY IF EXISTS "civitas_documents_insert" ON public.civitas_documents;
CREATE POLICY "civitas_documents_insert"
  ON public.civitas_documents FOR INSERT TO authenticated
  WITH CHECK (public.is_civitas_writer() AND workspace_id = 'civitas-prod');

-- Immutable Audit Logs: Active staff SELECT & INSERT only (UPDATE/DELETE forbidden)
DROP POLICY IF EXISTS "civitas_audit_logs_select" ON public.civitas_audit_logs;
CREATE POLICY "civitas_audit_logs_select"
  ON public.civitas_audit_logs FOR SELECT TO authenticated
  USING (public.is_civitas_active_staff());

DROP POLICY IF EXISTS "civitas_audit_logs_insert" ON public.civitas_audit_logs;
CREATE POLICY "civitas_audit_logs_insert"
  ON public.civitas_audit_logs FOR INSERT TO authenticated
  WITH CHECK (public.is_civitas_active_staff());

-- ----------------------------------------------------------------------------
-- 6. PRIVATE SUPABASE STORAGE BUCKET (WHITELISTED STAFF SIGNED URLS ONLY)
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'civitas-documents',
  'civitas-documents',
  false,
  15728640,
  ARRAY['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/csv', 'text/plain', 'application/json']
)
ON CONFLICT (id) DO UPDATE SET public = false;

DROP POLICY IF EXISTS "civitas_docs_storage_select" ON storage.objects;
CREATE POLICY "civitas_docs_storage_select"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'civitas-documents' AND public.is_civitas_active_staff());

DROP POLICY IF EXISTS "civitas_docs_storage_insert" ON storage.objects;
CREATE POLICY "civitas_docs_storage_insert"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'civitas-documents' AND public.is_civitas_writer());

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
