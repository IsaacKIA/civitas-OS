/**
 * CIVITAS ESTATE & MAINTENANCE
 * Supabase Cloud Persistence, Realtime Sync & Document Storage Client
 */

import { createClient, type SupabaseClient, type RealtimeChannel } from '@supabase/supabase-js';
import type { OpsDatabaseState, AuditLogEntry } from './store.ts';

// Public client-side Supabase configuration (publishable key is designed for browser usage with RLS)
const FALLBACK_SUPABASE_URL = 'https://bkjhlivrqwluvkcgdmsx.supabase.co';
const FALLBACK_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_9s3W5jjKf6zx1aa6I6WG6A_ymeNLM0U';
const FALLBACK_WORKSPACE_ID = 'civitas-prod';
export const SUPABASE_STORAGE_BUCKET = 'civitas-documents';

function getEnvVar(key: string): string | undefined {
  try {
    const metaEnv = (import.meta as any)?.env;
    if (metaEnv && typeof metaEnv[key] === 'string' && metaEnv[key].trim() !== '') {
      return metaEnv[key].trim();
    }
  } catch {
    // ignore in non-Vite Node test runtime
  }
  if (typeof process !== 'undefined' && process.env && typeof process.env[key] === 'string') {
    return process.env[key]!.trim();
  }
  return undefined;
}

export interface SupabaseConfigInfo {
  url: string;
  projectRef: string;
  workspaceId: string;
  configured: boolean;
  sqlEditorUrl: string;
}

export interface CloudWorkspaceSnapshot {
  workspaceId: string;
  state: OpsDatabaseState;
  version: number;
  updatedAt: string;
  updatedBy: string;
}

export interface CloudDocumentRecord {
  id: string;
  workspace_id: string;
  doc_type: string;
  entity_id?: string;
  party_name?: string;
  file_name: string;
  storage_path: string;
  public_url?: string;
  mime_type?: string;
  size_bytes?: number;
  uploaded_by: string;
  uploaded_at: string;
}

export function getSupabaseConfigInfo(): SupabaseConfigInfo {
  const url = getEnvVar('VITE_SUPABASE_URL') || FALLBACK_SUPABASE_URL;
  const key = getEnvVar('VITE_SUPABASE_PUBLISHABLE_KEY') || FALLBACK_SUPABASE_PUBLISHABLE_KEY;
  const workspaceId = getEnvVar('VITE_SUPABASE_WORKSPACE_ID') || FALLBACK_WORKSPACE_ID;

  let projectRef = 'bkjhlivrqwluvkcgdmsx';
  try {
    const host = new URL(url).hostname;
    projectRef = host.split('.')[0] || projectRef;
  } catch {
    // keep default
  }

  return {
    url,
    projectRef,
    workspaceId,
    configured: Boolean(url && key),
    sqlEditorUrl: `https://supabase.com/dashboard/project/${projectRef}/sql/new`
  };
}

let cachedClient: SupabaseClient | null = null;

/**
 * Returns a browser-only Supabase client. Returns null in headless Node.js test environments
 * unless explicitly enabled so automated unit tests stay 100% isolated and offline-safe.
 */
export function getSupabaseClient(): SupabaseClient | null {
  if (typeof window === 'undefined') {
    return null;
  }
  if (cachedClient) {
    return cachedClient;
  }
  const url = getEnvVar('VITE_SUPABASE_URL') || FALLBACK_SUPABASE_URL;
  const key = getEnvVar('VITE_SUPABASE_PUBLISHABLE_KEY') || FALLBACK_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;

  cachedClient = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    },
    realtime: {
      params: {
        eventsPerSecond: 4
      }
    }
  });
  return cachedClient;
}

export function isMissingTableError(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    code === '404' ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist') ||
    msg.includes('relation')
  );
}

/**
 * Fetches the latest workspace state snapshot from Supabase `civitas_workspaces`.
 */
