/**
 * CIVITAS ESTATE & MAINTENANCE — MANAGEMENT OPERATING SYSTEM (MOS)
 * Enterprise Supabase Auth, Private Cloud Persistence, Realtime Sync & Signed Document Storage
 */

import { createClient, type SupabaseClient, type RealtimeChannel } from '@supabase/supabase-js';
import type { OpsDatabaseState, AuditLogEntry } from './store.ts';
import type { SystemUser } from './types.ts';

// Public client-side Supabase configuration (publishable key strictly protected by zero-anon RLS)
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
  authUsersUrl: string;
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
  signed_url?: string;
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
    sqlEditorUrl: `https://supabase.com/dashboard/project/${projectRef}/sql/new`,
    authUsersUrl: `https://supabase.com/dashboard/project/${projectRef}/auth/users`
  };
}

let cachedClient: SupabaseClient | null = null;

/**
 * Returns a browser-only Supabase client with persistent JWT session management.
 * Returns null in headless Node.js test environments so unit tests remain isolated & deterministic.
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
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: 'civitas_mos_supabase_auth_v2'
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
    msg.includes('does not exist')
  );
}

export function isPermissionDeniedError(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || '');
  const status = Number(error.status || 0);
  const msg = String(error.message || '').toLowerCase();
  return (
    code === '42501' ||
    status === 401 ||
    status === 403 ||
    msg.includes('permission denied') ||
    msg.includes('row-level security') ||
    msg.includes('jwt')
  );
}

// ============================================================================
// SUPABASE ENTERPRISE AUTHENTICATION
// ============================================================================

export async function getCloudAuthSession(): Promise<{
  authenticated: boolean;
  email?: string;
  authUserId?: string;
}> {
  const client = getSupabaseClient();
  if (!client) return { authenticated: false };
  try {
    const { data, error } = await client.auth.getSession();
    if (error || !data?.session?.user) {
      return { authenticated: false };
    }
    return {
      authenticated: true,
      email: data.session.user.email || undefined,
      authUserId: data.session.user.id
    };
  } catch {
    return { authenticated: false };
  }
}

export async function signInWithCloudAuth(
  email: string,
  password: string
): Promise<{
  ok: boolean;
  email?: string;
  authUserId?: string;
  error?: string;
}> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, error: 'Cloud authentication is only available in browser sessions.' };
  }
  try {
    const { data, error } = await client.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password
    });
    if (error || !data?.user) {
      return {
        ok: false,
        error: error?.message || 'Invalid email or password.'
      };
    }
    return {
      ok: true,
      email: data.user.email || email.trim().toLowerCase(),
      authUserId: data.user.id
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Unable to reach Supabase authentication server.' };
  }
}

export async function signOutCloudAuth(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  try {
    await client.auth.signOut();
  } catch {
    // ignore network errors during sign-out
  }
}

export async function sendCloudPasswordReset(email: string): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: 'Unavailable offline' };
  try {
    const redirectTo = typeof window !== 'undefined' ? window.location.origin : 'https://mos.civitasestate.com';
    const { error } = await client.auth.resetPasswordForEmail(email.trim().toLowerCase(), { redirectTo });
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Could not send password reset email.' };
  }
}

// ============================================================================
// AUTHENTICATED CLOUD WORKSPACE PERSISTENCE & REALTIME
// ============================================================================

export async function fetchCloudWorkspaceState(): Promise<{
  ok: boolean;
  snapshot?: CloudWorkspaceSnapshot | null;
  needsAuth?: boolean;
  needsSchema?: boolean;
  error?: string;
}> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, error: 'Browser Supabase client unavailable' };
  }

  const session = await getCloudAuthSession();
  if (!session.authenticated) {
    return {
      ok: false,
      needsAuth: true,
      error: 'Authentication required: sign in with your authorized Civitas Supabase account to sync.'
    };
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
      if (isPermissionDeniedError(error)) {
        return {
          ok: false,
          needsSchema: true,
          error: 'Database permissions need the Enterprise Lockdown SQL (GRANT TO authenticated) run in Supabase SQL Editor.'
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

export async function pushCloudWorkspaceState(
  state: OpsDatabaseState,
  updatedBy: string,
  nextVersion: number,
  expectedCurrentVersion?: number
): Promise<{
  ok: boolean;
  updatedAt?: string;
  version?: number;
  conflict?: boolean;
  needsAuth?: boolean;
  needsSchema?: boolean;
  error?: string;
}> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, error: 'Browser Supabase client unavailable' };
  }

  const session = await getCloudAuthSession();
  if (!session.authenticated) {
    return {
      ok: false,
      needsAuth: true,
      error: 'Sign in with your Supabase Auth account to sync changes to the cloud.'
    };
  }

  const { workspaceId } = getSupabaseConfigInfo();
  const nowIso = new Date().toISOString();

  try {
    let data: any = null;
    let error: any = null;

    // Optimistic Concurrency Lock: when updating an existing cloud version, ensure nobody else incremented it first
    if (expectedCurrentVersion && expectedCurrentVersion > 0) {
      const res = await client
        .from('civitas_workspaces')
        .update({
          company_name: state.settings.companyName || 'Civitas Estate & Maintenance',
          reporting_year: state.settings.reportingYear || 2026,
          state_json: state,
          version: nextVersion,
          updated_by: updatedBy,
          updated_at: nowIso
        })
        .eq('workspace_id', workspaceId)
        .eq('version', expectedCurrentVersion)
        .select('version, updated_at')
        .maybeSingle();

      data = res.data;
      error = res.error;

      if (!error && !data) {
        return {
          ok: false,
          conflict: true,
          error: 'Another staff member saved newer changes to the cloud. Refreshing latest state to prevent overwrite.'
        };
      }
    } else {
      const res = await client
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

      data = res.data;
      error = res.error;
    }

    if (error) {
      if (isMissingTableError(error) || isPermissionDeniedError(error)) {
        return {
          ok: false,
          needsSchema: true,
          error: 'Run the Enterprise Lockdown SQL in Supabase SQL Editor to grant authenticated sync privileges.'
        };
      }
      return { ok: false, error: error.message || 'Cloud sync write failed' };
    }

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
 * Synchronizes the Founder's Team Governance staff list into `public.civitas_authorized_staff`
 * so PostgreSQL Row-Level Security enforces exact email + role + active status at the DB kernel.
 * Only succeeds when signed in as Founder / CEO (`is_civitas_founder()` RLS policy).
 */
