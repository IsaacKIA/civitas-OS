/**
 * Copy-paste-ready Supabase SQL initialization script exposed to the Founder's
 * Cloud Control modal inside the dashboard (mirrors docs/supabase_schema.sql).
 */

export const SUPABASE_SETUP_SQL = `-- CIVITAS OPERATIONS SYSTEM v2.1 — SUPABASE CLOUD & STORAGE SETUP
-- Run once in Supabase SQL Editor (safe & idempotent)

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS public.civitas_workspaces (
  workspace_id TEXT PRIMARY KEY,
  company_name TEXT NOT NULL DEFAULT 'Civitas Estate & Maintenance',
  reporting_year INT NOT NULL DEFAULT 2026,
  state_json JSONB NOT NULL,
  version BIGINT NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL DEFAULT 'Founder / CEO',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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

ALTER TABLE public.civitas_workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.civitas_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.civitas_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "civitas_workspaces_select" ON public.civitas_workspaces;
CREATE POLICY "civitas_workspaces_select" ON public.civitas_workspaces FOR SELECT USING (workspace_id = 'civitas-prod');
DROP POLICY IF EXISTS "civitas_workspaces_insert" ON public.civitas_workspaces;
CREATE POLICY "civitas_workspaces_insert" ON public.civitas_workspaces FOR INSERT WITH CHECK (workspace_id = 'civitas-prod');
DROP POLICY IF EXISTS "civitas_workspaces_update" ON public.civitas_workspaces;
CREATE POLICY "civitas_workspaces_update" ON public.civitas_workspaces FOR UPDATE USING (workspace_id = 'civitas-prod') WITH CHECK (workspace_id = 'civitas-prod');

DROP POLICY IF EXISTS "civitas_documents_select" ON public.civitas_documents;
CREATE POLICY "civitas_documents_select" ON public.civitas_documents FOR SELECT USING (workspace_id = 'civitas-prod');
DROP POLICY IF EXISTS "civitas_documents_insert" ON public.civitas_documents;
CREATE POLICY "civitas_documents_insert" ON public.civitas_documents FOR INSERT WITH CHECK (workspace_id = 'civitas-prod');

DROP POLICY IF EXISTS "civitas_audit_logs_select" ON public.civitas_audit_logs;
CREATE POLICY "civitas_audit_logs_select" ON public.civitas_audit_logs FOR SELECT USING (true);
DROP POLICY IF EXISTS "civitas_audit_logs_insert" ON public.civitas_audit_logs;
CREATE POLICY "civitas_audit_logs_insert" ON public.civitas_audit_logs FOR INSERT WITH CHECK (true);

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'civitas-documents',
  'civitas-documents',
  true,
  15728640,
  ARRAY['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/csv', 'text/plain', 'application/json']
)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "civitas_docs_storage_select" ON storage.objects;
CREATE POLICY "civitas_docs_storage_select" ON storage.objects FOR SELECT USING (bucket_id = 'civitas-documents');
DROP POLICY IF EXISTS "civitas_docs_storage_insert" ON storage.objects;
CREATE POLICY "civitas_docs_storage_insert" ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'civitas-documents');

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'civitas_workspaces'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.civitas_workspaces;
  END IF;
END $$;`;
