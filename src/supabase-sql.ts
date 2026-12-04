/**
 * Copy-paste-ready Enterprise Lockdown SQL for Civitas Management Operating System (MOS)
 * Mirrors docs/supabase_schema.sql — ZERO anon access, authenticated staff only, PRIVATE storage.
 */

export const SUPABASE_SETUP_SQL = `-- CIVITAS MANAGEMENT OPERATING SYSTEM v2.1 — ENTERPRISE LOCKDOWN SQL
-- Zero Anonymous Access · Authenticated Staff Only · Private Signed Storage
-- Safe to run repeatedly in Supabase SQL Editor.

REVOKE ALL ON public.civitas_workspaces FROM anon, public;
REVOKE ALL ON public.civitas_documents FROM anon, public;
REVOKE ALL ON public.civitas_audit_logs FROM anon, public;

GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.civitas_workspaces TO authenticated;
GRANT SELECT, INSERT ON public.civitas_documents TO authenticated;
GRANT SELECT, INSERT ON public.civitas_audit_logs TO authenticated;

ALTER TABLE public.civitas_workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.civitas_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.civitas_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "civitas_workspaces_select" ON public.civitas_workspaces;
CREATE POLICY "civitas_workspaces_select" ON public.civitas_workspaces FOR SELECT TO authenticated
  USING (auth.role() = 'authenticated' AND workspace_id = 'civitas-prod');

DROP POLICY IF EXISTS "civitas_workspaces_insert" ON public.civitas_workspaces;
CREATE POLICY "civitas_workspaces_insert" ON public.civitas_workspaces FOR INSERT TO authenticated
  WITH CHECK (auth.role() = 'authenticated' AND workspace_id = 'civitas-prod');

DROP POLICY IF EXISTS "civitas_workspaces_update" ON public.civitas_workspaces;
CREATE POLICY "civitas_workspaces_update" ON public.civitas_workspaces FOR UPDATE TO authenticated
  USING (auth.role() = 'authenticated' AND workspace_id = 'civitas-prod')
  WITH CHECK (auth.role() = 'authenticated' AND workspace_id = 'civitas-prod');

DROP POLICY IF EXISTS "civitas_documents_select" ON public.civitas_documents;
CREATE POLICY "civitas_documents_select" ON public.civitas_documents FOR SELECT TO authenticated
  USING (auth.role() = 'authenticated' AND workspace_id = 'civitas-prod');

DROP POLICY IF EXISTS "civitas_documents_insert" ON public.civitas_documents;
CREATE POLICY "civitas_documents_insert" ON public.civitas_documents FOR INSERT TO authenticated
  WITH CHECK (auth.role() = 'authenticated' AND workspace_id = 'civitas-prod');

DROP POLICY IF EXISTS "civitas_audit_logs_select" ON public.civitas_audit_logs;
CREATE POLICY "civitas_audit_logs_select" ON public.civitas_audit_logs FOR SELECT TO authenticated
  USING (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "civitas_audit_logs_insert" ON public.civitas_audit_logs;
CREATE POLICY "civitas_audit_logs_insert" ON public.civitas_audit_logs FOR INSERT TO authenticated
  WITH CHECK (auth.role() = 'authenticated');

-- Lock Storage Bucket to PRIVATE (accessible only via authenticated signed URLs)
UPDATE storage.buckets SET public = false WHERE id = 'civitas-documents';

DROP POLICY IF EXISTS "civitas_docs_storage_select" ON storage.objects;
CREATE POLICY "civitas_docs_storage_select" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'civitas-documents' AND auth.role() = 'authenticated');

DROP POLICY IF EXISTS "civitas_docs_storage_insert" ON storage.objects;
CREATE POLICY "civitas_docs_storage_insert" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'civitas-documents' AND auth.role() = 'authenticated');`;