export async function syncAuthorizedStaffWhitelist(users: SystemUser[]): Promise<void> {
  const client = getSupabaseClient();
  if (!client || !Array.isArray(users) || users.length === 0) return;

  try {
    const nowIso = new Date().toISOString();
    const rows = users.map(u => ({
      email: u.email.trim().toLowerCase(),
      user_id: u.userId,
      full_name: u.fullName,
      role: u.role,
      status: u.status,
      updated_at: nowIso
    }));

    await client
      .from('civitas_authorized_staff')
      .upsert(rows, { onConflict: 'email' });

    // Remove deleted staff emails from Postgres whitelist (never deletes primary Founder)
    const activeEmails = new Set(rows.map(r => r.email));
    const { data: existingRows } = await client
      .from('civitas_authorized_staff')
      .select('email');

    if (Array.isArray(existingRows)) {
      const toDelete = existingRows
        .map((r: any) => String(r.email || '').toLowerCase())
        .filter(em => em && em !== 'admin@civitasestate.com' && !activeEmails.has(em));
      if (toDelete.length > 0) {
        await client
          .from('civitas_authorized_staff')
          .delete()
          .in('email', toDelete);
      }
    }
  } catch {
    // Non-blocking: only Founder/CEO has write permission on civitas_authorized_staff
  }
}

// ============================================================================
// PRIVATE DOCUMENT STORAGE (AUTHENTICATED SIGNED URLS ONLY)
// ============================================================================

export async function getSignedDocumentUrl(
  storagePath: string,
  expiresInSeconds = 3600
): Promise<string | null> {
  const client = getSupabaseClient();
  if (!client || !storagePath) return null;
  try {
    const { data, error } = await client.storage
      .from(SUPABASE_STORAGE_BUCKET)
      .createSignedUrl(storagePath, expiresInSeconds);
    if (error || !data?.signedUrl) return null;
    return data.signedUrl;
  } catch {
    return null;
  }
}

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
  signedUrl?: string;
  storagePath?: string;
  error?: string;
}> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, error: 'Cloud storage unavailable in offline mode' };
  }

  const session = await getCloudAuthSession();
  if (!session.authenticated) {
    return { ok: false, error: 'Sign in with Supabase Auth to archive confidential documents.' };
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

    // Generate a 1-hour private signed URL (never expose public unauthenticated links)
    const signedUrl = (await getSignedDocumentUrl(storagePath, 3600)) || undefined;

    await client.from('civitas_documents').insert({
      workspace_id: workspaceId,
      doc_type: meta.docType,
      entity_id: meta.entityId || null,
      party_name: meta.partyName || null,
      file_name: file.name,
      storage_path: storagePath,
      public_url: null, // Strictly private storage — accessed via signed URLs
      mime_type: file.type || 'application/octet-stream',
      size_bytes: file.size,
      uploaded_by: meta.uploadedBy
    });

    return {
      ok: true,
      signedUrl,
      publicUrl: signedUrl,
      storagePath
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Document upload error' };
  }
}

export async function listCloudDocuments(limit = 30): Promise<CloudDocumentRecord[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  const session = await getCloudAuthSession();
  if (!session.authenticated) return [];

  const { workspaceId } = getSupabaseConfigInfo();
  try {
    const { data, error } = await client
      .from('civitas_documents')
      .select('*')
      .eq('workspace_id', workspaceId)
      .order('uploaded_at', { ascending: false })
      .limit(limit);
    if (error || !Array.isArray(data)) return [];

    // Attach fresh 1-hour private signed URLs for each archived file
    const records = await Promise.all(
      (data as CloudDocumentRecord[]).map(async row => {
        const signed = row.storage_path ? await getSignedDocumentUrl(row.storage_path, 3600) : null;
        return { ...row, signed_url: signed || undefined };
      })
    );
    return records;
  } catch {
    return [];
  }
}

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