export async function fetchCloudWorkspaceState(): Promise<{
  ok: boolean;
  snapshot?: CloudWorkspaceSnapshot | null;
  needsSchema?: boolean;
  error?: string;
}> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, error: 'Browser Supabase client unavailable' };
  }
  const { workspaceId } = getSupabaseConfigInfo();

  try {
    const { data, error } = await client
      .from('civitas_workspaces')
      .select('workspace_id, state_json, version, updated_at, updated_by')
      .eq('workspace_id', workspaceId)
      .maybeSingle();

    if (error) {
      if (isMissingTableError(error)) {
        return {
          ok: false,
          needsSchema: true,
          error: 'Supabase tables not initialized yet. Run docs/supabase_schema.sql in Supabase SQL Editor.'
        };
      }
      return { ok: false, error: error.message || 'Failed to read cloud state' };
    }

    if (!data || !data.state_json) {
      return { ok: true, snapshot: null };
    }

    return {
      ok: true,
      snapshot: {
        workspaceId: data.workspace_id,
        state: data.state_json as OpsDatabaseState,
        version: Number(data.version) || 1,
        updatedAt: data.updated_at,
        updatedBy: data.updated_by || 'System'
      }
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error contacting Supabase' };
  }
}

/**
 * Persists the full transactional state snapshot to Supabase `civitas_workspaces`
 * and mirrors recent immutable audit logs into `civitas_audit_logs`.
 */
export async function pushCloudWorkspaceState(
  state: OpsDatabaseState,
  updatedBy: string,
  nextVersion: number
): Promise<{
  ok: boolean;
  updatedAt?: string;
  version?: number;
  needsSchema?: boolean;
  error?: string;
}> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, error: 'Browser Supabase client unavailable' };
  }
  const { workspaceId } = getSupabaseConfigInfo();
  const nowIso = new Date().toISOString();

  try {
    const { data, error } = await client
      .from('civitas_workspaces')
      .upsert(
        {
          workspace_id: workspaceId,
          company_name: state.settings.companyName || 'Civitas Estate & Maintenance',
          reporting_year: state.settings.reportingYear || 2026,
          state_json: state,
          version: nextVersion,
          updated_by: updatedBy,
          updated_at: nowIso
        },
        { onConflict: 'workspace_id' }
      )
      .select('version, updated_at')
      .single();

    if (error) {
      if (isMissingTableError(error)) {
        return {
          ok: false,
          needsSchema: true,
          error: 'Supabase tables not initialized yet. Run docs/supabase_schema.sql in Supabase SQL Editor.'
        };
      }
      return { ok: false, error: error.message || 'Cloud sync write failed' };
    }

    // Best-effort append of latest immutable audit logs (ignore duplicates via ignoreDuplicates)
    if (Array.isArray(state.auditLogs) && state.auditLogs.length > 0) {
      await syncCloudAuditLogs(state.auditLogs.slice(0, 25));
    }

    return {
      ok: true,
      version: Number(data?.version) || nextVersion,
      updatedAt: data?.updated_at || nowIso
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error writing to Supabase' };
  }
}

/**
 * Appends new immutable audit log entries to `civitas_audit_logs`.
 * Because `civitas_audit_logs` has an immutability trigger preventing UPDATE/DELETE,
 * we strictly insert with `ignoreDuplicates: true`.
 */
export async function syncCloudAuditLogs(logs: AuditLogEntry[]): Promise<void> {
  const client = getSupabaseClient();
  if (!client || logs.length === 0) return;

  try {
    const rows = logs.map(l => ({
      id: l.id,
      timestamp: l.timestamp,
      user_id: l.userId || 'SYSTEM',
      action: l.action,
      entity: l.entity,
      entity_id: l.entityId,
      actor: l.actor,
      details: l.details || null,
      previous_value: l.previousValue || null,
      new_value: l.newValue || null,
      reason: l.reason || null,
      auth_reference: l.authReference || null,
      entry_hash: l.entryHash || 'LEGACY'
    }));

    await client
      .from('civitas_audit_logs')
      .upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
  } catch {
    // Non-blocking audit mirror
  }
}

