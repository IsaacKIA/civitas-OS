/**
 * Copy-paste-ready Zero-Trust Enterprise Lockdown SQL for Civitas MOS
 * Enforces Database-Kernel Email Whitelist (civitas_authorized_staff),
 * Read-Only Auditor enforcement at Postgres level, and Private Signed Storage.
 */

export const SUPABASE_SETUP_SQL = `-- CIVITAS MOS v2.1 — ZERO-TRUST DATABASE-KERNEL LOCKDOWN SQL
-- Safe to run repeatedly in Supabase SQL Editor.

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

INSERT INTO public.civitas_authorized_staff (email, user_id, full_name, role, status)
VALUES ('admin@civitasestate.com', 'U0001', 'Isaac Agya Koomson', 'Founder / CEO', 'Active')
ON CONFLICT (email) DO UPDATE SET role = 'Founder / CEO', status = 'Active', updated_at = NOW();

CREATE OR REPLACE FUNCTION public.civitas_current_email()
RETURNS TEXT AS $$
  SELECT lower(coalesce(auth.jwt() ->> 'email', ''));
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_civitas_active_staff()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.civitas_authorized_staff
    WHERE lower(email) = public.civitas_current_email() AND status = 'Active'
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_civitas_writer()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.civitas_authorized_staff
    WHERE lower(email) = public.civitas_current_email()
      AND status = 'Active' AND role <> 'Board / Internal Auditor'
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_civitas_founder()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.civitas_authorized_staff
    WHERE lower(email) = public.civitas_current_email()
      AND status = 'Active' AND role = 'Founder / CEO'
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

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

DROP POLICY IF EXISTS "civitas_staff_select" ON public.civitas_authorized_staff;
CREATE POLICY "civitas_staff_select" ON public.civitas_authorized_staff FOR SELECT TO authenticated USING (public.is_civitas_active_staff());
DROP POLICY IF EXISTS "civitas_staff_insert_founder" ON public.civitas_authorized_staff;
CREATE POLICY "civitas_staff_insert_founder" ON public.civitas_authorized_staff FOR INSERT TO authenticated WITH CHECK (public.is_civitas_founder());
DROP POLICY IF EXISTS "civitas_staff_update_founder" ON public.civitas_authorized_staff;
CREATE POLICY "civitas_staff_update_founder" ON public.civitas_authorized_staff FOR UPDATE TO authenticated USING (public.is_civitas_founder()) WITH CHECK (public.is_civitas_founder());
DROP POLICY IF EXISTS "civitas_staff_delete_founder" ON public.civitas_authorized_staff;
CREATE POLICY "civitas_staff_delete_founder" ON public.civitas_authorized_staff FOR DELETE TO authenticated USING (public.is_civitas_founder() AND lower(email) <> 'admin@civitasestate.com');

DROP POLICY IF EXISTS "civitas_workspaces_select" ON public.civitas_workspaces;
CREATE POLICY "civitas_workspaces_select" ON public.civitas_workspaces FOR SELECT TO authenticated USING (public.is_civitas_active_staff() AND workspace_id = 'civitas-prod');
DROP POLICY IF EXISTS "civitas_workspaces_insert" ON public.civitas_workspaces;
CREATE POLICY "civitas_workspaces_insert" ON public.civitas_workspaces FOR INSERT TO authenticated WITH CHECK (public.is_civitas_writer() AND workspace_id = 'civitas-prod');
DROP POLICY IF EXISTS "civitas_workspaces_update" ON public.civitas_workspaces;
CREATE POLICY "civitas_workspaces_update" ON public.civitas_workspaces FOR UPDATE TO authenticated USING (public.is_civitas_writer() AND workspace_id = 'civitas-prod') WITH CHECK (public.is_civitas_writer() AND workspace_id = 'civitas-prod');

DROP POLICY IF EXISTS "civitas_documents_select" ON public.civitas_documents;
CREATE POLICY "civitas_documents_select" ON public.civitas_documents FOR SELECT TO authenticated USING (public.is_civitas_active_staff() AND workspace_id = 'civitas-prod');
DROP POLICY IF EXISTS "civitas_documents_insert" ON public.civitas_documents;
CREATE POLICY "civitas_documents_insert" ON public.civitas_documents FOR INSERT TO authenticated WITH CHECK (public.is_civitas_writer() AND workspace_id = 'civitas-prod');

DROP POLICY IF EXISTS "civitas_audit_logs_select" ON public.civitas_audit_logs;
CREATE POLICY "civitas_audit_logs_select" ON public.civitas_audit_logs FOR SELECT TO authenticated USING (public.is_civitas_active_staff());
DROP POLICY IF EXISTS "civitas_audit_logs_insert" ON public.civitas_audit_logs;
CREATE POLICY "civitas_audit_logs_insert" ON public.civitas_audit_logs FOR INSERT TO authenticated WITH CHECK (public.is_civitas_active_staff());

UPDATE storage.buckets SET public = false WHERE id = 'civitas-documents';
DROP POLICY IF EXISTS "civitas_docs_storage_select" ON storage.objects;
CREATE POLICY "civitas_docs_storage_select" ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'civitas-documents' AND public.is_civitas_active_staff());
DROP POLICY IF EXISTS "civitas_docs_storage_insert" ON storage.objects;
CREATE POLICY "civitas_docs_storage_insert" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'civitas-documents' AND public.is_civitas_writer());`;