/**
 * Uploads an attached receipt, invoice, or quotation file to Supabase Storage
 * (`civitas-documents` bucket) and records metadata in `civitas_documents`.
 */
export async function uploadDocumentToCloud(
  file: File,
  meta: {
    docType: string;
    entityId?: string;
    partyName?: string;
    uploadedBy: string;
  }
): Promise<{
  ok: boolean;
  publicUrl?: string;
  storagePath?: string;
  error?: string;
}> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, error: 'Cloud storage unavailable in offline mode' };
  }
  const { workspaceId } = getSupabaseConfigInfo();

  try {
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const datePrefix = new Date().toISOString().slice(0, 10);
    const uniqueSuffix = Math.random().toString(36).slice(2, 8);
    const storagePath = `${workspaceId}/${meta.docType}/${datePrefix}_${uniqueSuffix}_${safeName}`;

    const { error: uploadErr } = await client.storage
      .from(SUPABASE_STORAGE_BUCKET)
      .upload(storagePath, file, {
        cacheControl: '3600',
        upsert: false,
        contentType: file.type || 'application/octet-stream'
      });

    if (uploadErr) {
      return { ok: false, error: uploadErr.message || 'Storage upload failed' };
    }

    const { data: urlData } = client.storage
      .from(SUPABASE_STORAGE_BUCKET)
      .getPublicUrl(storagePath);

    const publicUrl = urlData?.publicUrl;

    // Record attachment index in civitas_documents (best effort)
    await client.from('civitas_documents').insert({
      workspace_id: workspaceId,
      doc_type: meta.docType,
      entity_id: meta.entityId || null,
      party_name: meta.partyName || null,
      file_name: file.name,
      storage_path: storagePath,
      public_url: publicUrl || null,
      mime_type: file.type || 'application/octet-stream',
      size_bytes: file.size,
      uploaded_by: meta.uploadedBy
    });

    return { ok: true, publicUrl, storagePath };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Document upload error' };
  }
}

/**
 * Lists recently uploaded cloud document attachments from `civitas_documents`.
 */
export async function listCloudDocuments(limit = 30): Promise<CloudDocumentRecord[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  const { workspaceId } = getSupabaseConfigInfo();
  try {
    const { data, error } = await client
      .from('civitas_documents')
      .select('*')
      .eq('workspace_id', workspaceId)
      .order('uploaded_at', { ascending: false })
      .limit(limit);
    if (error || !Array.isArray(data)) return [];
    return data as CloudDocumentRecord[];
  } catch {
    return [];
  }
}

/**
 * Subscribes to Supabase Realtime updates on `civitas_workspaces` so edits
 * made on another device propagate live to all active sessions.
 */
export function subscribeToCloudWorkspace(
  onRemoteUpdate: (snapshot: CloudWorkspaceSnapshot) => void,
  onStatusChange?: (connected: boolean) => void
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => {};
  const { workspaceId } = getSupabaseConfigInfo();

  const channel: RealtimeChannel = client
    .channel(`civitas-workspace-${workspaceId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'civitas_workspaces',
        filter: `workspace_id=eq.${workspaceId}`
      },
      (payload: any) => {
        const row = payload?.new;
        if (row && row.state_json) {
          onRemoteUpdate({
            workspaceId: row.workspace_id,
            state: row.state_json as OpsDatabaseState,
            version: Number(row.version) || 1,
            updatedAt: row.updated_at || new Date().toISOString(),
            updatedBy: row.updated_by || 'Remote User'
          });
        }
      }
    )
    .subscribe(status => {
      if (onStatusChange) {
        onStatusChange(status === 'SUBSCRIBED');
      }
    });

  return () => {
    client.removeChannel(channel);
  };
}
