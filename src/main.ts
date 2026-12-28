/**
 * CIVITAS ESTATE & MAINTENANCE
 * Executive Operations & Financial Control System Application UI
 * Modern, responsive, zero-external-dependency TypeScript interface.
 */

import { opsStore, type OpsDatabaseState, type UploadedDocumentPayload } from './store.ts';
import { icon } from './icons.ts';
import { roundMoney, formatYMD } from './calculations.ts';
import type { Customer, Property, Enquiry, Quote, Job, Assignment, Contractor, Invoice, Payment, Expense, PropertyInspection, SystemUser, UserRole, UserDepartment, FundingLine, FundSourceType, Asset, MaintenanceLog, RiskItem, ComplianceItem, Incident } from './types.ts';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

type ScreenMode = 'landing' | 'login' | 'dashboard';

type ActiveTab = 
  | 'dashboard'
  | 'users'
  | 'financial'
  | 'receivables'
  | 'sales'
  | 'operations'
  | 'contractors'
  | 'expenses'
  | 'grant'
  | 'assets'
  | 'governance'
  | 'checks'
  | 'print';

function formatGhanaWhatsAppLink(phone: string, text: string): string {
  let clean = phone.replace(/[^\d+]/g, '');
  if (clean.startsWith('+')) {
    clean = clean.substring(1);
  }
  if (clean.startsWith('0')) {
    clean = '233' + clean.substring(1);
  } else if (!clean.startsWith('233') && clean.length === 9) {
    clean = '233' + clean;
  }
  return `https://wa.me/${clean}?text=${encodeURIComponent(text)}`;
}

class OpsApp {
  private mountEl: HTMLElement;
  private screenMode: ScreenMode = 'landing';
  private currentTab: ActiveTab = 'dashboard';
  private loginError: string = '';
  private selectedCustomerForQuote?: string;
  private selectedPrintDocKeys: Set<string> = new Set();
  private printDocFilter: 'all' | 'quote' | 'invoice' | 'receipt' | 'inspection' = 'all';
  private tableSearchQuery: string = '';
  private mobileMenuOpen: boolean = false;
  private dashboardTimeframe: '30d' | 'quarter' | 'ytd' = 'ytd';
  private jobsViewMode: 'table' | 'board' = 'table';
  private darkMode: boolean = false;
  private deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
  private isStandalonePwa: boolean = false;
  private isIosSafari: boolean = false;
  private isOffline: boolean = false;
  private pendingShortcut: string | null = null;

  private isLocalDevHost(): boolean {
    if (typeof window === 'undefined') return false;
    const h = window.location.hostname;
    return h === 'localhost' || h === '127.0.0.1';
  }

  private initPwaAndConnectivity(): void {
    if (typeof window === 'undefined') return;

    this.isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    this.isStandalonePwa =
      window.matchMedia?.('(display-mode: standalone)')?.matches === true ||
      (window.navigator as any)?.standalone === true;
    const ua = window.navigator.userAgent || '';
    this.isIosSafari =
      /iPad|iPhone|iPod/.test(ua) &&
      !(window as any).MSStream &&
      !this.isStandalonePwa;

    // Parse PWA Home Screen shortcut deep-link (/?shortcut=inspection | invoices)
    const params = new URLSearchParams(window.location.search);
    const sc = params.get('shortcut');
    if (sc === 'inspection' || sc === 'invoices') {
      this.pendingShortcut = sc;
      window.history.replaceState({}, '', window.location.pathname);
    }

    // Register security-first Service Worker (static shell & hashed chunks only)
    if ('serviceWorker' in navigator && !this.isLocalDevHost()) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
          // Graceful no-op in restricted webviews
        });
      });
    }

    // Capture Android / Chrome / Edge PWA install prompt
    window.addEventListener('beforeinstallprompt', (ev) => {
      ev.preventDefault();
      this.deferredInstallPrompt = ev as BeforeInstallPromptEvent;
      this.render();
    });

    window.addEventListener('appinstalled', () => {
      this.deferredInstallPrompt = null;
      this.isStandalonePwa = true;
      this.showToast('Civitas MOS Installed', 'You can now launch Civitas directly from your Home Screen.', 'success');
      this.render();
    });

    // Live offline / reconnect resilience for Ghana field sites
    window.addEventListener('offline', () => {
      this.isOffline = true;
      this.showToast('Working Offline', 'Entries are saved safely on this device and will sync to Supabase once signal returns.', 'warning');
      this.render();
    });

    window.addEventListener('online', () => {
      const wasOffline = this.isOffline;
      this.isOffline = false;
      if (wasOffline) {
        this.showToast('Back Online', 'Connection restored — syncing latest field records with Supabase Cloud.', 'success');
        if (!opsStore.isDemoMode()) {
          opsStore.handleForegroundResume();
        }
      }
      this.render();
    });

    // Mobile PWA background-to-foreground resume: immediately re-sync & restore Realtime socket
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && !opsStore.isDemoMode()) {
        opsStore.handleForegroundResume();
      }
    });

    window.addEventListener('pageshow', (ev) => {
      if ((ev as PageTransitionEvent).persisted && !opsStore.isDemoMode()) {
        opsStore.handleForegroundResume();
      }
    });
  }

  private applyPendingShortcutIfReady(): void {
    if (!this.pendingShortcut || this.screenMode !== 'dashboard' || !opsStore.getCurrentUser()) return;
    const sc = this.pendingShortcut;
    this.pendingShortcut = null;
    if (sc === 'inspection') {
      this.currentTab = 'operations';
      this.render();
      setTimeout(() => this.showNewInspectionModal(), 80);
    } else if (sc === 'invoices') {
      this.currentTab = 'receivables';
      this.render();
    }
  }

  constructor(mountId: string) {
    const el = document.getElementById(mountId);
    if (!el) throw new Error(`Mount element #${mountId} not found`);
    this.mountEl = el;

    // Restore persisted Civitas theme preference (Light Ivory default / Heritage Forest Dark)
    if (typeof window !== 'undefined' && window.localStorage) {
      this.darkMode = window.localStorage.getItem('civitas_mos_theme') === 'dark';
      document.documentElement.dataset.theme = this.darkMode ? 'dark' : 'light';
    }

    this.initPwaAndConnectivity();

    // Listen to changes in the store
    opsStore.subscribe(() => {
      this.render();
    });

    // Restore authenticated Supabase Management session if already signed in
    if (typeof window !== 'undefined') {
      void opsStore.restoreCloudAuthSession().then(restored => {
        if (restored && (this.screenMode === 'login' || (this.screenMode === 'landing' && (this.isStandalonePwa || this.pendingShortcut)))) {
          this.setScreen('dashboard');
          this.applyPendingShortcutIfReady();
        }
      });
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', (ev) => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
          if (this.screenMode === 'dashboard' && opsStore.getCurrentUser()) {
            ev.preventDefault();
            this.openCommandPalette();
          }
        } else if (ev.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA' && document.activeElement?.tagName !== 'SELECT') {
          const searchEl = document.getElementById('inputGlobalTableSearch') as HTMLInputElement | null;
          if (searchEl) {
            ev.preventDefault();
            searchEl.focus();
          }
        } else if (ev.key === 'Escape') {
          const dialogCancel = document.getElementById('btnCivDialogCancel') as HTMLButtonElement | null;
          const cmdk = document.getElementById('civCommandPalette');
          const drawer = document.getElementById('civCustomerDrawer');
          const modal = document.getElementById('opsModal');
          if (dialogCancel) {
            dialogCancel.click();
          } else if (cmdk) {
            cmdk.remove();
          } else if (drawer) {
            drawer.remove();
          } else if (modal) {
            this.closeModal();
          } else if (this.tableSearchQuery) {
            this.tableSearchQuery = '';
            const searchEl = document.getElementById('inputGlobalTableSearch') as HTMLInputElement | null;
            if (searchEl) searchEl.value = '';
            this.applyLiveTableFilter('');
          }
        }
      });
    }

    this.render();
  }

  public setTab(tab: ActiveTab): void {
    this.currentTab = tab;
    this.mobileMenuOpen = false;
    this.render();
  }

  public setScreen(mode: ScreenMode): void {
    this.loginError = '';
    this.screenMode = mode;
    this.render();
    if (mode === 'dashboard') {
      this.applyPendingShortcutIfReady();
    }
  }

  public render(): void {
    const state = opsStore.getState();
    const settings = state.settings;
    const mgmt = opsStore.getManagementAccounts();
    const evaluation = opsStore.getChecksEvaluation();
    const currency = settings.currencySymbol;

    if (this.screenMode === 'landing') {
      this.mountEl.innerHTML = this.renderLandingScreen(state, mgmt, evaluation, currency);
      this.bindLandingEvents();
      return;
    }

    if (this.screenMode === 'login' || !opsStore.getCurrentUser()) {
      this.screenMode = 'login';
      this.mountEl.innerHTML = this.renderLoginScreen(state);
      this.bindLoginEvents();
      return;
    }

    const currentUser = opsStore.getCurrentUser()!;
    const users = opsStore.getUsers();
    const pendingExpenses = state.expenses.filter(e => e.approvalStatus === 'Pending').length;
    const pendingQuotes = state.quotes.filter(q => q.discountApproval === 'Pending').length;
    const totalPendingApprovals = pendingExpenses + pendingQuotes;
    const isReadOnlyAuditor = currentUser.role === 'Board / Internal Auditor';

    const allowedTabs = this.getAllowedTabsForRole(currentUser.role);
    if (!allowedTabs.includes(this.currentTab)) {
      this.currentTab = allowedTabs[0] || 'operations';
    }
    const canSeeTab = (tab: ActiveTab) => allowedTabs.includes(tab);

    this.mountEl.innerHTML = `
      <div class="dashboard-shell">
        <div id="sidebarMobileBackdrop" class="sidebar-mobile-backdrop ${this.mobileMenuOpen ? 'mobile-open' : ''}"></div>
        <!-- Left Sidebar Navigation (Role-Filtered & Mobile Slide-Over Drawer) -->
        <aside id="dashboardSidebar" class="dashboard-sidebar ${this.mobileMenuOpen ? 'mobile-open' : ''}">
          <div class="sidebar-brand" style="display: flex; align-items: center; justify-content: space-between; gap: 10px;">
            <div style="display: flex; align-items: center; gap: 10px;">
              <div style="width: 34px; height: 34px; border-radius: 8px; background: #ffffff; padding: 3px; display: flex; align-items: center; justify-content: center;">
                <img src="/assets/logos/Civitas_Symbol_256.png" alt="Civitas" style="width: 100%; height: 100%; object-fit: contain;" />
              </div>
              <div>
                <h1 style="font-size: 15px; font-weight: 800; margin: 0; color: #ffffff; letter-spacing: -0.2px; line-height: 1.2;">
                  Civitas Estate
                </h1>
                <p style="font-size: 10px; color: #fed7aa; font-weight: 700; margin: 0; text-transform: uppercase; letter-spacing: 0.5px;">
                  Accra &amp; Tema
                </p>
              </div>
            </div>
            <button type="button" id="btnMobileMenuClose" class="sidebar-mobile-close" aria-label="Close navigation">&times;</button>
          </div>

          <div style="flex: 1; overflow-y: auto; padding-bottom: 16px;">
            ${(canSeeTab('dashboard') || canSeeTab('users') || canSeeTab('governance')) ? `
              <div class="sidebar-group-label">Overview &amp; Governance</div>
            ` : ''}
            ${canSeeTab('dashboard') ? `
              <button class="sidebar-nav-item ops-nav-btn ${this.currentTab === 'dashboard' ? 'active' : ''}" data-tab="dashboard">
                <span class="sidebar-nav-left">${icon('overview', 15)}<span>Executive Overview</span></span>
              </button>
            ` : ''}
            ${canSeeTab('users') ? `
              <button class="sidebar-nav-item ops-nav-btn ${this.currentTab === 'users' ? 'active' : ''}" data-tab="users">
                <span class="sidebar-nav-left">${icon('team', 15)}<span>Team &amp; Approvals</span></span>
                ${totalPendingApprovals > 0 ? `<span class="ops-badge badge-attention" style="font-size: 10px; padding: 2px 6px;">${totalPendingApprovals}</span>` : ''}
              </button>
            ` : ''}
            ${canSeeTab('governance') ? `
              <button class="sidebar-nav-item ops-nav-btn ${this.currentTab === 'governance' ? 'active' : ''}" data-tab="governance">
                <span class="sidebar-nav-left">${icon('shield', 15)}<span>Risk &amp; Compliance</span></span>
              </button>
            ` : ''}

            ${(canSeeTab('sales') || canSeeTab('operations') || canSeeTab('contractors')) ? `
              <div class="sidebar-group-label">Operations</div>
            ` : ''}
            ${canSeeTab('sales') ? `
              <button class="sidebar-nav-item ops-nav-btn ${this.currentTab === 'sales' ? 'active' : ''}" data-tab="sales">
                <span class="sidebar-nav-left">${icon('clients', 15)}<span>Clients &amp; Quotes</span></span>
                <span style="font-size: 11px; opacity: 0.65;">${state.customers.length}</span>
              </button>
            ` : ''}
            ${canSeeTab('operations') ? `
              <button class="sidebar-nav-item ops-nav-btn ${this.currentTab === 'operations' ? 'active' : ''}" data-tab="operations">
                <span class="sidebar-nav-left">${icon('jobs', 15)}<span>Jobs &amp; Inspections</span></span>
                <span style="font-size: 11px; opacity: 0.65;">${state.jobs.length}</span>
              </button>
            ` : ''}
            ${canSeeTab('contractors') ? `
              <button class="sidebar-nav-item ops-nav-btn ${this.currentTab === 'contractors' ? 'active' : ''}" data-tab="contractors">
                <span class="sidebar-nav-left">${icon('workforce', 15)}<span>Field Workforce</span></span>
                <span style="font-size: 11px; opacity: 0.65;">${state.contractors.length}</span>
              </button>
            ` : ''}

            ${(canSeeTab('financial') || canSeeTab('receivables') || canSeeTab('expenses') || canSeeTab('grant') || canSeeTab('assets')) ? `
              <div class="sidebar-group-label">Finance</div>
            ` : ''}
            ${canSeeTab('financial') ? `
              <button class="sidebar-nav-item ops-nav-btn ${this.currentTab === 'financial' ? 'active' : ''}" data-tab="financial">
                <span class="sidebar-nav-left">${icon('finance', 15)}<span>Financial Reports</span></span>
              </button>
            ` : ''}
            ${canSeeTab('receivables') ? `
              <button class="sidebar-nav-item ops-nav-btn ${this.currentTab === 'receivables' ? 'active' : ''}" data-tab="receivables">
                <span class="sidebar-nav-left">${icon('invoices', 15)}<span>Invoices &amp; Receipts</span></span>
                <span style="font-size: 11px; opacity: 0.65;">${state.invoices.length}</span>
              </button>
            ` : ''}
            ${canSeeTab('expenses') ? `
              <button class="sidebar-nav-item ops-nav-btn ${this.currentTab === 'expenses' ? 'active' : ''}" data-tab="expenses">
                <span class="sidebar-nav-left">${icon('expenses', 15)}<span>Expenses</span></span>
                <span style="font-size: 11px; opacity: 0.65;">${state.expenses.length}</span>
              </button>
            ` : ''}
            ${canSeeTab('assets') ? `
              <button class="sidebar-nav-item ops-nav-btn ${this.currentTab === 'assets' ? 'active' : ''}" data-tab="assets">
                <span class="sidebar-nav-left">${icon('equipment', 15)}<span>Equipment &amp; Assets</span></span>
                <span style="font-size: 11px; opacity: 0.65;">${state.assets.length}</span>
              </button>
            ` : ''}
            ${canSeeTab('grant') ? `
              <button class="sidebar-nav-item ops-nav-btn ${this.currentTab === 'grant' ? 'active' : ''}" data-tab="grant">
                <span class="sidebar-nav-left">${icon('capital', 15)}<span>Capital, Grants &amp; Loans</span></span>
              </button>
            ` : ''}

            ${canSeeTab('print') ? `
              <div class="sidebar-group-label">Documents</div>
              <button class="sidebar-nav-item ops-nav-btn ${this.currentTab === 'print' ? 'active' : ''}" data-tab="print">
                <span class="sidebar-nav-left">${icon('documents', 15)}<span>Print &amp; PDF Suite</span></span>
              </button>
            ` : ''}
          </div>

          <!-- Sidebar Footer -->
          <div style="padding: 14px 16px; border-top: 1px solid rgba(255,255,255,0.12); background: rgba(0,0,0,0.22); font-size: 11px;">
            <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 12px;">
              <div style="width: 34px; height: 34px; border-radius: 10px; background: linear-gradient(135deg, #E4693F, #c85229); color: #ffffff; font-weight: 800; font-size: 12px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; box-shadow: 0 4px 10px rgba(0,0,0,0.25);">
                ${currentUser.fullName.split(' ').filter(Boolean).slice(0, 2).map(n => n[0]).join('').toUpperCase()}
              </div>
              <div style="min-width: 0; flex: 1;">
                <div style="font-weight: 700; color: #ffffff; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${currentUser.fullName}</div>
                <div style="color: #fed7aa; font-weight: 600; font-size: 10px; display: flex; align-items: center; gap: 5px;">
                  <span style="width: 6px; height: 6px; border-radius: 50%; background: #4ade80; display: inline-block;"></span>
                  ${currentUser.role}
                </div>
              </div>
            </div>
            <div style="display: flex; gap: 8px;">
              ${opsStore.canCurrentUser('UPDATE_SETTINGS') ? `
                <button id="btnOpenCompanySettings" class="sidebar-footer-btn" title="Company Profile, Bank Details, TIN &amp; Fiscal Controls">
                  ${icon('settings', 13)} Settings
                </button>
              ` : `
                <button id="btnGoLanding" class="sidebar-footer-btn">
                  ${icon('home', 13)} Home
                </button>
              `}
              <button id="btnLogout" class="sidebar-footer-btn-danger">
                ${icon('logout', 13)} Sign Out
              </button>
            </div>
          </div>
        </aside>

        <!-- Main Workspace -->
        <div class="dashboard-main">
          <!-- Clean Executive Topbar -->
          <header class="dashboard-topbar">
            <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
              <button type="button" id="btnMobileMenuToggle" class="mobile-menu-btn" aria-label="Open menu">${icon('menu', 18)}</button>
              <span style="font-size: 16px; font-weight: 800; color: ${this.darkMode ? '#f4f7f5' : '#043D33'};">
                ${this.getTabTitle(this.currentTab)}
              </span>
              <span class="ops-badge ${currentUser.role === 'Founder / CEO' ? 'badge-ok' : currentUser.role === 'Board / Internal Auditor' ? 'badge-reconciled' : 'badge-pending'}">
                ${currentUser.role}
              </span>
            </div>

            <div class="ops-search-shell">
              <span class="ops-search-icon" style="display: inline-flex; color: #64748b;">${icon('search', 14)}</span>
              <input
                type="search"
                id="inputGlobalTableSearch"
                class="ops-search-input"
                placeholder="Search clients, invoices, jobs..."
                value="${this.escapeHtml(this.tableSearchQuery)}"
              />
              <button type="button" id="badgeSearchMatchCount" class="ops-search-kbd" title="Open Command Palette (Ctrl+K)" style="border: none; cursor: pointer;">Ctrl+K</button>
            </div>

            <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
              ${opsStore.isDemoMode() ? `
                <div style="display: flex; align-items: center; gap: 6px; background: var(--civ-surface-amber); border: 1px solid var(--civ-border-amber); padding: 4px 10px; border-radius: 999px;">
                  <span style="font-size: 10px; font-weight: 700; color: #92400e;">Demo Mode</span>
                  ${users.filter(u => u.status === 'Active').length > 1 ? `
                    <select id="selectQuickSwitchUser" style="border: none; background: transparent; font-size: 11px; font-weight: 700; color: #075545; cursor: pointer; outline: none;">
                      ${users.filter(u => u.status === 'Active').map(u => `
                        <option value="${u.userId}" ${u.userId === currentUser.userId ? 'selected' : ''}>
                          ${u.fullName} (${u.role})
                        </option>
                      `).join('')}
                    </select>
                  ` : ''}
                  <button id="btnToggleSandboxMode" style="border: none; background: #fef3c7; color: #92400e; font-size: 10px; font-weight: 700; padding: 2px 8px; border-radius: 999px; cursor: pointer;">
                    Exit Demo
                  </button>
                </div>
              ` : ''}

              ${!opsStore.isDemoMode() ? (() => {
                const cs = opsStore.getCloudSyncState();
                const isFounderAdmin = opsStore.canCurrentUser('IMPORT_RESET_DATABASE');
                const dotColor =
                  cs.status === 'synced' ? '#16a34a' :
                  cs.status === 'syncing' ? '#2563eb' :
                  cs.status === 'setup_required' || cs.status === 'auth_required' ? '#d97706' :
                  cs.status === 'error' ? '#dc2626' : '#64748b';
                const bg =
                  cs.status === 'synced' ? '#f0fdf4' :
                  cs.status === 'syncing' ? '#eff6ff' :
                  cs.status === 'setup_required' || cs.status === 'auth_required' ? '#fffbeb' :
                  cs.status === 'error' ? '#fef2f2' : '#f8fafc';
                const border =
                  cs.status === 'synced' ? '#bbf7d0' :
                  cs.status === 'syncing' ? '#bfdbfe' :
                  cs.status === 'setup_required' || cs.status === 'auth_required' ? '#fde68a' :
                  cs.status === 'error' ? '#fecaca' : '#e2e8f0';
                const founderLabel =
                  cs.status === 'synced' ? (cs.realtimeConnected ? 'Supabase Live' : 'Supabase Synced') :
                  cs.status === 'syncing' ? 'Syncing Cloud...' :
                  cs.status === 'auth_required' ? 'Cloud Sign-In Needed' :
                  cs.status === 'setup_required' ? 'Lockdown SQL Needed' :
                  cs.status === 'error' ? 'Cloud Sync Retry' : 'Cloud Connecting';
                const staffLabel =
                  cs.status === 'synced' ? 'Cloud Synced' :
                  cs.status === 'syncing' ? 'Syncing...' : 'Sync Standby';

                if (!isFounderAdmin) {
                  // Non-Founder staff see a strictly read-only sync indicator (no backend vendor details or admin controls)
                  return `
                    <span title="Encrypted multi-device cloud persistence" style="display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 999px; border: 1px solid ${border}; background: ${bg}; color: #0f172a; font-size: 11px; font-weight: 700;">
                      <span style="width: 7px; height: 7px; border-radius: 50%; background: ${dotColor}; display: inline-block;"></span>
                      <span>${staffLabel}</span>
                    </span>
                  `;
                }

                return `
                  <button id="btnCloudSyncControl" type="button" title="${this.escapeHtml(cs.message || 'Founder Cloud Administration & Storage')}" style="display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 999px; border: 1px solid ${border}; background: ${bg}; color: #0f172a; font-size: 11px; font-weight: 700; cursor: pointer;">
                    <span style="width: 7px; height: 7px; border-radius: 50%; background: ${dotColor}; display: inline-block;"></span>
                    <span>${founderLabel}</span>
                  </button>
                `;
              })() : ''}

              ${this.isOffline ? `
                <span title="Device is offline — entries save locally and auto-sync once signal returns" style="display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 999px; border: 1px solid #fde68a; background: #fffbeb; color: #92400e; font-size: 11px; font-weight: 700;">
                  ${icon('wifiOff', 13)} Offline (Local Save)
                </span>
              ` : ''}

              ${(this.deferredInstallPrompt || this.isIosSafari) && !this.isStandalonePwa ? `
                <button type="button" id="btnInstallPwa" class="btn-brand-outline" title="Install Civitas MOS on your phone or desktop for instant field access" style="font-size: 11.5px; padding: 6px 12px; border-radius: 999px; font-weight: 700;">
                  ${icon('smartphone', 13)} Install App
                </button>
              ` : ''}

              <button type="button" id="btnToggleTheme" class="theme-icon-btn" title="${this.darkMode ? 'Switch to Light Ivory Theme' : 'Switch to Heritage Forest Dark Theme'}" aria-label="Toggle color theme">
                ${this.darkMode ? icon('sun', 15) : icon('moon', 15)}
              </button>

              ${opsStore.canCurrentUser('MANAGE_INVOICES_PAYMENTS') || opsStore.canCurrentUser('MANAGE_CUSTOMERS_QUOTES') || opsStore.canCurrentUser('RECORD_EXPENSE') ? `
                <button id="btnSmartUploadDoc" class="btn-brand-outline" style="font-size: 12px; padding: 7px 14px; border-radius: 999px; border-color: #075545; color: ${this.darkMode ? '#a7f3d0' : '#075545'}; font-weight: 700;">
                  ${icon('upload', 14)} Upload Document
                </button>
              ` : ''}

              ${opsStore.canCurrentUser('MANAGE_USERS') ? `
                <button id="btnTopbarAddUser" class="btn-brand-primary" style="font-size: 12px; padding: 7px 14px; border-radius: 999px;">
                  ${icon('plus', 14)} Add Staff
                </button>
              ` : ''}
            </div>
          </header>

          ${isReadOnlyAuditor ? `
            <div style="background: #eef2ff; border-bottom: 1px solid #c7d2fe; padding: 8px 24px; font-size: 12px; color: #3730a3; display: flex; justify-content: space-between; align-items: center;">
              <span><strong>Read-Only Audit View:</strong> Signed in as <strong>${currentUser.fullName}</strong>.</span>
              <span class="ops-badge badge-reconciled">Audit Oversight</span>
            </div>
          ` : ''}

          <!-- Main Tab Content Body -->
          <main class="dashboard-content">
            ${this.renderActiveTabContent(state, mgmt, evaluation, currency)}
          </main>
        </div>
      </div>
    `;

    this.bindEvents();
    if (this.tableSearchQuery) {
      this.applyLiveTableFilter(this.tableSearchQuery);
    }
  }

  private getAllowedTabsForRole(role: string): ActiveTab[] {
    switch (role) {
      case 'Founder / CEO':
        return ['dashboard', 'users', 'sales', 'operations', 'contractors', 'financial', 'receivables', 'expenses', 'assets', 'grant', 'governance', 'print'];
      case 'Operations Coordinator':
        return ['dashboard', 'sales', 'operations', 'contractors', 'print'];
      case 'Finance & Accounts Officer':
        return ['dashboard', 'financial', 'receivables', 'expenses', 'assets', 'grant', 'print'];
      case 'Field Supervisor':
        return ['operations', 'contractors', 'print'];
      case 'Board / Internal Auditor':
        return ['dashboard', 'financial', 'receivables', 'expenses', 'grant', 'governance', 'users', 'print'];
      default:
        return ['operations', 'print'];
    }
  }

  private getTabTitle(tab: ActiveTab): string {
    switch (tab) {
      case 'dashboard': return 'Executive Command Centre';
      case 'users': return 'Users, Roles & Governance Control';
      case 'financial': return '12-Month Financial Performance & Close';
      case 'receivables': return 'Tax Invoices, Cash Receipts & Ageing';
      case 'sales': return 'Customer Register, Enquiries & Quotations';
      case 'operations': return 'Service Operations & Property Watch';
      case 'contractors': return 'Vetted Field Workforce & Assignments';
      case 'expenses': return 'Operating & Direct Expenses Ledger';
      case 'grant': return 'Capital, Grants, Loans & Founder Drawings';
      case 'assets': return 'Equipment & Straight-Line Depreciation';
      case 'governance': return 'Risk Heat Map & Compliance Register';
      case 'checks': return '52 Automated Internal Control Checks';
      case 'print': return 'Official Printable Document Suite';
    }
  }

  private renderActiveTabContent(
    state: OpsDatabaseState,
    mgmt: ReturnType<typeof opsStore.getManagementAccounts>,
    evaluation: ReturnType<typeof opsStore.getChecksEvaluation>,
    currency: string
  ): string {
    switch (this.currentTab) {
      case 'dashboard':
        return this.renderDashboardTab(state, mgmt, evaluation, currency);
      case 'users':
        return this.renderUsersAndGovernanceTab(state, evaluation, currency);
      case 'financial':
        return this.renderFinancialTab(state, mgmt, currency);
      case 'receivables':
        return this.renderReceivablesTab(state, currency);
      case 'sales':
        return this.renderSalesTab(state, currency);
      case 'operations':
        return this.renderOperationsTab(state, currency);
      case 'contractors':
        return this.renderContractorsTab(state, currency);
      case 'expenses':
        return this.renderExpensesTab(state, currency);
      case 'grant':
        return this.renderGrantTab(state, currency);
      case 'assets':
        return this.renderAssetsTab(state, currency);
      case 'governance':
        return this.renderGovernanceTab(state);
      case 'checks':
        return this.renderChecksTab(evaluation);
      case 'print':
        return this.renderPrintSuiteTab(state);
      default:
        return `<p>Tab under construction</p>`;
    }
  }

  // ==========================================
  // STAGE 1: WORLD-CLASS ICONIC MINIMALIST LANDING PAGE
  // ==========================================
  private renderLandingScreen(
    state: OpsDatabaseState,
    _mgmt: ReturnType<typeof opsStore.getManagementAccounts>,
    _evaluation: ReturnType<typeof opsStore.getChecksEvaluation>,
    _currency: string
  ): string {
    const activeUser = opsStore.getCurrentUser();

    return `
      <div class="landing-shell">
        <!-- Floating Glass Navigation Dock -->
        <header class="landing-nav">
          <div class="landing-dock">
            <div style="display: flex; align-items: center; gap: 10px;">
              <img src="/assets/logos/Civitas_Symbol_256.png" alt="Civitas" style="width: 28px; height: 28px; object-fit: contain;" />
              <span style="font-family: var(--font-serif); font-size: 18px; font-weight: 700; color: #043D33; letter-spacing: -0.01em;">
                Civitas Estate
              </span>
            </div>

            <div style="display: flex; align-items: center; gap: 10px;">
              <a href="https://www.civitasestate.com" target="_blank" rel="noopener" style="color: #64748b; font-size: 12px; font-weight: 600; text-decoration: none; padding: 6px 12px;">
                Accra &middot; Tema &nearr;
              </a>
              ${activeUser ? `
                <button id="btnLandingResumeDashboard" class="btn-iconic-secondary" style="padding: 8px 18px; font-size: 12px;">
                  Dashboard &rarr;
                </button>
              ` : ''}
              <button id="btnLandingToLogin" class="btn-iconic-primary" style="padding: 9px 22px; font-size: 12px; box-shadow: none;">
                Sign In
              </button>
            </div>
          </div>
        </header>

        <!-- Iconic Minimalist Centerpiece -->
        <main class="landing-centerpiece">
          <div class="landing-container">
            <div class="landing-emblem-frame">
              <img
                src="/assets/logos/Civitas_Official_Logo_Transparent.png"
                alt="${state.settings.companyName}"
                class="landing-emblem-logo"
              />
            </div>

            <h1 class="landing-headline">
              Smart Living.<br /><em>Sustainable Legacy.</em>
            </h1>

            <p class="landing-subheadline">
              Management Operating System &middot; Authorized Personnel Only
            </p>

            <div class="landing-cta-group">
              <button id="btnHeroLogin" class="btn-iconic-primary">
                Enter Management Portal &rarr;
              </button>
              ${this.isLocalDevHost() ? `
                <button id="btnHeroDemoLogin" class="btn-iconic-secondary">
                  Local Dev Demo
                </button>
              ` : ''}
            </div>

            <!-- Whisper-Quiet 3-Pillar Glass Strip -->
            <div>
              <div class="landing-pill-strip">
                <div class="landing-division-chip">
                  <span class="chip-num">01</span> Civitas Fix
                </div>
                <span style="color: rgba(4, 61, 51, 0.15);">&bull;</span>
                <div class="landing-division-chip">
                  <span class="chip-num">02</span> Civitas Care
                </div>
                <span style="color: rgba(4, 61, 51, 0.15);">&bull;</span>
                <div class="landing-division-chip">
                  <span class="chip-num">03</span> Property Watch
                </div>
              </div>
            </div>
          </div>
        </main>

        <!-- Minimal Footer -->
        <footer class="landing-footer">
          &copy; ${state.settings.reportingYear} ${state.settings.companyName} &middot; Greater Accra &amp; Tema, Ghana
        </footer>
      </div>
    `;
  }

  // ==========================================
  // STAGE 2: CLEAN SINGLE-CARD LOGIN PORTAL
  // ==========================================
  private renderLoginScreen(_state: OpsDatabaseState): string {
    return `
      <div class="login-shell">
        <div class="login-card-centered">
          <div style="text-align: center; margin-bottom: 28px;">
            <div style="display: inline-flex; padding: 14px 24px; background: #FAF8F5; border: 1px solid rgba(4, 61, 51, 0.08); border-radius: 18px; margin-bottom: 18px;">
              <img src="/assets/logos/Civitas_Official_Logo_Transparent.png" alt="Civitas Estate" style="height: 48px; width: auto; object-fit: contain;" />
            </div>
            <h2 style="font-family: var(--font-serif); font-size: 28px; font-weight: 700; color: #043D33; margin: 0 0 4px 0; letter-spacing: -0.02em;">
              Executive &amp; Staff Sign In
            </h2>
            <p style="font-size: 13px; color: #64748b; margin: 0;">
              Civitas Management Operating System &middot; Private Portal
            </p>
          </div>

          ${this.loginError ? `
            <div style="background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; padding: 10px 14px; border-radius: 10px; font-size: 12px; font-weight: 600; margin-bottom: 18px; text-align: center;">
              ${this.loginError}
            </div>
          ` : ''}

          <form id="formStaffLogin">
            <div style="margin-bottom: 16px;">
              <label style="display: block; font-size: 12px; font-weight: 700; color: #334155; margin-bottom: 6px;">
                Work Email Address
              </label>
              <input type="email" id="loginEmailInput" required value="admin@civitasestate.com" placeholder="name@civitasestate.com" autocomplete="username" style="width: 100%; padding: 12px 14px; border: 1px solid #cbd5e1; border-radius: 10px; font-size: 13px; box-sizing: border-box; outline: none;">
            </div>

            <div style="margin-bottom: 20px;">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                <label style="display: block; font-size: 12px; font-weight: 700; color: #334155;">
                  Password
                </label>
                <button type="button" id="btnForgotPassword" style="background: none; border: none; color: #075545; font-size: 11px; font-weight: 700; cursor: pointer; padding: 0;">
                  Forgot password?
                </button>
              </div>
              <input type="password" id="loginPinInput" required placeholder="Enter your Supabase account password" autocomplete="current-password" style="width: 100%; padding: 12px 14px; border: 1px solid #cbd5e1; border-radius: 10px; font-size: 13px; box-sizing: border-box; outline: none;">
            </div>

            <button type="submit" id="btnStaffLoginSubmit" class="btn-iconic-primary" style="width: 100%; justify-content: center; padding: 14px; font-size: 14px;">
              Sign In Securely &rarr;
            </button>
          </form>

          <div style="margin-top: 22px; padding-top: 16px; border-top: 1px solid #f1f5f9; display: flex; justify-content: space-between; align-items: center;">
            <button type="button" id="btnLoginBackToLanding" style="background: none; border: none; color: #64748b; font-size: 12px; font-weight: 600; cursor: pointer; padding: 0;">
              &larr; Back to Home
            </button>
            ${this.isLocalDevHost() ? `
              <button type="button" id="btnLaunchIsolatedDemo" style="background: none; border: none; color: #075545; font-size: 12px; font-weight: 700; cursor: pointer; padding: 0;">
                Local Dev Demo &rarr;
              </button>
            ` : `
              <span style="font-size: 11px; color: #64748b; font-weight: 600; display: inline-flex; align-items: center; gap: 5px;">${icon('lock', 12)} End-to-End Authenticated</span>
            `}
          </div>
        </div>
      </div>
    `;
  }

  private bindLandingEvents(): void {
    document.getElementById('btnLandingToLogin')?.addEventListener('click', () => this.setScreen('login'));
    document.getElementById('btnHeroLogin')?.addEventListener('click', () => this.setScreen('login'));
    document.getElementById('btnCardToLogin')?.addEventListener('click', () => this.setScreen('login'));

    document.getElementById('btnLandingResumeDashboard')?.addEventListener('click', () => {
      this.setScreen('dashboard');
    });

    document.getElementById('btnHeroDemoLogin')?.addEventListener('click', async () => {
      const { createDemoState } = await import('./demo-data.ts');
      opsStore.setDemoSandboxMode(true, createDemoState);
      opsStore.loginAsUser('U0001');
      this.setScreen('dashboard');
    });
  }

  private bindLoginEvents(): void {
    document.getElementById('btnLoginBackToLanding')?.addEventListener('click', () => {
      this.setScreen('landing');
    });

    document.getElementById('formStaffLogin')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const email = (document.getElementById('loginEmailInput') as HTMLInputElement).value.trim();
      const password = (document.getElementById('loginPinInput') as HTMLInputElement).value;
      const submitBtn = document.getElementById('btnStaffLoginSubmit') as HTMLButtonElement | null;
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Verifying Credentials...';
      }

      opsStore.setDemoSandboxMode(false);
      const res = await opsStore.authenticateWithCloud(email, password);
      if (!res.success) {
        this.loginError = res.error || 'Authentication failed. Check your email and password.';
        this.render();
        return;
      }
      this.loginError = '';
      this.setScreen('dashboard');
    });

    document.getElementById('btnForgotPassword')?.addEventListener('click', async () => {
      const email = (document.getElementById('loginEmailInput') as HTMLInputElement)?.value.trim();
      if (!email) {
        this.loginError = 'Enter your work email address first, then click Forgot password.';
        this.render();
        return;
      }
      const res = await opsStore.requestPasswordReset(email);
      if (res.ok) {
        this.showToast('Password Reset Sent', `A reset link has been sent to ${email}. Check your inbox.`, 'success');
      } else {
        this.loginError = res.error || 'Could not send password reset email.';
        this.render();
      }
    });

    document.getElementById('btnLaunchIsolatedDemo')?.addEventListener('click', async () => {
      const { createDemoState } = await import('./demo-data.ts');
      opsStore.setDemoSandboxMode(true, createDemoState);
      opsStore.loginAsUser('U0001');
      this.loginError = '';
      this.setScreen('dashboard');
    });

    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-select-login-user').forEach(btn => {
      btn.addEventListener('click', () => {
        const email = btn.dataset.email;
        const emailInput = document.getElementById('loginEmailInput') as HTMLInputElement | null;
        const pinInput = document.getElementById('loginPinInput') as HTMLInputElement | null;
        if (email && emailInput) {
          emailInput.value = email;
          if (pinInput) {
            pinInput.value = '';
            pinInput.focus();
          }
        }
      });
    });
  }

  // ==========================================
  // TAB: USERS, ROLES & GOVERNANCE CONTROL
  // ==========================================
  private renderUsersAndGovernanceTab(
    state: OpsDatabaseState,
    evaluation: ReturnType<typeof opsStore.getChecksEvaluation>,
    currency: string
  ): string {
    const currentUser = opsStore.getCurrentUser();
    const isCEO = currentUser?.role === 'Founder / CEO';
    const users = opsStore.getUsers();
    const activeUsersCount = users.filter(u => u.status === 'Active').length;

    const pendingExpenses = state.expenses.filter(e => e.approvalStatus === 'Pending');
    const pendingQuotes = state.quotes.filter(q => q.discountApproval === 'Pending');
    const closedMonths = state.periodClose.filter(p => p.status === 'Closed');
    const tamperedMonths = state.periodClose.filter(p => p.changedFlag === 'Records changed after close');

    const userRowsHtml = users.map(u => `
      <tr>
        <td style="font-weight: 700; color: #075545;">${u.userId}</td>
        <td style="font-weight: 700;">
          ${u.fullName}
          ${currentUser?.userId === u.userId ? `<span class="ops-badge badge-ok" style="margin-left: 6px; font-size: 9px;">You</span>` : ''}
        </td>
        <td>
          <span class="ops-badge ${u.role === 'Founder / CEO' ? 'badge-ok' : u.role === 'Board / Internal Auditor' ? 'badge-reconciled' : 'badge-pending'}">
            ${u.role}
          </span>
        </td>
        <td>${u.department}</td>
        <td>${u.email}</td>
        <td>${u.phone}</td>
        <td style="font-size: 11px; color: #64748b;">${u.lastLogin || 'Never'}</td>
        <td>
          <span class="ops-badge ${u.status === 'Active' ? 'badge-ok' : 'badge-attention'}">${u.status}</span>
        </td>
        <td style="white-space: nowrap;">
          ${opsStore.isDemoMode() && u.status === 'Active' && currentUser?.userId !== u.userId ? `
            <button class="btn-brand-outline btn-switch-to-user" data-id="${u.userId}" style="padding: 3px 8px; font-size: 11px;">
              Switch
            </button>
          ` : ''}
          ${isCEO && u.userId !== 'U0001' ? `
            <button class="btn-brand-outline btn-toggle-user-status" data-id="${u.userId}" data-status="${u.status}" style="padding: 3px 8px; font-size: 11px; color: ${u.status === 'Active' ? '#b45309' : '#15803d'}; margin-left: 4px;">
              ${u.status === 'Active' ? 'Suspend' : 'Activate'}
            </button>
            <button class="btn-brand-outline btn-reset-user-pin" data-id="${u.userId}" data-name="${u.fullName}" style="padding: 3px 8px; font-size: 11px; color: #1d4ed8; margin-left: 4px;">
              Reset PIN
            </button>
            <button class="btn-brand-outline btn-delete-user" data-id="${u.userId}" data-name="${u.fullName}" style="padding: 3px 8px; font-size: 11px; color: #b91c1c; border-color: #fecaca; margin-left: 4px;">
              Delete
            </button>
          ` : `<span style="font-size: 11px; color: #075545; font-weight: 700;">Primary Founder</span>`}
        </td>
      </tr>
    `).join('');

    const pendingExpenseRowsHtml = pendingExpenses.map(e => `
      <tr>
        <td style="font-weight: 700; color: #b91c1c;">${e.expenseId}</td>
        <td>${e.expenseDate}</td>
        <td style="font-weight: 600;">${e.supplier}</td>
        <td>${e.category}</td>
        <td style="text-align: right; font-weight: 800; color: #b91c1c;">${currency}${roundMoney(e.amount).toFixed(2)}</td>
        <td>${e.submittedBy || 'Staff'}</td>
        <td style="font-family: monospace; font-size: 11px;">${e.evidenceReference || 'Missing'}</td>
        <td><span class="ops-badge badge-attention">Pending CEO Approval (&gt; ${currency}${state.settings.spendingApprovalThreshold})</span></td>
        <td style="white-space: nowrap;">
          ${isCEO ? `
            <button class="btn-brand-primary btn-approve-expense" data-id="${e.expenseId}" style="padding: 4px 10px; font-size: 11px;">
              ✓ Approve
            </button>
            <button class="btn-brand-outline btn-reject-expense" data-id="${e.expenseId}" style="padding: 4px 10px; font-size: 11px; color: #b91c1c; border-color: #fecaca; margin-left: 4px;">
              ✕ Reject
            </button>
          ` : `<span style="font-size: 11px; color: #64748b; font-weight: 600; display: inline-flex; align-items: center; gap: 4px;">${icon('lock', 11)} Requires Founder / CEO</span>`}
        </td>
      </tr>
    `).join('');

    const periodCloseRowsHtml = state.periodClose.map(p => `
      <tr>
        <td style="font-weight: 700; color: #075545;">${p.month}</td>
        <td><span class="ops-badge ${p.status === 'Closed' ? 'badge-ok' : 'badge-pending'}">${p.status}</span></td>
        <td style="font-weight: 600;">${p.closedBy || '-'}${p.reopenedBy ? `<div style="font-size:10px; color:#b45309;">Reopened by ${p.reopenedBy}: ${p.reopenReason}</div>` : ''}</td>
        <td>${p.closedDate || '-'}</td>
        <td style="text-align: center;">${p.invoicesAtClose ?? 0} &rarr; ${p.invoicesNow ?? 0}</td>
        <td style="text-align: center;">${p.paymentsAtClose ?? 0} &rarr; ${p.paymentsNow ?? 0}</td>
        <td style="text-align: center;">${p.expensesAtClose ?? 0} &rarr; ${p.expensesNow ?? 0}</td>
        <td style="text-align: center;">${p.assignmentsAtClose ?? 0} &rarr; ${p.assignmentsNow ?? 0}</td>
        <td>
          ${p.changedFlag ? `<span class="ops-badge badge-attention">${p.changedFlag}</span>` : `<span class="ops-badge badge-ok">Protected &amp; Intact</span>`}
          ${isCEO && p.status === 'Closed' ? `
            <button class="btn-brand-outline btn-reopen-period" data-month="${p.month}" style="padding: 2px 8px; font-size: 10px; margin-left: 6px; color: #b45309; border-color: #fcd34d;">
              ${icon('unlock', 11)} Reopen
            </button>
          ` : ''}
        </td>
      </tr>
    `).join('');

    const auditIntegrity = opsStore.verifyAuditTrailIntegrity();
    const auditRowsHtml = (state.auditLogs || []).slice(0, 30).map(log => `
      <tr>
        <td style="font-family: monospace; font-size: 11px; color: #64748b;">${log.timestamp.replace('T', ' ').substring(0, 19)}</td>
        <td style="font-weight: 700; color: #075545;">${log.actor}</td>
        <td>
          <span class="ops-badge ${log.action === 'APPROVE' || log.action === 'CREATE' ? 'badge-ok' : log.action === 'REJECT' || log.action === 'DELETE' || log.action === 'SECURITY_ALERT' || log.action === 'LOGIN_FAILED' ? 'badge-attention' : log.action === 'CLOSE_PERIOD' ? 'badge-reconciled' : 'badge-pending'}">
            ${log.action}
          </span>
        </td>
        <td style="font-weight: 600;">${log.entity}</td>
        <td style="font-family: monospace;">${log.entityId}</td>
        <td style="font-size: 12px; color: #334155;">
          ${log.details || '-'}
        </td>
      </tr>
    `).join('');

    return `
      <!-- Top KPIs -->
      <div class="ops-kpi-grid">
        <div class="ops-card">
          <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0 0 6px 0;">Authorized Staff Users</p>
          <h3 style="font-size: 24px; font-weight: 800; color: #075545; margin: 0;">${activeUsersCount} / ${users.length} Active</h3>
          <p style="font-size: 11px; color: var(--text-muted); margin: 4px 0 0 0;">Across 5 governance role tiers</p>
        </div>
        <div class="ops-card">
          <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0 0 6px 0;">Pending Executive Sign-Off</p>
          <h3 style="font-size: 24px; font-weight: 800; color: ${pendingExpenses.length + pendingQuotes.length > 0 ? '#b91c1c' : '#15803d'}; margin: 0;">
            ${pendingExpenses.length + pendingQuotes.length} Item(s)
          </h3>
          <p style="font-size: 11px; color: var(--text-muted); margin: 4px 0 0 0;">Threshold: &gt; ${currency}${state.settings.spendingApprovalThreshold}</p>
        </div>
        <div class="ops-card">
          <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0 0 6px 0;">Locked Accounting Periods</p>
          <h3 style="font-size: 24px; font-weight: 800; color: ${tamperedMonths.length > 0 ? '#b91c1c' : '#075545'}; margin: 0;">
            ${closedMonths.length} Closed
          </h3>
          <p style="font-size: 11px; color: ${tamperedMonths.length > 0 ? '#b91c1c' : '#15803d'}; font-weight: 600; margin: 4px 0 0 0;">
            ${tamperedMonths.length > 0 ? `${tamperedMonths.length} post-close tamper alert(s)!` : '0 post-close modifications'}
          </p>
        </div>
        <div class="ops-card">
          <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0 0 6px 0;">Audit Trail Events</p>
          <h3 style="font-size: 24px; font-weight: 800; color: #1e293b; margin: 0;">${state.auditLogs.length} Logged</h3>
          <p style="font-size: 11px; color: ${auditIntegrity.valid ? '#15803d' : '#b91c1c'}; font-weight: 600; margin: 4px 0 0 0;">
            ${auditIntegrity.valid ? `${icon('check', 12)} Hash Chain Verified (Unlimited Retention)` : `${icon('alert', 12)} Hash Chain Alert`}
          </p>
        </div>
      </div>

      <!-- 1. Executive Approval Queue -->
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
        <div>
          <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0;">
            1. Executive Approvals Queue (Spending &gt; ${currency}${state.settings.spendingApprovalThreshold} Control)
          </h2>
          <p style="font-size: 11px; color: var(--text-muted); margin: 2px 0 0 0;">
            Expenses above ${currency}${state.settings.spendingApprovalThreshold} recorded by non-executive staff require Founder / CEO approval before passing Control Check #24.
          </p>
        </div>
      </div>
      <div class="ops-table-container" style="margin-bottom: 32px;">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Expense ID</th>
              <th>Date</th>
              <th>Supplier / Payee</th>
              <th>Category</th>
              <th style="text-align: right;">Amount</th>
              <th>Funding Source</th>
              <th>Evidence Ref</th>
              <th>Governance Status</th>
              <th>Executive Action</th>
            </tr>
          </thead>
          <tbody>
            ${pendingExpenseRowsHtml || `<tr><td colspan="9" style="text-align: center; color: #15803d; font-weight: 600;">✓ All expenses above ${currency}${state.settings.spendingApprovalThreshold} have been reviewed and approved.</td></tr>`}
          </tbody>
        </table>
      </div>

      <!-- 2. System Users & Role-Based Access Control (RBAC) -->
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
        <div>
          <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0;">
            2. System Users &amp; Role-Based Governance Directory
          </h2>
          <p style="font-size: 11px; color: var(--text-muted); margin: 2px 0 0 0;">
            Manage staff credentials, role assignments, and account status. Switch roles anytime to verify permissions.
          </p>
        </div>
        ${isCEO ? `<button id="btnNewUser" class="btn-brand-primary">+ Add System User</button>` : `<span class="ops-badge badge-pending">Only Founder / CEO can add users</span>`}
      </div>
      <div class="ops-table-container" style="margin-bottom: 32px;">
        <table class="ops-table">
          <thead>
            <tr>
              <th>User ID</th>
              <th>Full Name</th>
              <th>Governance Role</th>
              <th>Department</th>
              <th>Email</th>
              <th>Phone</th>
              <th>Last Login</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${userRowsHtml}
          </tbody>
        </table>
      </div>

      <!-- 3. Month-End Period Close & Tamper-Evident Lock -->
      <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; margin-bottom: 12px;">
        <div>
          <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0;">
            3. Month-End Period Close &amp; Tamper-Evident Control Register
          </h2>
          <p style="font-size: 11px; color: var(--text-muted); margin: 2px 0 0 0;">
            Closing a month snapshots transaction counts. Any subsequent addition or edit in a closed month triggers a tamper-evident exception (Check #51).
          </p>
        </div>
        <div style="display: flex; align-items: center; gap: 8px;">
          <select id="selectCloseMonth" style="padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 12px;">
            <option value="2026-01-01">January 2026 (2026-01-01)</option>
            <option value="2026-02-01">February 2026 (2026-02-01)</option>
            <option value="2026-03-01">March 2026 (2026-03-01)</option>
            <option value="2026-04-01">April 2026 (2026-04-01)</option>
            <option value="2026-05-01">May 2026 (2026-05-01)</option>
            <option value="2026-06-01">June 2026 (2026-06-01)</option>
            <option value="2026-07-01">July 2026 (2026-07-01)</option>
            <option value="2026-08-01">August 2026 (2026-08-01)</option>
            <option value="2026-09-01">September 2026 (2026-09-01)</option>
            <option value="2026-10-01">October 2026 (2026-10-01)</option>
            <option value="2026-11-01">November 2026 (2026-11-01)</option>
            <option value="2026-12-01">December 2026 (2026-12-01)</option>
          </select>
          ${isCEO ? `
            <button id="btnLockClosePeriod" class="btn-brand-terracotta" style="font-size: 12px;">
              ${icon('lock', 13)} Lock &amp; Close Period
            </button>
          ` : `<span class="ops-badge badge-pending">CEO Authority Required</span>`}
        </div>
      </div>
      <div class="ops-table-container" style="margin-bottom: 32px;">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Period Month</th>
              <th>Status</th>
              <th>Closed By</th>
              <th>Closed Date</th>
              <th style="text-align: center;">Invoices (Close &rarr; Now)</th>
              <th style="text-align: center;">Payments (Close &rarr; Now)</th>
              <th style="text-align: center;">Expenses (Close &rarr; Now)</th>
              <th style="text-align: center;">Assignments (Close &rarr; Now)</th>
              <th>Tamper-Evident Integrity</th>
            </tr>
          </thead>
          <tbody>
            ${periodCloseRowsHtml || '<tr><td colspan="9" style="text-align: center; color: #64748b;">No accounting periods closed yet.</td></tr>'}
          </tbody>
        </table>
      </div>

      <!-- 4. Segregation of Duties & Role Authority Matrix -->
      <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0 0 12px 0;">
        4. Governance Segregation of Duties Matrix
      </h2>
      <div class="ops-table-container" style="margin-bottom: 32px;">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Control Domain / Action</th>
              <th>Founder / CEO</th>
              <th>Operations Coordinator</th>
              <th>Finance Officer</th>
              <th>Field Supervisor</th>
              <th>Internal Auditor</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style="font-weight: 700;">Customer Onboarding, Enquiries &amp; Quotations</td>
              <td><span class="ops-badge badge-ok">Full Authority</span></td>
              <td><span class="ops-badge badge-ok">Create &amp; Manage</span></td>
              <td><span class="ops-badge badge-pending">View Only</span></td>
              <td><span class="ops-badge badge-pending">View Only</span></td>
              <td><span class="ops-badge badge-reconciled">Audit Read-Only</span></td>
            </tr>
            <tr>
              <td style="font-weight: 700;">Service Jobs, Artisan Dispatch &amp; Property Watch</td>
              <td><span class="ops-badge badge-ok">Full Authority</span></td>
              <td><span class="ops-badge badge-ok">Schedule &amp; Dispatch</span></td>
              <td><span class="ops-badge badge-pending">View Costing</span></td>
              <td><span class="ops-badge badge-ok">Inspect &amp; Log Reports</span></td>
              <td><span class="ops-badge badge-reconciled">Audit Read-Only</span></td>
            </tr>
            <tr>
              <td style="font-weight: 700;">Tax Invoicing, Cash Receipts &amp; MoMo Reconciliation</td>
              <td><span class="ops-badge badge-ok">Full Authority</span></td>
              <td><span class="ops-badge badge-pending">View Balances</span></td>
              <td><span class="ops-badge badge-ok">Issue &amp; Reconcile</span></td>
              <td><span class="ops-badge badge-attention">Restricted</span></td>
              <td><span class="ops-badge badge-reconciled">Audit Read-Only</span></td>
            </tr>
            <tr>
              <td style="font-weight: 700;">Expense Recording (&le; ${currency}${state.settings.spendingApprovalThreshold})</td>
              <td><span class="ops-badge badge-ok">Record &amp; Auto-Approve</span></td>
              <td><span class="ops-badge badge-ok">Record Direct Job Cost</span></td>
              <td><span class="ops-badge badge-ok">Record &amp; Classify</span></td>
              <td><span class="ops-badge badge-attention">Restricted</span></td>
              <td><span class="ops-badge badge-reconciled">Audit Read-Only</span></td>
            </tr>
            <tr>
              <td style="font-weight: 700;">High-Value Expense Approval (&gt; ${currency}${state.settings.spendingApprovalThreshold})</td>
              <td><span class="ops-badge badge-ok">Exclusive Sign-Off</span></td>
              <td><span class="ops-badge badge-attention">Queues as Pending</span></td>
              <td><span class="ops-badge badge-attention">Queues as Pending</span></td>
              <td><span class="ops-badge badge-attention">Restricted</span></td>
              <td><span class="ops-badge badge-reconciled">Verify Compliance</span></td>
            </tr>
            <tr>
              <td style="font-weight: 700;">Month-End Period Close &amp; User Governance</td>
              <td><span class="ops-badge badge-ok">Exclusive Authority</span></td>
              <td><span class="ops-badge badge-attention">Restricted</span></td>
              <td><span class="ops-badge badge-attention">Restricted</span></td>
              <td><span class="ops-badge badge-attention">Restricted</span></td>
              <td><span class="ops-badge badge-reconciled">Verify Tamper Flags</span></td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- 5. System Activity Log -->
      <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin: 0 0 12px 0;">
        <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0;">
          5. Recent System Activity Log
        </h2>
        <button id="btnExportAuditCsv" class="btn-brand-outline" style="font-size: 11px; padding: 5px 12px;">
          ${icon('download', 13)} Export Audit Trail (CSV)
        </button>
      </div>
      <div class="ops-table-container" style="margin-bottom: 32px;">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Timestamp</th>
              <th>Operator</th>
              <th>Action</th>
              <th>Module</th>
              <th>Reference</th>
              <th>Summary</th>
            </tr>
          </thead>
          <tbody>
            ${auditRowsHtml || '<tr><td colspan="6" style="text-align: center; color: #64748b;">No activity recorded yet.</td></tr>'}
          </tbody>
        </table>
      </div>

      ${isCEO ? `
        <!-- 6. Founder System Data & Backup Utilities (Tucked out of main topbar) -->
        <div class="ops-card" style="background: var(--civ-surface-subtle); border: 1px solid var(--civ-border-subtle);">
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px;">
            <div>
              <h3 style="font-size: 14px; font-weight: 800; color: #043D33; margin: 0 0 2px 0;">System Data &amp; Backup Utilities</h3>
              <p style="font-size: 11px; color: #64748b; margin: 0;">Automatic backend persistence is active. Use these utilities for manual export, restore, or sandbox testing.</p>
            </div>
            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
              <button id="btnExportJson" class="btn-brand-outline" style="font-size: 11px; padding: 6px 12px;">
                Export Backup JSON
              </button>
              <button id="btnImportJson" class="btn-brand-outline" style="color: #1d4ed8; border-color: #bfdbfe; font-size: 11px; padding: 6px 12px;">
                Restore Backup JSON
              </button>
              <input type="file" id="inputImportJson" accept=".json" style="display: none;" />
              ${this.isLocalDevHost() ? `
                <button id="btnPreloadDemo" class="btn-brand-outline" style="font-size: 11px; padding: 6px 12px;">
                  Load Sample Data
                </button>
              ` : ''}
              <button id="btnResetClean" class="btn-brand-outline" style="color: #b91c1c; border-color: #fecaca; font-size: 11px; padding: 6px 12px;">
                Reset Database
              </button>
            </div>
          </div>
        </div>
      ` : ''}
    `;
  }

  // ==========================================
  // TAB 1: EXECUTIVE DASHBOARD
  // ==========================================
  private renderDashboardTab(
    state: OpsDatabaseState,
    mgmt: ReturnType<typeof opsStore.getManagementAccounts>,
    evaluation: ReturnType<typeof opsStore.getChecksEvaluation>,
    currency: string
  ): string {
    const totalRev = mgmt.yearTotal.totalRevenue;
    const cashRec = mgmt.yearTotal.cashReceivedCustomers;
    const receivables = mgmt.yearTotal.receivables;
    const opex = mgmt.yearTotal.totalOpex;
    const grossContr = mgmt.yearTotal.grossContribution;
    const opProfit = mgmt.yearTotal.operatingProfit;
    const cashBal = mgmt.yearTotal.closingCash;
    const workingCap = mgmt.yearTotal.workingCapital;

    const activeCust = state.customers.filter(c => c.status === 'Active').length;
    const newCust = state.customers.length;
    const enqCount = state.enquiries.length;
    const openQuoteVal = roundMoney(
      state.quotes.filter(q => q.status === 'Sent').reduce((s, q) => s + (q.netOfDiscount || 0), 0)
    );

    const jobsBooked = state.jobs.length;
    const jobsInProgress = state.jobs.filter(j => ['Scheduled', 'Assigned', 'In progress', 'Quality inspection'].includes(j.status)).length;
    const jobsCompleted = state.jobs.filter(j => ['Accepted by customer', 'Invoiced', 'Paid', 'Closed'].includes(j.status)).length;
    const jobsOverdue = state.jobs.filter(j => j.overdueFlag === 'Overdue').length;
    const contractorDays = state.assignments.reduce((s, a) => s + (a.personDays || 0), 0);
    const unpaidContractorPay = roundMoney(state.assignments.reduce((s, a) => s + (a.unpaidAmount || 0), 0));
    const acceptedQuotesCount = state.quotes.filter(q => q.status === 'Accepted').length;
    const quoteConversionRate = state.quotes.length > 0 ? Math.round((acceptedQuotesCount / state.quotes.length) * 100) : 0;
    const recurringClients = state.customers.filter(c => (c.jobs || 0) > 1 || c.category === 'Diaspora owner' || c.category === 'Property manager').length;

    const alertRowsHtml = evaluation.alerts.map(a => `
      <tr>
        <td style="font-weight: 700; color: #1e293b;">${a.alert}</td>
        <td>
          <span class="ops-badge ${a.status === 'OK' ? 'badge-ok' : 'badge-attention'}">
            ${a.status}
          </span>
        </td>
        <td style="color: #334155; font-size: 12px;">${a.evidence}</td>
        <td style="color: #64748b; font-size: 12px;">${a.whyItMatters}</td>
        <td style="font-weight: 600; color: #075545; font-size: 12px;">${a.nextAction}</td>
      </tr>
    `).join('');

    const collectionPct = totalRev > 0 ? Math.min(100, Math.round((cashRec / totalRev) * 100)) : 0;
    const grossMarginPct = mgmt.yearTotal.contributionMargin ? Math.round(mgmt.yearTotal.contributionMargin * 100) : 0;
    const fixRev = roundMoney(state.invoices.filter(i => i.cancelled !== 'Yes' && i.division === 'Civitas Fix').reduce((s, i) => s + (i.netRevenue || i.amountBeforeTax || 0), 0));
    const careRev = roundMoney(state.invoices.filter(i => i.cancelled !== 'Yes' && i.division === 'Civitas Care').reduce((s, i) => s + (i.netRevenue || i.amountBeforeTax || 0), 0));
    const watchRev = roundMoney(state.invoices.filter(i => i.cancelled !== 'Yes' && i.division === 'Civitas Property Watch').reduce((s, i) => s + (i.netRevenue || i.amountBeforeTax || 0), 0));
    const divTotal = Math.max(1, fixRev + careRev + watchRev);
    const fixPct = Math.round((fixRev / divTotal) * 100);
    const carePct = Math.round((careRev / divTotal) * 100);
    const watchPct = Math.max(0, 100 - fixPct - carePct);

    // Humanized Executive Greeting
    const currentUser = opsStore.getCurrentUser();
    const firstName = (currentUser?.fullName || 'Executive').split(' ')[0];
    const hourNow = new Date().getHours();
    const greetingWord = hourNow < 12 ? 'Good morning' : hourNow < 17 ? 'Good afternoon' : 'Good evening';
    const niceDate = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });
    const allReconciled = evaluation.controlTotals.every(t => t.status === 'RECONCILED');

    // Timeframe Slice for Revenue & Cash Curve (30d = last 3 mo, quarter = last 6 mo, ytd = all 12 mo)
    const chartMonths =
      this.dashboardTimeframe === '30d'
        ? mgmt.months.slice(-3)
        : this.dashboardTimeframe === 'quarter'
        ? mgmt.months.slice(-6)
        : mgmt.months;

    const periodRev = roundMoney(chartMonths.reduce((s, m) => s + m.totalRevenue, 0));
    const periodCash = roundMoney(chartMonths.reduce((s, m) => s + m.cashReceivedCustomers, 0));
    const maxSeries = Math.max(100, ...chartMonths.map(m => Math.max(m.totalRevenue, m.cashReceivedCustomers)));

    const svgW = 520;
    const svgH = 158;
    const padL = 12;
    const padR = 12;
    const padT = 16;
    const padB = 26;
    const plotW = svgW - padL - padR;
    const plotH = svgH - padT - padB;
    const stepX = chartMonths.length > 1 ? plotW / (chartMonths.length - 1) : plotW;

    const ptX = (idx: number) => roundMoney(padL + idx * stepX);
    const ptY = (val: number) => roundMoney(padT + plotH - (val / maxSeries) * plotH);

    const revPoints = chartMonths.map((m, i) => `${ptX(i)},${ptY(m.totalRevenue)}`).join(' ');
    const cashPoints = chartMonths.map((m, i) => `${ptX(i)},${ptY(m.cashReceivedCustomers)}`).join(' ');
    const revAreaPath = chartMonths.length > 0
      ? `M ${ptX(0)},${padT + plotH} L ${chartMonths.map((m, i) => `${ptX(i)},${ptY(m.totalRevenue)}`).join(' L ')} L ${ptX(chartMonths.length - 1)},${padT + plotH} Z`
      : '';

    const monthLabelsSvg = chartMonths
      .map((m, i) => `<text x="${ptX(i)}" y="${svgH - 6}" text-anchor="middle" fill="rgba(255,255,255,0.62)" font-size="10" font-weight="600">${m.monthLabel}</text>`)
      .join('');

    const revDotsSvg = chartMonths
      .map((m, i) => `<circle cx="${ptX(i)}" cy="${ptY(m.totalRevenue)}" r="3.2" fill="#ffffff" stroke="#075545" stroke-width="1.5"><title>${m.monthLabel}: ${currency}${m.totalRevenue.toFixed(2)} billed</title></circle>`)
      .join('');

    // Operational Pipeline Funnel values
    const pipelineStages = [
      { label: 'Open Enquiries', count: state.enquiries.filter(e => e.outcomeGroup === 'Open').length, value: openQuoteVal, color: '#075545' },
      { label: 'Quotations Sent', count: state.quotes.filter(q => q.status === 'Sent').length, value: openQuoteVal, color: '#0d9488' },
      { label: 'Active Service Jobs', count: jobsInProgress, value: roundMoney(state.jobs.filter(j => ['Scheduled', 'Assigned', 'In progress', 'Quality inspection'].includes(j.status)).reduce((s, j) => s + (j.quotedAmount || 0), 0)), color: '#E4693F' },
      { label: 'Invoiced Revenue', count: state.invoices.filter(i => i.cancelled !== 'Yes').length, value: totalRev, color: '#043D33' }
    ];
    const maxFunnelVal = Math.max(1, ...pipelineStages.map(p => p.value), ...pipelineStages.map(p => p.count * 250));

    // "Needs Your Attention" Humanized Action Queue
    const queueItems: Array<{ initials: string; chipClass: string; title: string; subtitle: string; btnLabel: string; btnClass: string; dataAttr: string }> = [];
    const isCEO = currentUser?.role === 'Founder / CEO';

    if (isCEO) {
      state.expenses
        .filter(e => e.approvalStatus === 'Pending')
        .slice(0, 3)
        .forEach(e => {
          queueItems.push({
            initials: e.supplier.slice(0, 2).toUpperCase(),
            chipClass: 'avatar-chip-warm',
            title: `${this.escapeHtml(e.supplier)} · ${currency}${e.amount.toFixed(2)}`,
            subtitle: `Expense ${e.expenseId} awaiting executive sign-off`,
            btnLabel: 'Approve',
            btnClass: 'queue-pill-btn queue-pill-btn-accent btn-queue-approve-exp',
            dataAttr: `data-id="${e.expenseId}"`
          });
        });
    }

    state.invoices
      .filter(i => i.cancelled !== 'Yes' && (i.balance || 0) > 0)
      .slice(0, 3)
      .forEach(inv => {
        const name = inv.customerName || inv.customerId;
        queueItems.push({
          initials: name.split(' ').filter(Boolean).slice(0, 2).map(n => n[0]).join('').toUpperCase(),
          chipClass: 'avatar-chip',
          title: `${this.escapeHtml(name)} · ${currency}${(inv.balance || 0).toFixed(2)}`,
          subtitle: `Invoice ${inv.invoiceNo} (${inv.ageingBucket || 'Due'})`,
          btnLabel: 'Remind',
          btnClass: 'queue-pill-btn btn-whatsapp-inv',
          dataAttr: `data-id="${inv.invoiceNo}"`
        });
      });

    state.jobs
      .filter(j => ['Scheduled', 'Assigned', 'In progress', 'Quality inspection'].includes(j.status))
      .slice(0, 2)
      .forEach(j => {
        const name = j.customerName || j.customerId;
        queueItems.push({
          initials: name.split(' ').filter(Boolean).slice(0, 2).map(n => n[0]).join('').toUpperCase(),
          chipClass: 'avatar-chip-slate',
          title: `${this.escapeHtml(name)} · ${this.escapeHtml(j.description || 'Service job')}`,
          subtitle: `${j.jobId} scheduled ${j.scheduledDate || 'soon'} (${j.status})`,
          btnLabel: 'Invoice',
          btnClass: 'queue-pill-btn btn-complete-job-invoice',
          dataAttr: `data-id="${j.jobId}"`
        });
      });

    // SVG Donut Chart Math (Circumference = 2 * PI * 42 = 263.89)
    const donutCirc = 263.89;
    const hasRev = fixRev + careRev + watchRev > 0;
    const fixDash = hasRev ? (fixRev / divTotal) * donutCirc : donutCirc;
    const careDash = hasRev ? (careRev / divTotal) * donutCirc : 0;
    const watchDash = hasRev ? (watchRev / divTotal) * donutCirc : 0;

    const revSpark = this.renderMiniSparkline(mgmt.months.map(m => m.totalRevenue), '#075545');
    const cashSpark = this.renderMiniSparkline(mgmt.months.map(m => m.cashReceivedCustomers), '#15803d');
    const profitSpark = this.renderMiniSparkline(mgmt.months.map(m => m.operatingProfit), opProfit >= 0 ? '#15803d' : '#b91c1c');
    const cashBalSpark = this.renderMiniSparkline(mgmt.months.map(m => m.closingCash), '#0d9488');

    return `
      <!-- Humanized Executive Greeting & Timeframe Bar -->
      <div class="exec-greeting-bar">
        <div>
          <h2 class="exec-greeting-title">${greetingWord}, ${this.escapeHtml(firstName)}</h2>
          <p class="exec-greeting-meta">
            ${niceDate} &middot; Greater Accra &amp; Tema &middot;
            <span style="color: ${allReconciled ? '#15803d' : '#b45309'}; font-weight: 700;">
              ${allReconciled ? 'All 6 control ledgers reconciled' : 'Control review recommended'}
            </span>
          </p>
        </div>

        <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
          <div class="timeframe-pill-group" role="tablist" aria-label="Dashboard timeframe">
            <button type="button" class="timeframe-pill btn-timeframe-pill ${this.dashboardTimeframe === '30d' ? 'active' : ''}" data-range="30d">90 Days</button>
            <button type="button" class="timeframe-pill btn-timeframe-pill ${this.dashboardTimeframe === 'quarter' ? 'active' : ''}" data-range="quarter">6 Months</button>
            <button type="button" class="timeframe-pill btn-timeframe-pill ${this.dashboardTimeframe === 'ytd' ? 'active' : ''}" data-range="ytd">12 Months</button>
          </div>
          <button type="button" id="btnDashQuickUpload" class="btn-brand-primary" style="border-radius: 999px; padding: 8px 16px;">
            ${icon('upload', 14)} Upload Document
          </button>
        </div>
      </div>

      <!-- BENTO ROW 1: Revenue & Cash Curve + Operational Pipeline Funnel -->
      <div class="bento-grid-main">
        <div class="bento-card bento-card-evergreen">
          <div class="bento-card-header">
            <div>
              <p class="bento-label">Revenue &amp; Cash Performance</p>
              <h3 class="bento-kpi-value">${currency}${periodRev.toLocaleString('en-US', { minimumFractionDigits: 2 })}</h3>
              <p style="font-size: 12px; color: rgba(255,255,255,0.75); margin: 4px 0 0 0;">
                Cash collected: <strong style="color: #fed7aa;">${currency}${periodCash.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong> &middot; ${collectionPct}% collection rate
              </p>
            </div>
            <div style="display: flex; align-items: center; gap: 12px; font-size: 11px; color: rgba(255,255,255,0.8);">
              <span style="display: inline-flex; align-items: center; gap: 5px;"><span style="width: 10px; height: 3px; background: #ffffff; border-radius: 2px; display: inline-block;"></span>Billed</span>
              <span style="display: inline-flex; align-items: center; gap: 5px;"><span style="width: 10px; height: 3px; background: #E4693F; border-radius: 2px; display: inline-block;"></span>Cash</span>
            </div>
          </div>

          <svg viewBox="0 0 ${svgW} ${svgH}" style="width: 100%; height: 158px; display: block; overflow: visible;">
            <defs>
              <linearGradient id="civRevGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#ffffff" stop-opacity="0.24"/>
                <stop offset="100%" stop-color="#ffffff" stop-opacity="0.0"/>
              </linearGradient>
            </defs>
            <line x1="${padL}" y1="${padT}" x2="${svgW - padR}" y2="${padT}" stroke="rgba(255,255,255,0.1)" stroke-dasharray="3 4"/>
            <line x1="${padL}" y1="${padT + plotH / 2}" x2="${svgW - padR}" y2="${padT + plotH / 2}" stroke="rgba(255,255,255,0.1)" stroke-dasharray="3 4"/>
            <line x1="${padL}" y1="${padT + plotH}" x2="${svgW - padR}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.2)"/>
            ${revAreaPath ? `<path d="${revAreaPath}" fill="url(#civRevGrad)"/>` : ''}
            ${cashPoints ? `<polyline fill="none" stroke="#E4693F" stroke-width="2.2" stroke-dasharray="5 4" stroke-linecap="round" stroke-linejoin="round" points="${cashPoints}"/>` : ''}
            ${revPoints ? `<polyline fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" points="${revPoints}"/>` : ''}
            ${revDotsSvg}
            ${monthLabelsSvg}
          </svg>
        </div>

        <div class="bento-card">
          <div class="bento-card-header">
            <div>
              <p class="bento-label">Operations Pipeline</p>
              <h3 class="bento-kpi-value">${currency}${roundMoney(openQuoteVal + totalRev).toLocaleString('en-US', { minimumFractionDigits: 0 })}</h3>
              <p style="font-size: 12px; color: var(--text-muted); margin: 4px 0 0 0;">
                ${quoteConversionRate}% quote conversion &middot; ${jobsCompleted}/${jobsBooked} jobs completed
              </p>
            </div>
            <button type="button" class="queue-pill-btn" data-goto-tab="operations">Open Board ${icon('arrowRight', 12)}</button>
          </div>

          <div style="margin-top: 8px;">
            ${pipelineStages.map(st => {
              const pct = Math.min(100, Math.max(st.count > 0 ? 12 : 3, Math.round((Math.max(st.value, st.count * 250) / maxFunnelVal) * 100)));
              return `
                <div class="funnel-row">
                  <div class="funnel-meta">
                    <span style="font-weight: 700;">${st.label} <span style="font-weight: 500; color: var(--text-muted);">(${st.count})</span></span>
                    <span style="font-weight: 800; color: ${st.color}; font-variant-numeric: tabular-nums;">${currency}${st.value.toLocaleString('en-US', { minimumFractionDigits: 0 })}</span>
                  </div>
                  <div class="funnel-track">
                    <div class="funnel-fill" style="width: ${pct}%; background: ${st.color};"></div>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      </div>

      <!-- BENTO ROW 2: Human Action Queue + Revenue Mix Donut -->
      <div class="bento-grid-secondary">
        <div class="bento-card">
          <div class="bento-card-header">
            <div>
              <p class="bento-label">Needs Your Attention</p>
              <p style="font-size: 12.5px; color: var(--text-muted); margin: 0;">Direct actions across approvals, receivables, and field jobs</p>
            </div>
            <span class="ops-badge ${queueItems.length > 0 ? 'badge-pending' : 'badge-ok'}">
              ${queueItems.length > 0 ? `${queueItems.length} Open` : 'All Clear'}
            </span>
          </div>

          ${queueItems.length > 0 ? `
            <div class="action-queue-list">
              ${queueItems.slice(0, 5).map(item => `
                <div class="action-queue-item">
                  <div style="display: flex; align-items: center; gap: 10px; min-width: 0;">
                    <span class="avatar-chip ${item.chipClass}">${item.initials}</span>
                    <div style="min-width: 0;">
                      <div style="font-size: 12.5px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${item.title}</div>
                      <div style="font-size: 11px; color: var(--text-muted);">${item.subtitle}</div>
                    </div>
                  </div>
                  <button type="button" class="${item.btnClass}" ${item.dataAttr}>${item.btnLabel}</button>
                </div>
              `).join('')}
            </div>
          ` : `
            <div style="padding: 26px 16px; text-align: center; border-radius: 12px; background: rgba(7, 85, 69, 0.04); border: 1px dashed rgba(7, 85, 69, 0.2);">
              <div style="color: #15803d; margin-bottom: 6px;">${icon('check', 22)}</div>
              <div style="font-size: 13px; font-weight: 700;">You're all caught up</div>
              <div style="font-size: 11.5px; color: var(--text-muted); margin-top: 2px;">No pending approvals, overdue invoices, or unbilled jobs right now.</div>
            </div>
          `}
        </div>

        <div class="bento-card">
          <div class="bento-card-header">
            <div>
              <p class="bento-label">Revenue Mix by Division</p>
              <p style="font-size: 12.5px; color: var(--text-muted); margin: 0;">Contribution across Civitas Fix, Care &amp; Property Watch</p>
            </div>
            <button type="button" class="queue-pill-btn" data-goto-tab="financial">12-Mo P&amp;L</button>
          </div>

          <div style="display: flex; align-items: center; justify-content: space-between; gap: 18px; flex-wrap: wrap;">
            <div style="position: relative; width: 132px; height: 132px; flex-shrink: 0;">
              <svg viewBox="0 0 110 110" style="width: 132px; height: 132px; transform: rotate(-90deg);">
                <circle cx="55" cy="55" r="42" fill="none" stroke="rgba(4,61,51,0.08)" stroke-width="14"/>
                <circle cx="55" cy="55" r="42" fill="none" stroke="#075545" stroke-width="14" stroke-dasharray="${fixDash.toFixed(2)} ${donutCirc}" stroke-dashoffset="0"/>
                ${careDash > 0 ? `<circle cx="55" cy="55" r="42" fill="none" stroke="#10b981" stroke-width="14" stroke-dasharray="${careDash.toFixed(2)} ${donutCirc}" stroke-dashoffset="${(-fixDash).toFixed(2)}"/>` : ''}
                ${watchDash > 0 ? `<circle cx="55" cy="55" r="42" fill="none" stroke="#E4693F" stroke-width="14" stroke-dasharray="${watchDash.toFixed(2)} ${donutCirc}" stroke-dashoffset="${(-(fixDash + careDash)).toFixed(2)}"/>` : ''}
              </svg>
              <div style="position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center;">
                <span style="font-size: 10px; font-weight: 700; color: var(--text-muted); text-transform: uppercase;">Gross Margin</span>
                <span style="font-size: 18px; font-weight: 800; color: ${this.darkMode ? '#f4f7f5' : '#043D33'}; font-variant-numeric: tabular-nums;">${grossMarginPct}%</span>
              </div>
            </div>

            <div style="flex: 1; min-width: 180px; display: flex; flex-direction: column; gap: 10px;">
              <div style="display: flex; justify-content: space-between; align-items: center; font-size: 12.5px;">
                <span style="display: inline-flex; align-items: center; gap: 8px; font-weight: 600;"><span style="width: 10px; height: 10px; border-radius: 3px; background: #075545;"></span>Civitas Fix</span>
                <span style="font-weight: 800; font-variant-numeric: tabular-nums;">${currency}${fixRev.toFixed(0)} <span style="color: var(--text-muted); font-weight: 600;">(${fixPct}%)</span></span>
              </div>
              <div style="display: flex; justify-content: space-between; align-items: center; font-size: 12.5px;">
                <span style="display: inline-flex; align-items: center; gap: 8px; font-weight: 600;"><span style="width: 10px; height: 10px; border-radius: 3px; background: #10b981;"></span>Civitas Care</span>
                <span style="font-weight: 800; font-variant-numeric: tabular-nums;">${currency}${careRev.toFixed(0)} <span style="color: var(--text-muted); font-weight: 600;">(${carePct}%)</span></span>
              </div>
              <div style="display: flex; justify-content: space-between; align-items: center; font-size: 12.5px;">
                <span style="display: inline-flex; align-items: center; gap: 8px; font-weight: 600;"><span style="width: 10px; height: 10px; border-radius: 3px; background: #E4693F;"></span>Property Watch</span>
                <span style="font-weight: 800; font-variant-numeric: tabular-nums;">${currency}${watchRev.toFixed(0)} <span style="color: var(--text-muted); font-weight: 600;">(${watchPct}%)</span></span>
              </div>
              <div style="padding-top: 8px; border-top: 1px solid rgba(4,61,51,0.08); display: flex; justify-content: space-between; font-size: 11.5px; color: var(--text-muted);">
                <span>Cash Position</span>
                <strong style="color: #15803d; font-variant-numeric: tabular-nums;">${currency}${cashBal.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Top Row: Money Overview -->
      <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0 0 14px 0; letter-spacing: 0.5px;">
        1. Financial &amp; Cash Flow Overview (${state.settings.reportingYear} YTD)
      </h2>
      <div class="ops-kpi-grid">
        <div class="ops-card ops-kpi-interactive" data-goto-tab="receivables">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 6px;">
            <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0;">Revenue Invoiced</p>
            <span class="kpi-drill-hint">Invoices &rarr;</span>
          </div>
          <div class="kpi-sparkline-row">
            <h3 style="font-size: 22px; font-weight: 800; color: #075545; margin: 0;">${currency}${totalRev.toFixed(2)}</h3>
            ${revSpark}
          </div>
          <p style="font-size: 11px; color: var(--text-muted); margin: 4px 0 0 0;">Before tax, net of credit notes</p>
        </div>

        <div class="ops-card ops-kpi-interactive" data-goto-tab="receivables">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 6px;">
            <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0;">Cash Received</p>
            <span class="kpi-drill-hint">Receipts &rarr;</span>
          </div>
          <div class="kpi-sparkline-row">
            <h3 style="font-size: 22px; font-weight: 800; color: #15803d; margin: 0;">${currency}${cashRec.toFixed(2)}</h3>
            ${cashSpark}
          </div>
          <p style="font-size: 11px; color: var(--text-muted); margin: 4px 0 0 0;">Payments register only</p>
        </div>

        <div class="ops-card ops-kpi-interactive" data-goto-tab="receivables">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 6px;">
            <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0;">Outstanding Receivables</p>
            <span class="kpi-drill-hint">Ageing &rarr;</span>
          </div>
          <h3 style="font-size: 24px; font-weight: 800; color: ${receivables > 0 ? '#b91c1c' : '#1e293b'}; margin: 0;">${currency}${receivables.toFixed(2)}</h3>
          <p style="font-size: 11px; color: var(--text-muted); margin: 4px 0 0 0;">Unpaid invoice balances</p>
        </div>

        <div class="ops-card ops-kpi-interactive" data-goto-tab="expenses">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 6px;">
            <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0;">Operating Expenses</p>
            <span class="kpi-drill-hint">Expenses &rarr;</span>
          </div>
          <h3 style="font-size: 24px; font-weight: 800; color: #1e293b; margin: 0;">${currency}${opex.toFixed(2)}</h3>
          <p style="font-size: 11px; color: var(--text-muted); margin: 4px 0 0 0;">Overhead running costs</p>
        </div>
      </div>

      <!-- Second Row: Margin & Balance Sheet -->
      <div class="ops-kpi-grid">
        <div class="ops-card ops-kpi-interactive" data-goto-tab="financial">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 6px;">
            <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0;">Gross Contribution</p>
            <span class="kpi-drill-hint">P&amp;L &rarr;</span>
          </div>
          <h3 style="font-size: 22px; font-weight: 800; color: #075545; margin: 0;">${currency}${grossContr.toFixed(2)}</h3>
          <p style="font-size: 11px; color: #15803d; margin: 4px 0 0 0; font-weight: 600;">Margin: ${grossMarginPct}% (Min: 35%)</p>
        </div>

        <div class="ops-card ops-kpi-interactive" data-goto-tab="financial">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 6px;">
            <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0;">Operating Profit / (Loss)</p>
            <span class="kpi-drill-hint">Accounts &rarr;</span>
          </div>
          <div class="kpi-sparkline-row">
            <h3 style="font-size: 22px; font-weight: 800; color: ${opProfit >= 0 ? '#15803d' : '#b91c1c'}; margin: 0;">${currency}${opProfit.toFixed(2)}</h3>
            ${profitSpark}
          </div>
          <p style="font-size: 11px; color: var(--text-muted); margin: 4px 0 0 0;">After depreciation, before tax</p>
        </div>

        <div class="ops-card ops-kpi-interactive" data-goto-tab="financial">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 6px;">
            <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0;">Available Cash Balance</p>
            <span class="kpi-drill-hint">Cash Flow &rarr;</span>
          </div>
          <div class="kpi-sparkline-row">
            <h3 style="font-size: 22px; font-weight: 800; color: #075545; margin: 0;">${currency}${cashBal.toFixed(2)}</h3>
            ${cashBalSpark}
          </div>
          <p style="font-size: 11px; color: var(--text-muted); margin: 4px 0 0 0;">Reserve threshold: ${currency}${state.settings.minimumCashReserve}</p>
        </div>

        <div class="ops-card ops-kpi-interactive" data-goto-tab="financial">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 6px;">
            <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0;">Working Capital</p>
            <span class="kpi-drill-hint">Balance Sheet &rarr;</span>
          </div>
          <h3 style="font-size: 22px; font-weight: 800; color: #075545; margin: 0;">${currency}${workingCap.toFixed(2)}</h3>
          <p style="font-size: 11px; color: var(--text-muted); margin: 4px 0 0 0;">Cash + Receivables &minus; Payables</p>
        </div>
      </div>

      <!-- Third Row: Activity & Service Delivery -->
      <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 24px 0 14px 0; letter-spacing: 0.5px;">
        2. Sales &amp; Operations Activity
      </h2>
      <div class="ops-kpi-grid">
        <div class="ops-card ops-kpi-interactive" data-goto-tab="sales">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 6px;">
            <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0;">Active Customers</p>
            <span class="kpi-drill-hint">Clients &rarr;</span>
          </div>
          <h3 style="font-size: 22px; font-weight: 800; color: #1e293b; margin: 0;">${activeCust}</h3>
          <p style="font-size: 11px; color: var(--text-muted); margin: 4px 0 0 0;">Total registered: ${newCust}</p>
        </div>

        <div class="ops-card ops-kpi-interactive" data-goto-tab="sales">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 6px;">
            <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0;">Enquiries Received</p>
            <span class="kpi-drill-hint">Pipeline &rarr;</span>
          </div>
          <h3 style="font-size: 22px; font-weight: 800; color: #1e293b; margin: 0;">${enqCount}</h3>
          <p style="font-size: 11px; color: var(--text-muted); margin: 4px 0 0 0;">Pipeline opportunities</p>
        </div>

        <div class="ops-card ops-kpi-interactive" data-goto-tab="sales">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 6px;">
            <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0;">Open Quotations Value</p>
            <span class="kpi-drill-hint">Quotes &rarr;</span>
          </div>
          <h3 style="font-size: 22px; font-weight: 800; color: #E4693F; margin: 0;">${currency}${openQuoteVal.toFixed(2)}</h3>
          <p style="font-size: 11px; color: var(--text-muted); margin: 4px 0 0 0;">Status: Sent; awaiting decision</p>
        </div>

        <div class="ops-card ops-kpi-interactive" data-goto-tab="operations">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 6px;">
            <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0;">Jobs (Done / Overdue)</p>
            <span class="kpi-drill-hint">Dispatch &rarr;</span>
          </div>
          <h3 style="font-size: 22px; font-weight: 800; color: #1e293b; margin: 0;">${jobsCompleted} / <span style="color: ${jobsOverdue > 0 ? '#b91c1c' : '#15803d'}">${jobsOverdue}</span></h3>
          <p style="font-size: 11px; color: var(--text-muted); margin: 4px 0 0 0;">Contractor Person-Days: ${contractorDays}</p>
        </div>
      </div>

      <!-- Action Panel: What Management Should Pay Attention To -->
      <div style="margin-top: 32px;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
          <div>
            <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0; letter-spacing: 0.5px;">
              What Management Should Pay Attention To
            </h2>
            <p style="font-size: 12px; color: var(--text-muted); margin: 2px 0 0 0;">
              Executive decision-making panel. Rule-based exceptions with exact evidence and next actions.
            </p>
          </div>
          <span class="ops-badge ${evaluation.itemsNeedingAttention > 0 ? 'badge-attention' : 'badge-ok'}" style="font-size: 12px; padding: 6px 12px;">
            ${evaluation.itemsNeedingAttention} Attention Item(s)
          </span>
        </div>

        <div class="ops-table-container">
          <table class="ops-table">
            <thead>
              <tr>
                <th style="width: 20%;">Alert Category</th>
                <th style="width: 10%;">Status</th>
                <th style="width: 25%;">What Happened &amp; Evidence</th>
                <th style="width: 25%;">Why It Matters</th>
                <th style="width: 20%;">Practical Next Action</th>
              </tr>
            </thead>
            <tbody>
              ${alertRowsHtml}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ==========================================
  // TAB 2: FINANCIAL PERFORMANCE & P&L
  // ==========================================
  private renderFinancialTab(
    state: OpsDatabaseState,
    mgmt: ReturnType<typeof opsStore.getManagementAccounts>,
    currency: string
  ): string {
    const monthHeaders = mgmt.months.map(m => `<th style="text-align: right;">${m.monthLabel}</th>`).join('');

    const renderMetricRow = (label: string, getter: (m: typeof mgmt.months[0]) => number, isBold = false, isAccent = false) => {
      const cells = mgmt.months.map(m => `<td style="text-align: right; ${isBold ? 'font-weight: 700;' : ''}">${currency}${roundMoney(getter(m)).toFixed(2)}</td>`).join('');
      const total = mgmt.months.reduce((s, m) => s + getter(m), 0);
      return `
        <tr style="${isAccent ? 'background: var(--civ-surface-warm);' : ''}">
          <td style="${isBold ? 'font-weight: 700; color: var(--civ-brand-text);' : 'color: var(--civ-ink-secondary);'}">${label}</td>
          ${cells}
          <td style="text-align: right; font-weight: 800; color: var(--civ-brand-text);">${currency}${roundMoney(total).toFixed(2)}</td>
        </tr>
      `;
    };

    return `
      <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; margin-bottom: 16px;">
        <div>
          <h2 style="font-size: 18px; font-weight: 800; color: var(--civ-brand-text); margin: 0;">12-Month Management Accounts (${state.settings.reportingYear})</h2>
          <p style="font-size: 12px; color: var(--text-muted); margin: 2px 0 0 0;">
            Reconciled from operational sub-ledgers (Invoices, Receipts, Assignments, Expenses, and Assets).
          </p>
        </div>
        <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
          <div style="display: flex; align-items: center; gap: 8px; background: var(--civ-surface-subtle); border: 1px solid var(--civ-border-strong); padding: 6px 12px; border-radius: 6px; font-size: 11px;">
            <span style="font-weight: 700; color: var(--civ-brand-text);">GRA Tax Configuration:</span>
            <span>Apply Tax: <strong>${state.settings.applyTax}</strong> (${Math.round((state.settings.taxRate || 0) * 100)}%)</span>
          </div>
          <button id="btnExportMgmtCsv" class="btn-brand-outline" style="font-size: 12px; padding: 6px 12px; font-weight: 700;">
            ${icon('download', 13)} Export 12-Month Accounts (CSV)
          </button>
        </div>
      </div>

      <div style="background: var(--civ-surface-subtle); border: 1px solid var(--civ-border-strong); border-left: 4px solid #075545; padding: 10px 14px; border-radius: 6px; margin-bottom: 18px; font-size: 11px; color: var(--civ-ink-secondary);">
        <strong>Accounting Basis &amp; Scope Disclosure:</strong> Revenue is recognized on an accrual basis from issued Tax Invoices net of credit notes (Quotations are never recognized as revenue). Cash Flow is tracked strictly on a cash basis by payment date. These statements represent <em>Transaction-Reconciled Operational Management Accounts</em>; statutory year-end IFRS financial statements and GRA tax filings (VAT/NHIL/GETFund/Withholding Tax) should be reviewed by a Chartered Accountant (ICAG).
      </div>

      <div class="ops-table-container" style="margin-bottom: 24px;">
        <table class="ops-table">
          <thead>
            <tr>
              <th style="text-align: left; min-width: 240px;">Item (${currency})</th>
              ${monthHeaders}
              <th style="text-align: right; min-width: 100px;">Year Total</th>
            </tr>
          </thead>
          <tbody>
            <tr style="background: var(--civ-surface-tint);"><td colspan="14" style="font-weight: 800; color: var(--civ-brand-text);">REVENUE (Invoiced, before tax, net of credit notes)</td></tr>
            ${renderMetricRow('Civitas Fix', m => m.revCivitasFix)}
            ${renderMetricRow('Civitas Care', m => m.revCivitasCare)}
            ${renderMetricRow('Civitas Property Watch', m => m.revCivitasWatch)}
            ${renderMetricRow('Total Revenue', m => m.totalRevenue, true, true)}

            <tr style="background: var(--civ-surface-tint);"><td colspan="14" style="font-weight: 800; color: var(--civ-brand-text);">DIRECT COSTS</td></tr>
            ${renderMetricRow('Field labour (paid assignments)', m => m.directLabour)}
            ${renderMetricRow('Direct materials', m => m.directMaterials)}
            ${renderMetricRow('Direct transport', m => m.directTransport)}
            ${renderMetricRow('Total Direct Costs', m => m.totalDirectCosts, true, true)}

            <tr style="background: var(--civ-surface-tint);">
              <td style="font-weight: 800; color: var(--civ-brand-text);">GROSS CONTRIBUTION</td>
              ${mgmt.months.map(m => `<td style="text-align: right; font-weight: 800; color: var(--civ-brand-text);">${currency}${m.grossContribution.toFixed(2)}</td>`).join('')}
              <td style="text-align: right; font-weight: 800; color: var(--civ-brand-text);">${currency}${mgmt.yearTotal.grossContribution.toFixed(2)}</td>
            </tr>

            <tr style="background: var(--civ-surface-tint);"><td colspan="14" style="font-weight: 800; color: var(--civ-brand-text);">OPERATING EXPENSES (Opex)</td></tr>
            ${renderMetricRow('Marketing & Acquisition', m => m.opexMarketing)}
            ${renderMetricRow('Workforce Training & Safety', m => m.opexTraining)}
            ${renderMetricRow('Regulatory Compliance', m => m.opexCompliance)}
            ${renderMetricRow('Digital Operations', m => m.opexDigital)}
            ${renderMetricRow('Branding & Materials', m => m.opexBranding)}
            ${renderMetricRow('Administration & Communication', m => m.opexAdmin)}
            ${renderMetricRow('Insurance', m => m.opexInsurance)}
            ${renderMetricRow('Professional Fees', m => m.opexProfessionalFees)}
            ${renderMetricRow('Salaries & Employer Pension', m => m.opexSalaries)}
            ${renderMetricRow('Other Operating Expenses', m => m.opexOther)}
            ${renderMetricRow('Total Operating Expenses', m => m.totalOpex, true, true)}

            <tr style="background: var(--civ-surface-warm);">
              <td style="font-weight: 700; color: var(--civ-ink);">EBITDA</td>
              ${mgmt.months.map(m => `<td style="text-align: right; font-weight: 700;">${currency}${m.ebitda.toFixed(2)}</td>`).join('')}
              <td style="text-align: right; font-weight: 800; color: var(--civ-brand-text);">${currency}${mgmt.yearTotal.ebitda.toFixed(2)}</td>
            </tr>
            ${renderMetricRow('Straight-line Depreciation', m => m.depreciation)}
            <tr style="background: var(--civ-surface-tint);">
              <td style="font-weight: 800; color: var(--civ-ink);">OPERATING PROFIT / (LOSS)</td>
              ${mgmt.months.map(m => `<td style="text-align: right; font-weight: 800; color: ${m.operatingProfit >= 0 ? '#15803d' : '#dc2626'};">${currency}${m.operatingProfit.toFixed(2)}</td>`).join('')}
              <td style="text-align: right; font-weight: 800; color: ${mgmt.yearTotal.operatingProfit >= 0 ? '#15803d' : '#dc2626'};">${currency}${mgmt.yearTotal.operatingProfit.toFixed(2)}</td>
            </tr>

            <tr style="background: var(--civ-surface-tint);"><td colspan="14" style="font-weight: 800; color: var(--civ-brand-text);">CASH FLOW (By payment date — Operating &amp; Financing)</td></tr>
            <tr>
              <td style="color: var(--civ-ink-muted);">Opening Cash Balance</td>
              ${mgmt.months.map(m => `<td style="text-align: right; color: var(--civ-ink-muted);">${currency}${m.openingCash.toFixed(2)}</td>`).join('')}
              <td style="text-align: right; color: var(--civ-ink-muted);">-</td>
            </tr>
            ${renderMetricRow('Cash Received from Customers', m => m.cashReceivedCustomers)}
            ${renderMetricRow('Cash Paid: Expenses (Opex & Direct)', m => m.cashPaidOpexDirect)}
            ${renderMetricRow('Cash Paid: Capex Equipment', m => m.cashPaidCapex)}
            ${renderMetricRow('Cash Paid: Field Professionals', m => m.cashPaidLabour)}
            ${renderMetricRow('Financing In: Founder Capital Introduced', m => m.founderCapitalIn)}
            ${renderMetricRow('Financing In: Grants (NEIP & Donor Grants)', m => m.grantsReceived)}
            ${renderMetricRow('Financing In: Loan Drawdowns (Debt)', m => m.loansReceived)}
            ${renderMetricRow('Total Capital, Grants & Loans Received', m => m.fundingReceived, true, true)}
            ${renderMetricRow('Financing Out: Founder Drawings (Contra-Equity)', m => m.founderDrawingsOut)}
            ${renderMetricRow('Financing Out: Loan Principal Repayments', m => m.loanPrincipalRepaid)}
            <tr style="background: var(--civ-surface-warm);">
              <td style="font-weight: 700;">Net Cash Movement</td>
              ${mgmt.months.map(m => `<td style="text-align: right; font-weight: 700; color: ${m.netCashMovement >= 0 ? '#15803d' : '#dc2626'};">${currency}${m.netCashMovement.toFixed(2)}</td>`).join('')}
              <td style="text-align: right; font-weight: 800; color: var(--civ-brand-text);">${currency}${mgmt.yearTotal.netCashMovement.toFixed(2)}</td>
            </tr>
            <tr style="background: var(--civ-surface-tint);">
              <td style="font-weight: 800; color: var(--civ-brand-text);">CLOSING CASH BALANCE</td>
              ${mgmt.months.map(m => `<td style="text-align: right; font-weight: 800; color: var(--civ-brand-text);">${currency}${m.closingCash.toFixed(2)}</td>`).join('')}
              <td style="text-align: right; font-weight: 800; color: var(--civ-brand-text);">${currency}${mgmt.yearTotal.closingCash.toFixed(2)}</td>
            </tr>

            <tr style="background: var(--civ-surface-tint);"><td colspan="14" style="font-weight: 800; color: var(--civ-brand-text);">BALANCE SHEET &amp; CAPITAL STRUCTURE (End of month)</td></tr>
            <tr>
              <td style="color: var(--civ-ink-muted);">Receivables (Unpaid Invoices)</td>
              ${mgmt.months.map(m => `<td style="text-align: right;">${currency}${m.receivables.toFixed(2)}</td>`).join('')}
              <td style="text-align: right; font-weight: 700;">${currency}${mgmt.yearTotal.receivables.toFixed(2)}</td>
            </tr>
            <tr>
              <td style="color: var(--civ-ink-muted);">Payables (Unpaid Costs &amp; Labour)</td>
              ${mgmt.months.map(m => `<td style="text-align: right;">${currency}${m.payables.toFixed(2)}</td>`).join('')}
              <td style="text-align: right; font-weight: 700;">${currency}${mgmt.yearTotal.payables.toFixed(2)}</td>
            </tr>
            <tr style="background: var(--civ-surface-warm);">
              <td style="font-weight: 800; color: var(--civ-brand-text);">WORKING CAPITAL</td>
              ${mgmt.months.map(m => `<td style="text-align: right; font-weight: 800; color: var(--civ-brand-text);">${currency}${m.workingCapital.toFixed(2)}</td>`).join('')}
              <td style="text-align: right; font-weight: 800; color: var(--civ-brand-text);">${currency}${mgmt.yearTotal.workingCapital.toFixed(2)}</td>
            </tr>
            <tr>
              <td style="color: #ea580c; font-weight: 600;">Loans Payable (Debt Liability)</td>
              ${mgmt.months.map(m => `<td style="text-align: right; color: #ea580c;">${currency}${m.loansPayable.toFixed(2)}</td>`).join('')}
              <td style="text-align: right; font-weight: 700; color: #ea580c;">${currency}${mgmt.yearTotal.loansPayable.toFixed(2)}</td>
            </tr>
            <tr>
              <td style="color: #3b82f6; font-weight: 600;">Ring-Fenced Grant Reserve</td>
              ${mgmt.months.map(m => `<td style="text-align: right; color: #3b82f6;">${currency}${m.grantCapitalReserve.toFixed(2)}</td>`).join('')}
              <td style="text-align: right; font-weight: 700; color: #3b82f6;">${currency}${mgmt.yearTotal.grantCapitalReserve.toFixed(2)}</td>
            </tr>
            <tr style="background: var(--civ-surface-tint);">
              <td style="font-weight: 800; color: var(--civ-brand-text);">NET FOUNDER EQUITY (Capital &minus; Drawings + Retained Profit)</td>
              ${mgmt.months.map(m => `<td style="text-align: right; font-weight: 800; color: var(--civ-brand-text);">${currency}${m.netFounderEquity.toFixed(2)}</td>`).join('')}
              <td style="text-align: right; font-weight: 800; color: #075545;">${currency}${mgmt.yearTotal.netFounderEquity.toFixed(2)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    `;
  }

  // ==========================================
  // TAB 3: RECEIVABLES & INVOICES
  // ==========================================
  private renderReceivablesTab(state: OpsDatabaseState, currency: string): string {
    const invoices = state.invoices;
    const payments = state.payments;

    // Ageing summary
    const current = invoices.filter(i => i.ageingBucket === 'Current').reduce((s, i) => s + (i.balance || 0), 0);
    const b30 = invoices.filter(i => i.ageingBucket === '1-30 days').reduce((s, i) => s + (i.balance || 0), 0);
    const b60 = invoices.filter(i => i.ageingBucket === '31-60 days').reduce((s, i) => s + (i.balance || 0), 0);
    const b90 = invoices.filter(i => i.ageingBucket === '61-90 days').reduce((s, i) => s + (i.balance || 0), 0);
    const over90 = invoices.filter(i => i.ageingBucket === 'Over 90 days').reduce((s, i) => s + (i.balance || 0), 0);
    const totalRec = current + b30 + b60 + b90 + over90;

    const invoiceRowsHtml = invoices.map(i => `
      <tr>
        <td style="font-weight: 700; color: #075545;">${i.invoiceNo}</td>
        <td>${i.customerName}</td>
        <td>${i.invoiceDate}</td>
        <td>${i.dueDate}</td>
        <td style="text-align: right;">${currency}${roundMoney(i.amountBeforeTax).toFixed(2)}</td>
        <td style="text-align: right; color: #15803d;">${currency}${roundMoney(i.paymentsReceived || 0).toFixed(2)}</td>
        <td style="text-align: right; font-weight: 700; color: ${(i.balance || 0) > 0 ? '#b91c1c' : '#15803d'};">
          ${currency}${roundMoney(i.balance || 0).toFixed(2)}
        </td>
        <td>
          <span class="ops-badge ${(i.balance || 0) <= 0.005 ? 'badge-ok' : 'badge-attention'}">
            ${i.status}
          </span>
        </td>
        <td>${i.ageingBucket}</td>
        <td style="white-space: nowrap;">
          ${i.cancelled !== 'Yes' && opsStore.canCurrentUser('MANAGE_INVOICES_PAYMENTS') ? `
            <button class="btn-brand-outline btn-edit-inv" data-id="${i.invoiceNo}" style="padding: 3px 8px; font-size: 11px; color: #1d4ed8; border-color: rgba(29, 78, 216, 0.35); margin-right: 4px;" title="Edit invoice, issue Credit Note, or void">
              Edit / Credit
            </button>
          ` : ''}
          <button class="btn-brand-outline btn-print-inv" data-id="${i.invoiceNo}" style="padding: 3px 8px; font-size: 11px;">
            Print / PDF
          </button>
          <button class="btn-brand-outline btn-whatsapp-inv" data-id="${i.invoiceNo}" style="padding: 3px 8px; font-size: 11px; color: #16a34a; border-color: rgba(22, 163, 74, 0.4); margin-left: 4px;" title="Send invoice to client via WhatsApp">
            WhatsApp
          </button>
        </td>
      </tr>
    `).join('');

    const paymentRowsHtml = payments.map(p => `
      <tr>
        <td style="font-weight: 700;">${p.paymentId}</td>
        <td>${p.paymentDate}</td>
        <td style="font-weight: 600; color: #075545;">${p.invoiceNo}</td>
        <td>${p.customerName || 'N/A'}</td>
        <td style="text-align: right; font-weight: 700; color: #15803d;">
          ${currency}${roundMoney(p.amount).toFixed(2)}
          ${p.whtDeductedAmount && p.whtDeductedAmount > 0 ? `<div style="font-size: 10px; color: #b45309; font-weight: 600;">Net Cash: ${currency}${roundMoney(p.amount - p.whtDeductedAmount).toFixed(2)} (WHT: ${currency}${roundMoney(p.whtDeductedAmount).toFixed(2)})</div>` : ''}
        </td>
        <td>${p.method}</td>
        <td style="font-family: monospace;">
          ${p.reference || 'N/A'}
          ${p.whtCertificateRef ? `<span class="ops-badge badge-pending" style="margin-left: 4px; font-size: 9px;">GRA WHT: ${p.whtCertificateRef}</span>` : ''}
        </td>
        <td style="white-space: nowrap;">
          <span class="ops-badge ${p.reconciliationStatus === 'Reconciled' ? 'badge-ok' : 'badge-pending'}">
            ${p.reconciliationStatus}
          </span>
          <button class="btn-brand-outline btn-toggle-pay-recon" data-id="${p.paymentId}" style="padding: 2px 6px; font-size: 10px; margin-left: 4px;" title="Toggle reconciliation status">
            ${p.reconciliationStatus === 'Reconciled' ? 'Mark Unreconciled' : 'Reconcile'}
          </button>
          <button class="btn-brand-outline btn-print-receipt" data-id="${p.paymentId}" style="padding: 2px 8px; font-size: 10px; margin-left: 4px;">
            Print Receipt
          </button>
        </td>
      </tr>
    `).join('');

    return `
      <!-- Ageing Cards -->
      <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0 0 14px 0;">
        Receivables Ageing Breakdown
      </h2>
      <div class="ops-kpi-grid">
        <div class="ops-card">
          <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0 0 4px 0;">Current (Not Due)</p>
          <h3 style="font-size: 20px; font-weight: 800; color: #075545; margin: 0;">${currency}${current.toFixed(2)}</h3>
        </div>
        <div class="ops-card">
          <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0 0 4px 0;">1 - 30 Days Overdue</p>
          <h3 style="font-size: 20px; font-weight: 800; color: #d97706; margin: 0;">${currency}${b30.toFixed(2)}</h3>
        </div>
        <div class="ops-card">
          <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0 0 4px 0;">31 - 60 Days Overdue</p>
          <h3 style="font-size: 20px; font-weight: 800; color: #b91c1c; margin: 0;">${currency}${b60.toFixed(2)}</h3>
        </div>
        <div class="ops-card">
          <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0 0 4px 0;">61 - 90+ Days Overdue</p>
          <h3 style="font-size: 20px; font-weight: 800; color: #7f1d1d; margin: 0;">${currency}${(b90 + over90).toFixed(2)}</h3>
        </div>
      </div>

      <!-- Visual Receivables Ageing Composition Bar -->
      <div class="composition-card">
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 12px;">
          <span style="font-weight: 800; text-transform: uppercase; font-size: 11px; letter-spacing: 0.05em; color: #075545;">Receivables Ageing Composition</span>
          <span style="color: var(--text-muted); font-weight: 700;">Total Open Receivables: <strong style="color: ${totalRec > 0 ? '#b91c1c' : '#15803d'};">${currency}${totalRec.toFixed(2)}</strong></span>
        </div>
        <div class="composition-bar-track">
          ${totalRec > 0 ? `
            <div class="composition-seg" style="width: ${Math.round((current / totalRec) * 100)}%; background: #075545;" title="Current: ${currency}${current.toFixed(2)}"></div>
            <div class="composition-seg" style="width: ${Math.round((b30 / totalRec) * 100)}%; background: #d97706;" title="1-30 Days: ${currency}${b30.toFixed(2)}"></div>
            <div class="composition-seg" style="width: ${Math.round((b60 / totalRec) * 100)}%; background: #dc2626;" title="31-60 Days: ${currency}${b60.toFixed(2)}"></div>
            <div class="composition-seg" style="width: ${Math.round(((b90 + over90) / totalRec) * 100)}%; background: #7f1d1d;" title="61-90+ Days: ${currency}${(b90 + over90).toFixed(2)}"></div>
          ` : `<div class="composition-seg" style="width: 100%; background: #10b981;"></div>`}
        </div>
        <div style="display: flex; gap: 16px; flex-wrap: wrap; font-size: 11px; color: var(--text-muted);">
          <span><strong style="color:#075545;">Current:</strong> ${totalRec > 0 ? Math.round((current / totalRec) * 100) : 100}%</span>
          <span><strong style="color:#d97706;">1–30d:</strong> ${totalRec > 0 ? Math.round((b30 / totalRec) * 100) : 0}%</span>
          <span><strong style="color:#dc2626;">31–60d:</strong> ${totalRec > 0 ? Math.round((b60 / totalRec) * 100) : 0}%</span>
          <span><strong style="color:#7f1d1d;">61–90+d:</strong> ${totalRec > 0 ? Math.round(((b90 + over90) / totalRec) * 100) : 0}%</span>
        </div>
      </div>

      <!-- Invoices Register -->
      <div style="display: flex; justify-content: space-between; align-items: center; margin: 24px 0 12px 0;">
        <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0;">
          Invoices &amp; Receivables Register
        </h2>
        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
          <button id="btnExportInvoicesCsv" class="btn-brand-outline" style="font-size: 11px; padding: 6px 10px;">${icon('download', 12)} Export CSV</button>
          <button id="btnRunRetainerBilling" class="btn-brand-outline" style="border-color: #1d4ed8; color: #1d4ed8; font-weight: 700;" title="Auto-generate monthly recurring jobs, inspections &amp; invoices for active Civitas Care &amp; Property Watch retainers">${icon('spark', 13)} Run Retainer Billing</button>
          <button id="btnUploadInvoiceQuick" class="btn-brand-outline" style="border-color: #075545; color: #075545; font-weight: 700;">${icon('upload', 13)} Upload Invoice</button>
          <button id="btnNewInvoice" class="btn-brand-primary">+ Create Invoice</button>
        </div>
      </div>
      <div class="ops-table-container" style="margin-bottom: 32px;">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Invoice No</th>
              <th>Customer</th>
              <th>Date</th>
              <th>Due Date</th>
              <th style="text-align: right;">Amount</th>
              <th style="text-align: right;">Paid</th>
              <th style="text-align: right;">Balance</th>
              <th>Status</th>
              <th>Ageing</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${invoiceRowsHtml || this.renderEmptyStateRow(10, 'invoices', 'No tax invoices issued yet', 'Create an invoice directly or upload a document to post automatically.')}
          </tbody>
        </table>
      </div>

      <!-- Payments Register -->
      <div style="display: flex; justify-content: space-between; align-items: center; margin: 24px 0 12px 0;">
        <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0;">
          Payments &amp; Cash Received Register (Cash &ne; Revenue)
        </h2>
        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
          <button id="btnExportPaymentsCsv" class="btn-brand-outline" style="font-size: 11px; padding: 6px 10px;">${icon('download', 12)} Export Receipts &amp; WHT (CSV)</button>
          <button id="btnUploadReceiptQuick" class="btn-brand-outline" style="border-color: #075545; color: #075545; font-weight: 700;">${icon('upload', 13)} Upload Receipt</button>
          <button id="btnNewPayment" class="btn-brand-primary">+ Record Payment</button>
        </div>
      </div>
      <div class="ops-table-container">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Payment ID</th>
              <th>Date</th>
              <th>Invoice No</th>
              <th>Customer</th>
              <th style="text-align: right;">Amount</th>
              <th>Method</th>
              <th>Reference</th>
              <th>Recon Status</th>
            </tr>
          </thead>
          <tbody>
            ${paymentRowsHtml || this.renderEmptyStateRow(8, 'capital', 'No cash receipts recorded yet', 'Record a Mobile Money, Bank, or Cash payment against an open invoice.')}
          </tbody>
        </table>
      </div>
    `;
  }

  // ==========================================
  // TAB 4: SALES PIPELINE & CUSTOMERS
  // ==========================================
  private renderSalesTab(state: OpsDatabaseState, currency: string): string {
    const custRowsHtml = state.customers.map(c => {
      const initials = c.customerName.split(' ').filter(Boolean).slice(0, 2).map(n => n[0]).join('').toUpperCase() || 'CL';
      return `
      <tr class="customer-row-clickable" data-customer-id="${c.customerId}">
        <td style="font-weight: 700; color: #075545; font-family: monospace;">${c.customerId}</td>
        <td>
          <div style="display: flex; align-items: center; gap: 9px;">
            <span class="civ-table-avatar">${this.escapeHtml(initials)}</span>
            <div>
              <div style="font-weight: 700;">${this.escapeHtml(c.customerName)}</div>
              ${c.email ? `<div style="font-size: 10.5px; color: var(--text-muted);">${this.escapeHtml(c.email)}</div>` : ''}
            </div>
          </div>
        </td>
        <td>${c.category}</td>
        <td>${this.escapeHtml(c.phone)}</td>
        <td>${c.area}</td>
        <td>${c.leadSource}</td>
        <td style="text-align: right; font-weight: 600;">${currency}${roundMoney(c.totalBilled || 0).toFixed(2)}</td>
        <td style="text-align: right; color: ${(c.outstanding || 0) > 0 ? '#b91c1c' : '#15803d'}; font-weight: 700;">
          ${currency}${roundMoney(c.outstanding || 0).toFixed(2)}
        </td>
        <td style="white-space: nowrap;">
          <span class="ops-badge ${c.status === 'Active' ? 'badge-ok' : c.status === 'Closed' ? 'badge-attention' : 'badge-pending'}">
            ${c.status}
          </span>
          <button class="btn-brand-outline btn-inspect-cust" data-id="${c.customerId}" style="padding: 2px 8px; font-size: 10px; margin-left: 6px; color: #075545;">
            360°
          </button>
          ${opsStore.canCurrentUser('MANAGE_CUSTOMERS_QUOTES') ? `
            <button class="btn-brand-outline btn-edit-cust" data-id="${c.customerId}" style="padding: 2px 7px; font-size: 10px; margin-left: 4px;">
              Edit
            </button>
          ` : ''}
        </td>
      </tr>
    `;
    }).join('');

    const enqRowsHtml = state.enquiries.map(e => `
      <tr>
        <td style="font-weight: 700;">${e.enquiryId}</td>
        <td>${e.enquiryDate}</td>
        <td style="font-weight: 600;">${e.contactName}</td>
        <td>${e.phone}</td>
        <td>${e.area}</td>
        <td>${e.leadSource}</td>
        <td>${e.serviceInterest || 'N/A'}</td>
        <td><span class="ops-badge ${e.stage === 'Accepted' ? 'badge-ok' : e.stage === 'Declined' ? 'badge-attention' : 'badge-pending'}">${e.stage}</span></td>
        <td style="white-space: nowrap;">
          ${e.quoteId ? `<span style="font-weight: 700; color: #075545;">${e.quoteId}</span>` : `
            <button class="btn-brand-outline btn-convert-enq-quote" data-id="${e.enquiryId}" style="padding: 2px 8px; font-size: 10px; color: #075545; border-color: #075545;">
              &rarr; Create Quote
            </button>
          `}
        </td>
      </tr>
    `).join('');

    const quoteRowsHtml = state.quotes.map(q => `
      <tr>
        <td style="font-weight: 700; color: #075545;">${q.quoteId}</td>
        <td>${q.quoteDate}</td>
        <td style="font-weight: 600;">${q.customerName}</td>
        <td style="text-align: right;">${currency}${roundMoney(q.subtotal || 0).toFixed(2)}</td>
        <td style="text-align: right; color: #15803d;">${currency}${roundMoney(q.discountAmount || 0).toFixed(2)}</td>
        <td style="text-align: right; font-weight: 700; color: #075545;">${currency}${roundMoney(q.netOfDiscount || 0).toFixed(2)}</td>
        <td style="text-align: center; font-weight: 600;">${q.marginPct ? Math.round(q.marginPct * 100) : 0}%</td>
        <td><span class="ops-badge ${q.status === 'Accepted' ? 'badge-ok' : q.status === 'Declined' ? 'badge-attention' : 'badge-pending'}">${q.status}</span></td>
        <td style="white-space: nowrap;">
          ${q.status === 'Sent' || q.status === 'Draft' ? `
            <button class="btn-brand-primary btn-approve-quote-job" data-id="${q.quoteId}" style="padding: 3px 8px; font-size: 10px; margin-right: 4px;">
              ✓ Approve &amp; Book Job
            </button>
          ` : ''}
          <button class="btn-brand-outline btn-print-quote" data-id="${q.quoteId}" style="padding: 3px 8px; font-size: 11px;">
            Print / PDF
          </button>
          <button class="btn-brand-outline btn-whatsapp-quote" data-id="${q.quoteId}" style="padding: 3px 8px; font-size: 11px; color: #16a34a; border-color: rgba(22, 163, 74, 0.4); margin-left: 4px;" title="Send quotation to client via WhatsApp">
            WhatsApp
          </button>
        </td>
      </tr>
    `).join('');

    return `
      <!-- Customers Section -->
      <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 12px;">
        <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0;">
          Customer Register (One row per client)
        </h2>
        <div style="display: flex; gap: 8px;">
          <button id="btnNewProperty" class="btn-brand-outline" style="border-color: #075545; color: #075545; font-weight: 700;">+ Add Property</button>
          <button id="btnNewCustomer" class="btn-brand-primary">+ Add New Customer</button>
        </div>
      </div>
      <div class="ops-table-container" style="margin-bottom: 32px;">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Customer ID</th>
              <th>Customer Name</th>
              <th>Category</th>
              <th>Phone</th>
              <th>Area</th>
              <th>Lead Source</th>
              <th style="text-align: right;">Total Billed</th>
              <th style="text-align: right;">Outstanding</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${custRowsHtml || this.renderEmptyStateRow(9, 'clients', 'No clients registered yet', 'Add your first homeowner, landlord, or corporate client to begin.')}
          </tbody>
        </table>
      </div>

      <!-- Enquiries Section -->
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
        <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0;">
          Sales Pipeline: Enquiries
        </h2>
        <button id="btnNewEnquiry" class="btn-brand-primary">+ Log Enquiry</button>
      </div>
      <div class="ops-table-container" style="margin-bottom: 32px;">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Enquiry ID</th>
              <th>Date</th>
              <th>Contact Name</th>
              <th>Phone</th>
              <th>Area</th>
              <th>Source</th>
              <th>Interest</th>
              <th>Stage</th>
              <th>Quote</th>
            </tr>
          </thead>
          <tbody>
            ${enqRowsHtml || '<tr><td colspan="9" style="text-align: center; color: #64748b;">No enquiries logged yet.</td></tr>'}
          </tbody>
        </table>
      </div>

      <!-- Quotations Section -->
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
        <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0;">
          Quotations Register
        </h2>
        <button id="btnNewQuote" class="btn-brand-primary">+ Create Quotation</button>
      </div>
      <div class="ops-table-container">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Quote ID</th>
              <th>Date</th>
              <th>Customer</th>
              <th style="text-align: right;">Subtotal</th>
              <th style="text-align: right;">Discount</th>
              <th style="text-align: right;">Total Net</th>
              <th style="text-align: center;">Margin %</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${quoteRowsHtml || '<tr><td colspan="9" style="text-align: center; color: #64748b;">No quotations created yet.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  }

  // ==========================================
  // TAB 5: SERVICE OPERATIONS & JOBS
  // ==========================================
  private renderOperationsTab(state: OpsDatabaseState, currency: string): string {
    const jobRowsHtml = state.jobs.map(j => `
      <tr>
        <td style="font-weight: 700; color: #075545;">${j.jobId}</td>
        <td>${j.customerName}</td>
        <td style="font-size: 12px;">${j.description || 'Job service'}</td>
        <td>${j.scheduledDate || 'TBD'}</td>
        <td>${j.effectiveDueDate || 'TBD'}</td>
        <td><span class="ops-badge ${['Accepted by customer', 'Closed', 'Paid', 'Invoiced'].includes(j.status) ? 'badge-ok' : j.status === 'Cancelled' ? 'badge-attention' : 'badge-pending'}">${j.status}</span></td>
        <td style="text-align: right;">${currency}${roundMoney(j.quotedAmount || 0).toFixed(2)}</td>
        <td style="text-align: right; color: #64748b;">${currency}${roundMoney(j.actualDirectCost || 0).toFixed(2)}</td>
        <td style="text-align: right; font-weight: 700; color: ${(j.jobContribution || 0) >= 0 ? '#15803d' : '#b91c1c'};">
          ${j.jobContribution != null ? `${currency}${roundMoney(j.jobContribution).toFixed(2)}` : '-'}
        </td>
        <td style="white-space: nowrap;">
          ${j.overdueFlag ? `<span class="ops-badge badge-attention">Overdue</span>` : ''}
          ${opsStore.canCurrentUser('MANAGE_JOBS_ASSIGNMENTS') ? `
            <button class="btn-brand-outline btn-edit-job" data-id="${j.jobId}" style="padding: 2px 7px; font-size: 10px; margin-right: 4px;">
              Edit
            </button>
          ` : ''}
          ${!['Invoiced', 'Paid', 'Closed', 'Cancelled'].includes(j.status) ? `
            <button class="btn-brand-primary btn-complete-job-invoice" data-id="${j.jobId}" style="padding: 2px 8px; font-size: 10px;">
              ✓ Complete &amp; Invoice
            </button>
          ` : `<span style="font-size: 11px; color: #15803d; font-weight: 600;">Billed</span>`}
        </td>
      </tr>
    `).join('');

    const serviceRowsHtml = state.services.map(s => `
      <tr>
        <td style="font-weight: 700;">${s.serviceId}</td>
        <td>${s.division}</td>
        <td style="font-weight: 600;">${s.service}</td>
        <td>${s.unit}</td>
        <td style="text-align: right; font-weight: 700; color: #075545;">${currency}${s.standardPrice.toFixed(2)}</td>
        <td style="text-align: right; color: #64748b;">${currency}${s.standardDirectCost.toFixed(2)}</td>
        <td style="text-align: right; font-weight: 600; color: #15803d;">${currency}${roundMoney(s.standardPrice - s.standardDirectCost).toFixed(2)}</td>
        <td style="text-align: center;">${Math.round(((s.standardPrice - s.standardDirectCost) / s.standardPrice) * 100)}%</td>
      </tr>
    `).join('');

    const inspectionRowsHtml = (state.inspections || []).map(ins => {
      const prop = state.properties.find(p => p.propertyId === ins.propertyId);
      return `
      <tr>
        <td style="font-weight: 700; color: #075545;">${ins.inspectionId}</td>
        <td>${ins.inspectionDate}</td>
        <td style="font-weight: 600;">${ins.customerName || ins.propertyId}</td>
        <td>${prop?.area || 'Accra/Tema'}</td>
        <td>${ins.inspectionType}</td>
        <td>${ins.inspector || 'Staff'}</td>
        <td>
          <span class="ops-badge ${ins.conditionRating === 'Good' ? 'badge-ok' : ins.conditionRating === 'Fair' ? 'badge-pending' : 'badge-attention'}">
            ${ins.conditionRating || 'Not graded'}
          </span>
        </td>
        <td style="font-size: 11px; color: #64748b; max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
          ${ins.observations || 'Routine walk-through'}
        </td>
        <td style="white-space: nowrap;">
          <button class="btn-brand-outline btn-print-inspection-item" data-id="${ins.inspectionId}" style="padding: 3px 8px; font-size: 11px;">
            Print / PDF
          </button>
          <button class="btn-brand-outline btn-whatsapp-inspection" data-id="${ins.inspectionId}" style="padding: 3px 8px; font-size: 11px; color: #16a34a; border-color: rgba(22, 163, 74, 0.4); margin-left: 4px;" title="Send condition summary to owner via WhatsApp">
            WhatsApp
          </button>
        </td>
      </tr>
    `;
    }).join('');

    const kanbanColumns = [
      { key: 'scheduled', title: 'Scheduled & Requested', accent: '#075545', statuses: ['Requested', 'Assessed', 'Approved', 'Scheduled'] },
      { key: 'progress', title: 'Assigned & In Progress', accent: '#E4693F', statuses: ['Assigned', 'In progress'] },
      { key: 'quality', title: 'Quality Check', accent: '#0d9488', statuses: ['Quality inspection', 'Accepted by customer'] },
      { key: 'billed', title: 'Invoiced & Settled', accent: '#15803d', statuses: ['Invoiced', 'Paid', 'Closed'] }
    ];

    const kanbanHtml = `
      <div class="kanban-board">
        ${kanbanColumns.map(col => {
          const colJobs = state.jobs.filter(j => col.statuses.includes(j.status));
          const colVal = roundMoney(colJobs.reduce((s, j) => s + (j.quotedAmount || 0), 0));
          return `
            <div class="kanban-column">
              <div class="kanban-col-header">
                <div style="display: flex; align-items: center; gap: 7px;">
                  <span style="width: 8px; height: 8px; border-radius: 50%; background: ${col.accent};"></span>
                  <span style="font-size: 12px; font-weight: 800;">${col.title}</span>
                  <span style="font-size: 11px; color: var(--text-muted); font-weight: 700;">${colJobs.length}</span>
                </div>
                <span style="font-size: 11.5px; font-weight: 800; color: ${col.accent}; font-variant-numeric: tabular-nums;">${currency}${colVal.toFixed(0)}</span>
              </div>
              ${colJobs.length === 0 ? `<div style="font-size: 11.5px; color: var(--text-muted); text-align: center; padding: 24px 8px;">No jobs in this stage</div>` : colJobs.map(j => `
                <div class="kanban-card">
                  <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                    <span style="font-size: 11px; font-weight: 800; color: #075545; font-family: monospace;">${j.jobId}</span>
                    <span class="kanban-card-value" style="font-size: 12px; font-weight: 800;">${currency}${roundMoney(j.quotedAmount || 0).toFixed(2)}</span>
                  </div>
                  <div style="font-size: 13px; font-weight: 700; margin-bottom: 2px;">${this.escapeHtml(j.customerName || j.customerId)}</div>
                  <div style="font-size: 11.5px; color: var(--text-muted); margin-bottom: 10px; line-height: 1.35;">${this.escapeHtml(j.description || 'Scheduled service')}</div>
                  <div style="display: flex; justify-content: space-between; align-items: center; padding-top: 8px; border-top: 1px solid rgba(4,61,51,0.07);">
                    <span style="font-size: 10.5px; color: var(--text-muted); display: inline-flex; align-items: center; gap: 4px;">${icon('calendar', 11)} ${j.scheduledDate || 'TBD'}</span>
                    <div style="display: flex; gap: 4px;">
                      ${opsStore.canCurrentUser('MANAGE_JOBS_ASSIGNMENTS') ? `<button class="btn-brand-outline btn-edit-job" data-id="${j.jobId}" style="padding: 2px 7px; font-size: 10px;">Edit</button>` : ''}
                      ${!['Invoiced', 'Paid', 'Closed', 'Cancelled'].includes(j.status) ? `<button class="btn-brand-primary btn-complete-job-invoice" data-id="${j.jobId}" style="padding: 2px 7px; font-size: 10px;">Invoice</button>` : ''}
                    </div>
                  </div>
                </div>
              `).join('')}
            </div>
          `;
        }).join('')}
      </div>
    `;

    return `
      <!-- Jobs Section -->
      <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin-bottom: 14px;">
        <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0;">
          Jobs &amp; Service Management
        </h2>
        <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
          <div class="view-toggle-group" role="tablist" aria-label="Jobs view mode">
            <button type="button" id="btnJobsViewTable" class="view-toggle-btn ${this.jobsViewMode === 'table' ? 'active' : ''}">${icon('table', 13)} Table</button>
            <button type="button" id="btnJobsViewBoard" class="view-toggle-btn ${this.jobsViewMode === 'board' ? 'active' : ''}">${icon('board', 13)} Board</button>
          </div>
          <button id="btnNewJob" class="btn-brand-primary">${icon('plus', 14)} Book Job</button>
        </div>
      </div>
      ${this.jobsViewMode === 'board' ? kanbanHtml : `
      <div class="ops-table-container" style="margin-bottom: 32px;">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Job ID</th>
              <th>Customer</th>
              <th>Description</th>
              <th>Scheduled</th>
              <th>Due Date</th>
              <th>Status</th>
              <th style="text-align: right;">Quoted</th>
              <th style="text-align: right;">Actual Cost</th>
              <th style="text-align: right;">Contribution</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${jobRowsHtml || this.renderEmptyStateRow(10, 'jobs', 'No service jobs booked yet', 'Book a Civitas Fix, Care, or Property Watch job or approve a quotation.')}
          </tbody>
        </table>
      </div>
      `}

      <!-- Civitas Property Watch: Inspections Section -->
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
        <div>
          <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0;">
            Civitas Property Watch (Inspections Register)
          </h2>
          <p style="font-size: 11px; color: var(--text-muted); margin: 2px 0 0 0;">
            Periodic walkthroughs, condition scoring, and photo records for diaspora owners and landlords.
          </p>
        </div>
        <div style="display: flex; gap: 8px;">
          <button id="btnNewPropertyOps" class="btn-brand-outline" style="border-color: #075545; color: #075545; font-weight: 700;">+ Add Property</button>
          <button id="btnNewInspection" class="btn-brand-primary">+ Log Inspection</button>
        </div>
      </div>
      <div class="ops-table-container" style="margin-bottom: 32px;">
        <table class="ops-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Date</th>
              <th>Client / Property</th>
              <th>Area</th>
              <th>Type</th>
              <th>Inspector</th>
              <th>Condition</th>
              <th>Observations</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${inspectionRowsHtml || '<tr><td colspan="9" style="text-align: center; color: #64748b;">No property inspections logged yet.</td></tr>'}
          </tbody>
        </table>
      </div>

      <!-- Service Catalogue -->
      <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0 0 12px 0;">
        Service Price Catalogue (S01 – S16 Reference)
      </h2>
      <div class="ops-table-container">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Service ID</th>
              <th>Division</th>
              <th>Service Name</th>
              <th>Unit</th>
              <th style="text-align: right;">Standard Price</th>
              <th style="text-align: right;">Standard Direct Cost</th>
              <th style="text-align: right;">Contribution</th>
              <th style="text-align: center;">Margin %</th>
            </tr>
          </thead>
          <tbody>
            ${serviceRowsHtml}
          </tbody>
        </table>
      </div>
    `;
  }

  // ==========================================
  // TAB 6: CONTRACTORS & FIELD WORKFORCE
  // ==========================================
  private renderContractorsTab(state: OpsDatabaseState, currency: string): string {
    const contractorRowsHtml = state.contractors.map(c => `
      <tr>
        <td style="font-weight: 700; color: #075545;">${c.contractorId}</td>
        <td style="font-weight: 600;">${c.contractorName}</td>
        <td>${c.workerType}</td>
        <td>${c.trade}</td>
        <td>${c.phone}</td>
        <td>
          <span class="ops-badge ${c.vettingStatus === 'Verified' ? 'badge-ok' : 'badge-attention'}">
            ${c.vettingStatus}
          </span>
        </td>
        <td>${c.trainingStatus}</td>
        <td style="text-align: right;">${currency}${c.agreedRate || 0} (${c.rateBasis || 'Per day'})</td>
        <td style="white-space: nowrap;">
          <span class="ops-badge ${c.eligibility === 'Eligible' ? 'badge-ok' : 'badge-attention'}">${c.eligibility}</span>
          ${opsStore.canCurrentUser('MANAGE_JOBS_ASSIGNMENTS') ? `
            <button class="btn-brand-outline btn-edit-contractor" data-id="${c.contractorId}" style="padding: 2px 7px; font-size: 10px; margin-left: 6px;">
              Edit / Verify
            </button>
          ` : ''}
        </td>
      </tr>
    `).join('');

    const assignmentRowsHtml = state.assignments.map(a => `
      <tr>
        <td style="font-weight: 700;">${a.assignmentId}</td>
        <td style="font-weight: 600; color: #075545;">${a.jobId}</td>
        <td>${a.contractorName}</td>
        <td>${a.assignmentDate}</td>
        <td>${a.trade || 'N/A'}</td>
        <td style="text-align: center;">${a.quantity}</td>
        <td style="text-align: right;">${currency}${a.rate.toFixed(2)}</td>
        <td style="text-align: right; font-weight: 700;">${currency}${roundMoney(a.amount || 0).toFixed(2)}</td>
        <td style="text-align: center; font-weight: 600;">${a.personDays || 0}</td>
        <td style="white-space: nowrap;">
          <span class="ops-badge ${a.paymentStatus === 'Paid' ? 'badge-ok' : 'badge-attention'}">${a.paymentStatus}</span>
          ${a.paymentStatus === 'Unpaid' && opsStore.canCurrentUser('PAY_EXPENSE_OR_CONTRACTOR') ? `
            <button class="btn-brand-primary btn-pay-assignment" data-id="${a.assignmentId}" style="padding: 2px 6px; font-size: 10px; margin-left: 4px;">
              ₵ Pay Artisan
            </button>
          ` : ''}
          <button class="btn-brand-outline btn-whatsapp-assign" data-id="${a.assignmentId}" style="padding: 2px 6px; font-size: 10px; color: #16a34a; border-color: rgba(22, 163, 74, 0.4); margin-left: 4px;" title="Dispatch assignment to artisan via WhatsApp">
            Dispatch
          </button>
        </td>
      </tr>
    `).join('');

    return `
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
        <div>
          <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0;">
            Field Professionals &amp; Workforce Register
          </h2>
          <p style="font-size: 11px; color: var(--text-muted); margin: 2px 0 0 0;">
            Paid per assignment. Salaried staff are not paid through assignments.
          </p>
        </div>
        <button id="btnNewContractor" class="btn-brand-primary">+ Add Professional</button>
      </div>
      <div class="ops-table-container" style="margin-bottom: 32px;">
        <table class="ops-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Name</th>
              <th>Worker Type</th>
              <th>Trade</th>
              <th>Phone</th>
              <th>Vetting</th>
              <th>Training</th>
              <th style="text-align: right;">Agreed Rate</th>
              <th>Eligibility</th>
            </tr>
          </thead>
          <tbody>
            ${contractorRowsHtml || '<tr><td colspan="9" style="text-align: center; color: #64748b;">No workers registered yet.</td></tr>'}
          </tbody>
        </table>
      </div>

      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
        <div>
          <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0;">
            Paid Assignments (Single-Entry Labour Register)
          </h2>
          <p style="font-size: 11px; color: var(--text-muted); margin: 2px 0 0 0;">
            This is the only place field labour is recorded (never duplicated in expenses). Paid person-days are never reported as jobs.
          </p>
        </div>
        <button id="btnNewAssignment" class="btn-brand-primary">+ Assign Work</button>
      </div>
      <div class="ops-table-container">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Assignment ID</th>
              <th>Job ID</th>
              <th>Professional</th>
              <th>Date</th>
              <th>Trade</th>
              <th style="text-align: center;">Qty</th>
              <th style="text-align: right;">Rate</th>
              <th style="text-align: right;">Total Amount</th>
              <th style="text-align: center;">Person Days</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${assignmentRowsHtml || '<tr><td colspan="10" style="text-align: center; color: #64748b;">No assignments recorded yet.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  }

  // ==========================================
  // TAB 7: EXPENSES & PROCUREMENT
  // ==========================================
  private renderExpensesTab(state: OpsDatabaseState, currency: string): string {
    const isCEO = opsStore.getCurrentUser()?.role === 'Founder / CEO';
    const expenseRowsHtml = state.expenses.map(e => `
      <tr>
        <td style="font-weight: 700; color: #075545;">${e.expenseId}</td>
        <td>${e.expenseDate}</td>
        <td style="font-weight: 600;">${e.supplier}</td>
        <td>${e.category}</td>
        <td><span class="ops-badge ${e.class === 'Direct' ? 'badge-ok' : e.class === 'Capex' ? 'badge-reconciled' : 'badge-pending'}">${e.class}</span></td>
        <td>${e.jobId || '-'}</td>
        <td style="text-align: right; font-weight: 700;">${currency}${roundMoney(e.amount).toFixed(2)}</td>
        <td>
          <span class="ops-badge ${e.paymentStatus === 'Paid' ? 'badge-ok' : 'badge-pending'}">${e.paymentStatus}</span>
          ${e.paymentStatus === 'Unpaid' && (e.approvalStatus === 'Approved' || e.approvalStatus === 'Not required') && opsStore.canCurrentUser('PAY_EXPENSE_OR_CONTRACTOR') ? `
            <button class="btn-brand-outline btn-pay-expense" data-id="${e.expenseId}" style="padding: 2px 6px; font-size: 9px; margin-left: 4px;">
              ₵ Pay
            </button>
          ` : ''}
        </td>
        <td>
          <span class="ops-badge ${e.approvalStatus === 'Approved' ? 'badge-ok' : e.approvalStatus === 'Not required' ? 'badge-reconciled' : 'badge-attention'}">${e.approvalStatus}</span>
          ${e.approvalStatus === 'Pending' && isCEO ? `
            <div style="margin-top: 4px; display: flex; gap: 4px;">
              <button class="btn-brand-primary btn-approve-expense" data-id="${e.expenseId}" style="padding: 2px 6px; font-size: 9px;">✓ Approve</button>
              <button class="btn-brand-outline btn-reject-expense" data-id="${e.expenseId}" style="padding: 2px 6px; font-size: 9px; color: #dc2626; border-color: #fca5a5;">✕ Reject</button>
            </div>
          ` : ''}
        </td>
        <td style="font-family: monospace; font-size: 11px;">${e.evidenceReference || 'NO EVIDENCE'}</td>
      </tr>
    `).join('');

    return `
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
        <div>
          <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0;">
            Expenses &amp; Procurement Register
          </h2>
          <p style="font-size: 11px; color: var(--text-muted); margin: 2px 0 0 0;">
            Threshold: Expenses &gt; ${currency}${state.settings.spendingApprovalThreshold} require approval. Direct costs must carry a Job ID.
          </p>
        </div>
        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
          <button id="btnExportExpensesCsv" class="btn-brand-outline" style="font-size: 12px; padding: 7px 12px;">${icon('download', 13)} Export Expenses (CSV)</button>
          <button id="btnNewExpense" class="btn-brand-primary">+ Record Expense</button>
        </div>
      </div>
      <div class="ops-table-container">
        <table class="ops-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Date</th>
              <th>Supplier</th>
              <th>Category</th>
              <th>Class</th>
              <th>Job ID</th>
              <th style="text-align: right;">Amount</th>
              <th>Pay Status</th>
              <th>Approval</th>
              <th>Evidence Ref</th>
            </tr>
          </thead>
          <tbody>
            ${expenseRowsHtml || '<tr><td colspan="10" style="text-align: center; color: #64748b;">No expenses recorded yet.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  }

  // ==========================================
  // TAB 8: CAPITAL, GRANTS, LOANS & FOUNDER DRAWINGS
  // ==========================================
  private renderGrantTab(state: OpsDatabaseState, currency: string): string {
    const canManageFunding = opsStore.canCurrentUser('MANAGE_FUNDING');
    const mgmt = opsStore.getManagementAccounts();
    const cashSummary = opsStore.getUnrestrictedCashSummary();

    const totalFounderIn = mgmt.yearTotal.founderCapitalIn;
    const totalFounderDrawings = mgmt.yearTotal.founderDrawingsOut;
    const totalGrantsIn = mgmt.yearTotal.grantsReceived;
    const totalLoansIn = mgmt.yearTotal.loansReceived;
    const totalLoansRepaid = mgmt.yearTotal.loanPrincipalRepaid;

    const grantRowsHtml = state.grantBudget.map(cat => `
      <tr>
        <td style="font-weight: 700; text-align: center;">${cat.code}</td>
        <td style="font-weight: 600;">${cat.grantCategory}</td>
        <td style="text-align: right; font-weight: 700;">${currency}${cat.budget.toFixed(2)}</td>
        <td style="text-align: right;">${currency}${cat.stage1Planned.toFixed(2)}</td>
        <td style="text-align: right;">${currency}${cat.stage2Planned.toFixed(2)}</td>
        <td style="text-align: right; color: #d97706;">${currency}${(cat.committed || 0).toFixed(2)}</td>
        <td style="text-align: right; color: #15803d; font-weight: 700;">${currency}${(cat.spentFromNEIP || 0).toFixed(2)}</td>
        <td style="text-align: right; font-weight: 800; color: #075545;">${currency}${(cat.availableBudget || cat.budget).toFixed(2)}</td>
        <td>${cat.budgetFlag ? `<span class="ops-badge badge-attention">${cat.budgetFlag}</span>` : '<span class="ops-badge badge-ok">OK</span>'}</td>
      </tr>
    `).join('');

    const fundingRowsHtml = state.funding.map(f => {
      const isOutflow = f.source === 'Founder drawing' || f.source === 'Loan repayment';
      const finClass =
        f.financingClass ||
        (f.source === 'Founder capital'
          ? 'Equity Injection'
          : f.source === 'Founder drawing'
          ? 'Owner Drawing (Contra-Equity)'
          : f.source === 'Bank / Microfinance Loan' || f.source === 'Director / Shareholder Loan'
          ? 'Debt Drawdown (Liability)'
          : f.source === 'Loan repayment'
          ? 'Debt Principal Repayment'
          : 'Restricted Grant');

      const badgeColor = isOutflow
        ? 'badge-attention'
        : finClass === 'Equity Injection'
        ? 'badge-ok'
        : finClass === 'Restricted Grant'
        ? 'badge-reconciled'
        : 'badge-pending';

      return `
        <tr>
          <td style="font-weight: 700; color: #075545;">${f.fundingId}</td>
          <td style="font-weight: 700;">${f.source}</td>
          <td><span class="ops-badge ${badgeColor}">${finClass}</span></td>
          <td>
            <div style="font-weight: 600;">${this.escapeHtml(f.description)}</div>
            ${f.lenderOrGrantor || f.documentReference ? `<div style="font-size: 11px; color: #64748b;">${this.escapeHtml(f.lenderOrGrantor || '')} ${f.documentReference ? `• Ref: ${this.escapeHtml(f.documentReference)}` : ''} ${f.interestRatePct ? `• ${f.interestRatePct}% p.a.` : ''}</div>` : ''}
          </td>
          <td>${f.dateReceived || '-'}</td>
          <td><span class="ops-badge ${f.status === 'Received' || f.status === 'Withdrawn' ? 'badge-ok' : 'badge-pending'}">${f.status}</span></td>
          <td style="text-align: right;">${currency}${roundMoney(f.amountRequested).toFixed(2)}</td>
          <td style="text-align: right;">${currency}${roundMoney(f.amountApproved).toFixed(2)}</td>
          <td style="text-align: right; font-weight: 800; color: ${isOutflow ? '#b91c1c' : '#15803d'};">
            ${isOutflow && f.amountReceived > 0 ? '&minus;' : f.amountReceived > 0 ? '+' : ''}${currency}${roundMoney(f.amountReceived).toFixed(2)}
          </td>
        </tr>
      `;
    }).join('');

    return `
      <!-- Top Action Bar -->
      <div style="display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 12px; margin-bottom: 18px;">
        <div>
          <h2 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0;">
            Capital Structure, Grants, Loans &amp; Founder Drawings
          </h2>
          <p style="font-size: 12px; color: var(--text-muted); margin: 2px 0 0 0;">
            IFRS for SMEs &amp; ICAG Compliant Financing Ledger — strictly separates Equity, Drawings, Restricted Grants, and Debt from Revenue &amp; Opex.
          </p>
        </div>
        ${canManageFunding ? `
          <div style="display: flex; gap: 8px; flex-wrap: wrap;">
            <button id="btnNewFounderCapital" class="btn-brand-primary">
              + Introduce Founder Capital
            </button>
            <button id="btnNewFounderDrawing" class="btn-brand-terracotta">
              &minus; Record Founder Withdrawal (Drawing)
            </button>
            <button id="btnNewGrantOrLoan" class="btn-brand-outline" style="border-color: #075545; color: #075545; font-weight: 700;">
              + Add Grant / Loan / Repayment
            </button>
          </div>
        ` : ''}
      </div>

      <!-- 4 Capital Structure & Solvency KPI Cards -->
      <div class="ops-kpi-grid" style="margin-bottom: 20px;">
        <div class="ops-card">
          <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0 0 6px 0;">Net Founder Equity</p>
          <h3 style="font-size: 22px; font-weight: 800; color: #075545; margin: 0;">${currency}${cashSummary.netFounderEquity.toFixed(2)}</h3>
          <p style="font-size: 11px; color: #475569; margin: 4px 0 0 0;">
            Injected: <strong>+${currency}${totalFounderIn.toFixed(0)}</strong> &bull; Drawings: <strong style="color:#b91c1c;">&minus;${currency}${totalFounderDrawings.toFixed(0)}</strong>
          </p>
        </div>

        <div class="ops-card">
          <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0 0 6px 0;">Grants Received (NEIP &amp; Donors)</p>
          <h3 style="font-size: 22px; font-weight: 800; color: #1e40af; margin: 0;">${currency}${totalGrantsIn.toFixed(2)}</h3>
          <p style="font-size: 11px; color: #475569; margin: 4px 0 0 0;">
            Ring-Fenced Unspent Grant Cash: <strong>${currency}${cashSummary.unspentRestrictedGrantCash.toFixed(2)}</strong>
          </p>
        </div>

        <div class="ops-card">
          <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0 0 6px 0;">Loans Payable (Debt Liability)</p>
          <h3 style="font-size: 22px; font-weight: 800; color: #9a3412; margin: 0;">${currency}${cashSummary.loansPayable.toFixed(2)}</h3>
          <p style="font-size: 11px; color: #475569; margin: 4px 0 0 0;">
            Drawn: <strong>+${currency}${totalLoansIn.toFixed(0)}</strong> &bull; Principal Repaid: <strong>&minus;${currency}${totalLoansRepaid.toFixed(0)}</strong>
          </p>
        </div>

        <div class="ops-card" style="background: var(--civ-surface-green); border-color: var(--civ-border-green);">
          <p style="font-size: 11px; text-transform: uppercase; color: #075545; font-weight: 800; margin: 0 0 6px 0;">Unrestricted Withdrawable Cash</p>
          <h3 style="font-size: 22px; font-weight: 800; color: #15803d; margin: 0;">${currency}${cashSummary.maxWithdrawableCash.toFixed(2)}</h3>
          <p style="font-size: 11px; color: #166534; margin: 4px 0 0 0;">
            After protecting Grants (${currency}${cashSummary.unspentRestrictedGrantCash.toFixed(0)}) &amp; Reserve (${currency}${cashSummary.minimumCashReserve})
          </p>
        </div>
      </div>

      <!-- Visual Capital Stack Composition Bar -->
      ${(() => {
        const eq = Math.max(0, cashSummary.netFounderEquity);
        const gr = Math.max(0, totalGrantsIn);
        const ln = Math.max(0, cashSummary.loansPayable);
        const stackTotal = Math.max(1, eq + gr + ln);
        const eqPct = Math.round((eq / stackTotal) * 100);
        const grPct = Math.round((gr / stackTotal) * 100);
        const lnPct = Math.max(0, 100 - eqPct - grPct);
        return `
          <div class="composition-card">
            <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 12px;">
              <span style="font-weight: 800; text-transform: uppercase; font-size: 11px; letter-spacing: 0.05em; color: #075545;">Capital Structure Stack (Equity vs. Ring-Fenced Grants vs. Debt)</span>
              <span style="color: var(--text-muted); font-weight: 700;">Total Capital Pool: <strong>${currency}${roundMoney(eq + gr + ln).toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong></span>
            </div>
            <div class="composition-bar-track">
              <div class="composition-seg" style="width: ${eqPct}%; background: #075545;" title="Net Founder Equity: ${currency}${eq.toFixed(2)}"></div>
              <div class="composition-seg" style="width: ${grPct}%; background: #1d4ed8;" title="Restricted Grants: ${currency}${gr.toFixed(2)}"></div>
              <div class="composition-seg" style="width: ${lnPct}%; background: #E4693F;" title="Loans Payable: ${currency}${ln.toFixed(2)}"></div>
            </div>
            <div style="display: flex; gap: 18px; flex-wrap: wrap; font-size: 11px; color: var(--text-muted);">
              <span><strong style="color:#075545;">Founder Equity:</strong> ${eqPct}% (${currency}${eq.toFixed(0)})</span>
              <span><strong style="color:#1d4ed8;">NEIP &amp; Donor Grants:</strong> ${grPct}% (${currency}${gr.toFixed(0)})</span>
              <span><strong style="color:#E4693F;">Loans Payable:</strong> ${lnPct}% (${currency}${ln.toFixed(0)})</span>
            </div>
          </div>
        `;
      })()}

      <!-- Accounting Treatment Governance Banner -->
      <div style="background: var(--civ-surface-subtle); border: 1px solid var(--civ-border-strong); border-left: 4px solid #075545; padding: 12px 16px; border-radius: 8px; margin-bottom: 22px; font-size: 11.5px; color: var(--civ-ink-secondary); display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px;">
        <div>
          <strong style="color: #075545;">1. Founder Capital &amp; Drawings:</strong><br/>
          Capital injections credit <em>Founder Equity</em> (never Revenue). Founder withdrawals debit <em>Founder Drawings (Contra-Equity)</em> (never Operating Expenses).
        </div>
        <div>
          <strong style="color: #1e40af;">2. NEIP &amp; Donor Grants:</strong><br/>
          Grant inflows are ring-fenced for approved grant categories. Automated controls block Founder Drawings from touching restricted grant cash.
        </div>
        <div>
          <strong style="color: #9a3412;">3. Bank &amp; Microfinance Loans:</strong><br/>
          Loan drawdowns create a <em>Loans Payable</em> liability on the Balance Sheet. Principal repayments reduce the liability; interest is recorded under Expenses.
        </div>
      </div>

      <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin: 0 0 8px 0;">
        <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0;">
          1. Capital, Grants, Loans &amp; Founder Drawings Ledger
        </h2>
        <button id="btnExportFundingCsv" class="btn-brand-outline" style="font-size: 11px; padding: 5px 12px;">${icon('download', 12)} Export Capital &amp; Grant Ledger (CSV)</button>
      </div>
      <p style="font-size: 12px; color: var(--text-muted); margin: 0 0 12px 0;">
        Planning scenarios (${currency}80,000 NEIP Grant Request &amp; ${currency}18,000 Pre-Funding Capital) are separated from actual settled cash movements.
      </p>
      <div class="ops-table-container" style="margin-bottom: 28px;">
        <table class="ops-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Source / Facility</th>
              <th>Accounting Classification</th>
              <th>Description &amp; Counterparty</th>
              <th>Date</th>
              <th>Status</th>
              <th style="text-align: right;">Planned / Requested</th>
              <th style="text-align: right;">Approved</th>
              <th style="text-align: right;">Cash Movement</th>
            </tr>
          </thead>
          <tbody>
            ${fundingRowsHtml}
          </tbody>
        </table>
      </div>

      <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0 0 8px 0;">
        2. NEIP Grant Funding Allocation &amp; Utilisation (${currency}80,000 Budget)
      </h2>
      <p style="font-size: 12px; color: var(--text-muted); margin: 0 0 16px 0;">
        Funding requested or approved is NOT cash. The working capital reserve (Category H) is held as cash and is not an operating expense.
      </p>

      <div class="ops-table-container">
        <table class="ops-table">
          <thead>
            <tr>
              <th style="text-align: center;">Code</th>
              <th>Grant Category</th>
              <th style="text-align: right;">Budget</th>
              <th style="text-align: right;">Stage 1</th>
              <th style="text-align: right;">Stage 2</th>
              <th style="text-align: right;">Committed</th>
              <th style="text-align: right;">Spent (NEIP)</th>
              <th style="text-align: right;">Available</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${grantRowsHtml}
          </tbody>
        </table>
      </div>
    `;
  }

  // ==========================================
  // TAB 9: ASSETS & DEPRECIATION
  // ==========================================
  private renderAssetsTab(state: OpsDatabaseState, currency: string): string {
    const totalCost = roundMoney(state.assets.reduce((s, a) => s + (a.purchaseCost || 0), 0));
    const totalAccumDepr = roundMoney(state.assets.reduce((s, a) => s + (a.accumulatedDepreciation || 0), 0));
    const totalNBV = roundMoney(state.assets.reduce((s, a) => s + (a.netBookValue ?? a.purchaseCost ?? 0), 0));
    const totalMaintCost = roundMoney((state.maintenance || []).reduce((s, m) => s + (m.cost || 0), 0));

    const assetRowsHtml = state.assets.map(a => `
      <tr>
        <td style="font-weight: 700; color: #075545;">${a.assetId}</td>
        <td>
          <div style="font-weight: 600;">${this.escapeHtml(a.description)}</div>
          <div style="font-size: 10.5px; color: #64748b;">${a.serialNumber ? `SN: ${this.escapeHtml(a.serialNumber)} &bull; ` : ''}${a.expenseId ? `Capex: ${a.expenseId}` : '<span style="color:#b45309;">Pre-existing / No Expense Link</span>'}</div>
        </td>
        <td>${a.assetCategory}</td>
        <td>${a.purchaseDate}</td>
        <td style="text-align: right; font-weight: 700;">${currency}${a.purchaseCost.toFixed(2)}</td>
        <td>${this.escapeHtml(a.custodian || 'Operations Store')}</td>
        <td style="text-align: center;">
          <span class="ops-badge ${a.condition === 'Good' ? 'badge-ok' : a.condition === 'Fair' ? 'badge-pending' : 'badge-attention'}">${a.condition}</span>
        </td>
        <td style="text-align: right;">${currency}${roundMoney(a.monthlyDepreciation || 0).toFixed(2)}</td>
        <td style="text-align: right; color: #b91c1c;">${currency}${roundMoney(a.accumulatedDepreciation || 0).toFixed(2)}</td>
        <td style="text-align: right; font-weight: 800; color: #075545;">${currency}${roundMoney(a.netBookValue ?? a.purchaseCost).toFixed(2)}</td>
        <td style="white-space: nowrap;">
          ${opsStore.canCurrentUser('MANAGE_ASSETS') ? `
            <button class="btn-brand-outline btn-edit-asset" data-id="${a.assetId}" style="padding: 2px 7px; font-size: 10px;">Edit</button>
            <button class="btn-brand-outline btn-maint-asset" data-id="${a.assetId}" style="padding: 2px 7px; font-size: 10px; margin-left: 4px; color: #075545;">${icon('wrench', 11)} Service</button>
          ` : ''}
        </td>
      </tr>
    `).join('');

    const maintRowsHtml = (state.maintenance || []).map(m => `
      <tr>
        <td style="font-weight: 700; color: #075545;">${m.logId}</td>
        <td>${m.maintenanceDate}</td>
        <td style="font-weight: 600;">${m.assetId} &bull; ${this.escapeHtml(m.assetDescription || '')}</td>
        <td><span class="ops-badge badge-pending">${m.type}</span></td>
        <td>${this.escapeHtml(m.description)}</td>
        <td style="text-align: right; font-weight: 700;">${currency}${roundMoney(m.cost || 0).toFixed(2)}</td>
        <td>${this.escapeHtml(m.performedBy || '-')}</td>
        <td>${m.nextDueDate || '-'}</td>
      </tr>
    `).join('');

    return `
      <!-- Asset Summary KPIs -->
      <div class="ops-kpi-grid" style="margin-bottom: 20px;">
        <div class="ops-card">
          <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0 0 4px 0;">Registered Equipment (${state.assets.length})</p>
          <h3 style="font-size: 20px; font-weight: 800; color: #075545; margin: 0;">${currency}${totalCost.toLocaleString('en-US', { minimumFractionDigits: 2 })}</h3>
          <p style="font-size: 11px; color: #64748b; margin: 4px 0 0 0;">Historical acquisition cost</p>
        </div>
        <div class="ops-card">
          <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0 0 4px 0;">Accumulated Depreciation</p>
          <h3 style="font-size: 20px; font-weight: 800; color: #b91c1c; margin: 0;">&minus;${currency}${totalAccumDepr.toLocaleString('en-US', { minimumFractionDigits: 2 })}</h3>
          <p style="font-size: 11px; color: #64748b; margin: 4px 0 0 0;">Straight-line over useful life</p>
        </div>
        <div class="ops-card" style="background: var(--civ-surface-green); border-color: var(--civ-border-green);">
          <p style="font-size: 11px; text-transform: uppercase; color: #075545; font-weight: 700; margin: 0 0 4px 0;">Net Book Value (Balance Sheet)</p>
          <h3 style="font-size: 20px; font-weight: 800; color: #15803d; margin: 0;">${currency}${totalNBV.toLocaleString('en-US', { minimumFractionDigits: 2 })}</h3>
          <p style="font-size: 11px; color: #166534; margin: 4px 0 0 0;">Current carrying value of tools &amp; plant</p>
        </div>
        <div class="ops-card">
          <p style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin: 0 0 4px 0;">Servicing &amp; Maintenance</p>
          <h3 style="font-size: 20px; font-weight: 800; color: #0f172a; margin: 0;">${(state.maintenance || []).length} Log${(state.maintenance || []).length === 1 ? '' : 's'}</h3>
          <p style="font-size: 11px; color: #64748b; margin: 4px 0 0 0;">Total upkeep: ${currency}${totalMaintCost.toFixed(2)}</p>
        </div>
      </div>

      <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin-bottom: 12px;">
        <div>
          <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0;">
            Equipment &amp; Asset Register (Straight-Line Depreciation)
          </h2>
          <p style="font-size: 11px; color: var(--text-muted); margin: 2px 0 0 0;">
            Items &ge; ${currency}${state.settings.capitalThreshold} are capitalised and depreciated over useful life (default ${state.settings.defaultUsefulLifeYears} years).
          </p>
        </div>
        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
          <button id="btnNewMaintenance" class="btn-brand-outline" style="border-color: #075545; color: #075545; font-weight: 700;">${icon('wrench', 13)} Log Maintenance</button>
          <button id="btnNewAsset" class="btn-brand-primary">+ Add Equipment Asset</button>
        </div>
      </div>
      <div class="ops-table-container" style="margin-bottom: 28px;">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Asset ID</th>
              <th>Description &amp; Reference</th>
              <th>Category</th>
              <th>Purchase Date</th>
              <th style="text-align: right;">Cost</th>
              <th>Custodian</th>
              <th style="text-align: center;">Condition</th>
              <th style="text-align: right;">Monthly Depr.</th>
              <th style="text-align: right;">Accum. Depr.</th>
              <th style="text-align: right;">Net Book Value</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${assetRowsHtml || this.renderEmptyStateRow(11, 'equipment', 'No equipment assets registered yet', 'Click Add Equipment Asset to record machines, tools, and automatic depreciation.')}
          </tbody>
        </table>
      </div>

      <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0 0 12px 0;">
        Equipment Maintenance &amp; Servicing Log
      </h2>
      <div class="ops-table-container">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Log ID</th>
              <th>Date</th>
              <th>Equipment</th>
              <th>Type</th>
              <th>Work Done</th>
              <th style="text-align: right;">Cost</th>
              <th>Performed By</th>
              <th>Next Due</th>
            </tr>
          </thead>
          <tbody>
            ${maintRowsHtml || '<tr><td colspan="8" style="text-align: center; color: #64748b;">No equipment maintenance logged yet.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  }

  // ==========================================
  // TAB 10: GOVERNANCE & RISK
  // ==========================================
  private renderGovernanceTab(state: OpsDatabaseState): string {
    const canManageGov = opsStore.canCurrentUser('MANAGE_GOVERNANCE');
    const riskRowsHtml = state.risks.map(r => `
      <tr>
        <td style="font-weight: 700;">${r.riskId}</td>
        <td style="font-weight: 600;">${this.escapeHtml(r.riskDescription)}</td>
        <td>${r.category}</td>
        <td style="text-align: center;">${r.probability}</td>
        <td style="text-align: center;">${r.impact}</td>
        <td style="text-align: center; font-weight: 700;">${r.score || r.probability * r.impact}</td>
        <td>
          <span class="ops-badge ${r.rating === 'Critical' || r.rating === 'High' ? 'badge-attention' : r.rating === 'Medium' ? 'badge-pending' : 'badge-ok'}">
            ${r.rating || 'Low'}
          </span>
        </td>
        <td style="font-size: 12px;">${this.escapeHtml(r.mitigation || 'No mitigation assigned')}</td>
        <td>${this.escapeHtml(r.owner || 'Unassigned')}</td>
        <td>
          <span class="ops-badge ${r.status === 'Closed' || r.status === 'Mitigated' ? 'badge-ok' : 'badge-pending'}">${r.status}</span>
          ${canManageGov ? `<button class="btn-brand-outline btn-edit-risk" data-id="${r.riskId}" style="padding: 2px 6px; font-size: 10px; margin-left: 4px;">Update</button>` : ''}
        </td>
      </tr>
    `).join('');

    const complianceRowsHtml = state.compliance.map(cp => `
      <tr>
        <td style="font-weight: 700;">${cp.itemId}</td>
        <td>${cp.type}</td>
        <td style="font-weight: 600;">${this.escapeHtml(cp.item)}</td>
        <td><span class="ops-badge ${cp.status === 'Valid' || cp.status === 'Closed' ? 'badge-ok' : cp.status === 'Expired' || cp.status === 'Exception open' ? 'badge-attention' : 'badge-pending'}">${cp.status}</span></td>
        <td style="font-size: 12px; color: #64748b;">${this.escapeHtml(cp.notes || '-')}${cp.expiryOrDueDate ? ` (Exp: ${cp.expiryOrDueDate})` : ''}</td>
        <td>
          ${canManageGov ? `<button class="btn-brand-outline btn-edit-compliance" data-id="${cp.itemId}" style="padding: 2px 7px; font-size: 10px;">Update</button>` : ''}
        </td>
      </tr>
    `).join('');

    const incidentRowsHtml = (state.incidents || []).map(inc => `
      <tr>
        <td style="font-weight: 700; color: #b91c1c;">${inc.incidentId}</td>
        <td>${inc.incidentDate}</td>
        <td>${inc.type}</td>
        <td><span class="ops-badge ${inc.severity === 'High' ? 'badge-attention' : inc.severity === 'Medium' ? 'badge-pending' : 'badge-ok'}">${inc.severity}</span></td>
        <td style="font-size: 12px;">${this.escapeHtml(inc.description)}</td>
        <td>${this.escapeHtml(inc.reportedBy || '-')}</td>
        <td>
          <span class="ops-badge ${inc.status === 'Closed' || inc.status === 'Resolved' ? 'badge-ok' : 'badge-attention'}">${inc.status}</span>
          ${canManageGov && inc.status === 'Open' ? `<button class="btn-brand-outline btn-resolve-incident" data-id="${inc.incidentId}" style="padding: 2px 6px; font-size: 10px; margin-left: 4px;">Resolve</button>` : ''}
        </td>
      </tr>
    `).join('');

    return `
      <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin: 0 0 12px 0;">
        <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0;">
          1. Risk Register (Probability &times; Impact Scoring)
        </h2>
        ${canManageGov ? `<button id="btnNewRisk" class="btn-brand-primary">+ Log Risk</button>` : ''}
      </div>
      <div class="ops-table-container" style="margin-bottom: 28px;">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Risk ID</th>
              <th>Description</th>
              <th>Category</th>
              <th style="text-align: center;">Prob (1-5)</th>
              <th style="text-align: center;">Impact (1-5)</th>
              <th style="text-align: center;">Score</th>
              <th>Rating</th>
              <th>Mitigation</th>
              <th>Owner</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${riskRowsHtml || '<tr><td colspan="10" style="text-align: center; color: #64748b;">No risks logged yet.</td></tr>'}
          </tbody>
        </table>
      </div>

      <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0 0 12px 0;">
        2. Compliance Prompts &amp; Statutory Policy Register (CP0001 – CP0011)
      </h2>
      <div class="ops-table-container" style="margin-bottom: 28px;">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Item ID</th>
              <th>Type</th>
              <th>Compliance Check Item</th>
              <th>Status</th>
              <th>Notes / Expiry</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${complianceRowsHtml}
          </tbody>
        </table>
      </div>

      <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin: 0 0 12px 0;">
        <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0;">
          3. Safety &amp; Service Incidents Register
        </h2>
        ${canManageGov ? `<button id="btnNewIncident" class="btn-brand-outline" style="border-color: #b91c1c; color: #b91c1c; font-weight: 700;">+ Log Incident</button>` : ''}
      </div>
      <div class="ops-table-container">
        <table class="ops-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Date</th>
              <th>Type</th>
              <th>Severity</th>
              <th>Description</th>
              <th>Owner</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${incidentRowsHtml || '<tr><td colspan="7" style="text-align: center; color: #64748b;">Zero safety or customer incidents recorded.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  }

  // ==========================================
  // TAB 11: 52 CONTROL CHECKS & RECONCILIATION
  // ==========================================
  private renderChecksTab(evaluation: ReturnType<typeof opsStore.getChecksEvaluation>): string {
    const checkRowsHtml = evaluation.checks.map(c => `
      <tr>
        <td style="font-weight: 700; text-align: center;">${c.checkNumber}</td>
        <td style="font-weight: 600; color: #1e293b;">${c.name}</td>
        <td style="text-align: center; font-weight: 700;">${c.countOrValue}</td>
        <td>
          <span class="ops-badge ${c.severity === 'High' ? 'badge-attention' : c.severity === 'Medium' ? 'badge-pending' : 'badge-ok'}">
            ${c.severity}
          </span>
        </td>
        <td>
          <span class="ops-badge ${c.status === 'OK' ? 'badge-ok' : 'badge-attention'}">
            ${c.status}
          </span>
        </td>
        <td style="font-size: 11px; color: #64748b;">${c.whereToLook}</td>
        <td style="font-size: 12px; color: #334155;">${c.whyItMatters}</td>
      </tr>
    `).join('');

    const totalsRowsHtml = evaluation.controlTotals.map(t => `
      <tr>
        <td style="font-weight: 700; color: #075545;">${t.name}</td>
        <td style="text-align: right; font-weight: 700;">Diff: ${t.countOrValue.toFixed(2)}</td>
        <td><span class="ops-badge badge-reconciled">${t.status}</span></td>
        <td style="font-size: 12px; color: #64748b;">${t.whyItMatters}</td>
      </tr>
    `).join('');

    return `
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px;">
        <div>
          <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0;">
            Data Quality &amp; Control Checks (52 Checks)
          </h2>
          <p style="font-size: 12px; color: var(--text-muted); margin: 2px 0 0 0;">
            Automatic exception verification. Every ATTENTION item highlights records requiring management review.
          </p>
        </div>
        <span class="ops-badge ${evaluation.itemsNeedingAttention > 0 ? 'badge-attention' : 'badge-ok'}" style="padding: 6px 12px; font-size: 13px;">
          ${evaluation.itemsNeedingAttention} Attention Item(s)
        </span>
      </div>

      <div class="ops-table-container" style="margin-bottom: 32px;">
        <table class="ops-table">
          <thead>
            <tr>
              <th style="width: 5%; text-align: center;">#</th>
              <th style="width: 25%;">Control Check Description</th>
              <th style="width: 10%; text-align: center;">Count / Value</th>
              <th style="width: 10%;">Severity</th>
              <th style="width: 10%;">Status</th>
              <th style="width: 15%;">Where to Look</th>
              <th style="width: 25%;">Why It Matters &amp; Action</th>
            </tr>
          </thead>
          <tbody>
            ${checkRowsHtml}
          </tbody>
        </table>
      </div>

      <h2 style="font-size: 16px; font-weight: 800; color: #075545; text-transform: uppercase; margin: 0 0 12px 0;">
        Workbook Reconciliation Control Totals (Must Balance 1:1)
      </h2>
      <div class="ops-table-container">
        <table class="ops-table">
          <thead>
            <tr>
              <th>Control Total Verification</th>
              <th style="text-align: right;">Difference</th>
              <th>Status</th>
              <th>Reconciliation Scope</th>
            </tr>
          </thead>
          <tbody>
            ${totalsRowsHtml}
          </tbody>
        </table>
      </div>
    `;
  }

  // ==========================================
  // TAB 12: PRINTABLE DOCUMENTS SUITE & ROW SELECTION
  // ==========================================
  private renderPrintSuiteTab(state: OpsDatabaseState): string {
    const currency = state.settings.currencySymbol;

    interface SelectableDocRow {
      key: string; // e.g. 'quote:Q0001', 'invoice:INV0001', 'receipt:PAY0001', 'inspection:IS0001'
      docType: 'quote' | 'invoice' | 'receipt' | 'inspection';
      typeBadge: string;
      badgeClass: string;
      docId: string;
      date: string;
      partyName: string;
      description: string;
      amountLabel: string;
      statusLabel: string;
    }

    const allRows: SelectableDocRow[] = [
      ...state.quotes.map((q): SelectableDocRow => ({
        key: `quote:${q.quoteId}`,
        docType: 'quote',
        typeBadge: 'Quotation',
        badgeClass: 'badge-pending',
        docId: q.quoteId,
        date: q.quoteDate,
        partyName: q.customerName || q.customerId,
        description: q.notes || 'Service Quotation',
        amountLabel: `${currency}${roundMoney(q.netOfDiscount || q.total || 0).toFixed(2)}`,
        statusLabel: q.status
      })),
      ...state.invoices.map((inv): SelectableDocRow => ({
        key: `invoice:${inv.invoiceNo}`,
        docType: 'invoice',
        typeBadge: 'Tax Invoice',
        badgeClass: 'badge-ok',
        docId: inv.invoiceNo,
        date: inv.invoiceDate,
        partyName: inv.customerName || inv.customerId,
        description: inv.notes || inv.division || 'Tax Invoice',
        amountLabel: `${currency}${roundMoney(inv.amountBeforeTax || 0).toFixed(2)}`,
        statusLabel: `${inv.status || 'Issued'} (Bal: ${currency}${roundMoney(inv.balance || 0).toFixed(2)})`
      })),
      ...state.payments.map((pay): SelectableDocRow => ({
        key: `receipt:${pay.paymentId}`,
        docType: 'receipt',
        typeBadge: 'Official Receipt',
        badgeClass: 'badge-reconciled',
        docId: pay.paymentId,
        date: pay.paymentDate,
        partyName: pay.customerName || pay.customerId || 'Customer',
        description: `Payment for ${pay.invoiceNo} (${pay.method} • ${pay.reference || 'Verified'})`,
        amountLabel: `${currency}${roundMoney(pay.amount || 0).toFixed(2)}`,
        statusLabel: pay.reconciliationStatus || 'Reconciled'
      })),
      ...state.inspections.map((ins): SelectableDocRow => ({
        key: `inspection:${ins.inspectionId}`,
        docType: 'inspection',
        typeBadge: 'Condition Report',
        badgeClass: 'badge-ok',
        docId: ins.inspectionId,
        date: ins.inspectionDate,
        partyName: ins.customerName || ins.propertyId,
        description: `${ins.inspectionType} (${ins.conditionRating || 'Good'})`,
        amountLabel: '—',
        statusLabel: ins.reportStatus || 'Issued'
      }))
    ];

    const filteredRows = this.printDocFilter === 'all'
      ? allRows
      : allRows.filter(r => r.docType === this.printDocFilter);

    const allFilteredSelected =
      filteredRows.length > 0 && filteredRows.every(r => this.selectedPrintDocKeys.has(r.key));

    const rowsHtml = filteredRows.map(r => {
      const isSelected = this.selectedPrintDocKeys.has(r.key);
      return `
        <tr class="selectable-doc-row" data-key="${r.key}" style="cursor: pointer; background: ${isSelected ? '#ecfdf5' : 'transparent'}; transition: background 0.15s ease;">
          <td style="text-align: center; width: 42px;">
            <input type="checkbox" class="doc-row-checkbox" data-key="${r.key}" ${isSelected ? 'checked' : ''} style="width: 16px; height: 16px; cursor: pointer; accent-color: #075545;" />
          </td>
          <td><span class="ops-badge ${r.badgeClass}">${r.typeBadge}</span></td>
          <td style="font-weight: 800; color: #043D33; font-family: monospace; font-size: 13px;">${r.docId}</td>
          <td>${r.date}</td>
          <td style="font-weight: 700; color: #1e293b;">${r.partyName}</td>
          <td style="color: #475569; font-size: 12px;">${r.description}</td>
          <td style="text-align: right; font-weight: 800; color: #075545;">${r.amountLabel}</td>
          <td><span style="font-size: 11px; font-weight: 600; color: #475569;">${r.statusLabel}</span></td>
          <td style="text-align: right; white-space: nowrap;">
            <button type="button" class="btn-brand-primary btn-single-doc-print" data-key="${r.key}" style="padding: 5px 12px; font-size: 11px;">
              Print PDF
            </button>
          </td>
        </tr>
      `;
    }).join('');

    return `
      <!-- Top Action & Upload Banner -->
      <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 14px; margin-bottom: 20px;">
        <div>
          <h2 style="font-size: 18px; font-weight: 800; color: #043D33; margin: 0 0 4px 0;">
            Document Generation &amp; Interactive Row Selection Suite
          </h2>
          <p style="font-size: 12px; color: #64748b; margin: 0;">
            Click any row (or checkbox) below to select Quotations, Tax Invoices, Official Receipts, or Inspection Reports and generate PDFs in one click.
          </p>
        </div>
        <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
          <button type="button" id="btnPrintSuiteUpload" class="btn-brand-outline" style="border-color: #075545; color: #075545; font-weight: 700;">
            ${icon('upload', 14)} Upload Quote / Invoice / Receipt
          </button>
          <button type="button" id="btnPrintSelectedDocs" class="btn-brand-primary" ${this.selectedPrintDocKeys.size === 0 ? 'disabled style="opacity:0.5; cursor:not-allowed;"' : ''}>
            ${icon('documents', 14)} Generate PDF for Selected (${this.selectedPrintDocKeys.size})
          </button>
        </div>
      </div>

      <!-- Filter Pills + Batch Selection Controls + Monthly Report Bar -->
      <div class="ops-card" style="padding: 16px 20px; margin-bottom: 20px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 14px;">
        <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
          <button type="button" class="btn-doc-filter ${this.printDocFilter === 'all' ? 'btn-brand-primary' : 'btn-brand-outline'}" data-filter="all" style="padding: 6px 14px; font-size: 12px; border-radius: 999px;">
            All (${allRows.length})
          </button>
          <button type="button" class="btn-doc-filter ${this.printDocFilter === 'quote' ? 'btn-brand-primary' : 'btn-brand-outline'}" data-filter="quote" style="padding: 6px 14px; font-size: 12px; border-radius: 999px;">
            Quotations (${state.quotes.length})
          </button>
          <button type="button" class="btn-doc-filter ${this.printDocFilter === 'invoice' ? 'btn-brand-primary' : 'btn-brand-outline'}" data-filter="invoice" style="padding: 6px 14px; font-size: 12px; border-radius: 999px;">
            Tax Invoices (${state.invoices.length})
          </button>
          <button type="button" class="btn-doc-filter ${this.printDocFilter === 'receipt' ? 'btn-brand-primary' : 'btn-brand-outline'}" data-filter="receipt" style="padding: 6px 14px; font-size: 12px; border-radius: 999px;">
            Official Receipts (${state.payments.length})
          </button>
          <button type="button" class="btn-doc-filter ${this.printDocFilter === 'inspection' ? 'btn-brand-primary' : 'btn-brand-outline'}" data-filter="inspection" style="padding: 6px 14px; font-size: 12px; border-radius: 999px;">
            Inspections (${state.inspections.length})
          </button>
        </div>

        <!-- Monthly Management Report Quick Generator -->
        <div style="display: flex; align-items: center; gap: 8px; background: #FAF8F5; padding: 6px 12px; border-radius: 10px; border: 1px solid #e2e8f0;">
          <span style="font-size: 11px; font-weight: 700; color: #043D33;">Monthly Report:</span>
          <select id="selectPrintMonth" style="padding: 5px 8px; border-radius: 6px; border: 1px solid #cbd5e1; font-size: 12px;">
            <option value="0">January ${state.settings.reportingYear}</option>
            <option value="1">February ${state.settings.reportingYear}</option>
            <option value="2" selected>March ${state.settings.reportingYear}</option>
            <option value="3">April ${state.settings.reportingYear}</option>
            <option value="4">May ${state.settings.reportingYear}</option>
            <option value="5">June ${state.settings.reportingYear}</option>
            <option value="6">July ${state.settings.reportingYear}</option>
            <option value="7">August ${state.settings.reportingYear}</option>
            <option value="8">September ${state.settings.reportingYear}</option>
            <option value="9">October ${state.settings.reportingYear}</option>
            <option value="10">November ${state.settings.reportingYear}</option>
            <option value="11">December ${state.settings.reportingYear}</option>
          </select>
          <button id="btnTriggerPrintMonthly" class="btn-brand-outline" style="padding: 5px 12px; font-size: 11px;">
            Print Monthly PDF
          </button>
        </div>
      </div>

      <!-- Interactive Row-Selection Table -->
      <div class="ops-table-container">
        <table class="ops-table">
          <thead>
            <tr>
              <th style="text-align: center; width: 42px;">
                <input type="checkbox" id="chkSelectAllDocs" ${allFilteredSelected ? 'checked' : ''} title="Select / Deselect All Visible Rows" style="width: 16px; height: 16px; cursor: pointer; accent-color: #075545;" />
              </th>
              <th>Document Type</th>
              <th>Document No</th>
              <th>Date</th>
              <th>Client / Party</th>
              <th>Service / Description</th>
              <th style="text-align: right;">Amount</th>
              <th>Status</th>
              <th style="text-align: right;">Quick Action</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml || this.renderEmptyStateRow(9, 'upload', 'No documents found in this view', 'Click "Upload Quote / Invoice / Receipt" above to archive or generate new documents.')}
          </tbody>
        </table>
      </div>
    `;
  }

  // ==========================================
  // EVENT BINDINGS
  // ==========================================
  private bindEvents(): void {
    // Nav Tabs
    const tabBtns = this.mountEl.querySelectorAll<HTMLButtonElement>('.ops-nav-btn');
    tabBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab as ActiveTab;
        if (tab) this.setTab(tab);
      });
    });

    // Interactive KPI Cards & Quick-Jump Buttons ([data-goto-tab])
    this.mountEl.querySelectorAll<HTMLElement>('[data-goto-tab]').forEach(el => {
      el.addEventListener('click', () => {
        const targetTab = el.getAttribute('data-goto-tab') as ActiveTab;
        if (targetTab) {
          this.setTab(targetTab);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      });
    });

    // Dashboard Quick Upload button
    document.getElementById('btnDashQuickUpload')?.addEventListener('click', () => {
      this.showSmartUploadModal('invoice');
    });

    // Global Live Table Search Input
    const searchInput = document.getElementById('inputGlobalTableSearch') as HTMLInputElement | null;
    searchInput?.addEventListener('input', () => {
      this.tableSearchQuery = searchInput.value;
      this.applyLiveTableFilter(this.tableSearchQuery);
    });

    // Top action buttons
    document.getElementById('btnPreloadDemo')?.addEventListener('click', async () => {
      const ok = await this.showConfirmDialog({
        title: 'Load Demonstration Dataset',
        message: 'Preload the verified demonstration dataset with sample transactions, jobs, and financial history?',
        confirmLabel: 'Load Demo Data'
      });
      if (ok) {
        const { createDemoState } = await import('./demo-data.ts');
        opsStore.loadState(createDemoState());
        this.showToast('Demo Dataset Loaded', 'All operational registers and 52 financial controls have been recalculated.', 'success');
      }
    });

    document.getElementById('btnResetClean')?.addEventListener('click', async () => {
      if (!opsStore.canCurrentUser('IMPORT_RESET_DATABASE')) {
        this.showToast('Access Denied', 'Only the Founder / CEO can reset the database.', 'error');
        return;
      }
      const phrase = await this.showPromptDialog({
        title: 'Reset Production Database',
        message: 'This will permanently clear all operational transactions (customers, jobs, invoices, payments, expenses) and sync the empty state to Supabase Cloud. Your immutable Audit Trail is preserved.\n\nType RESET PRODUCTION exactly to confirm:',
        placeholder: 'RESET PRODUCTION',
        confirmLabel: 'Reset Database',
        danger: true,
        required: true
      });
      if (phrase === 'RESET PRODUCTION') {
        opsStore.resetToEmpty();
        this.showToast('Production Database Reset', 'All transactional registers cleared cleanly (audit trail preserved).', 'warning');
      } else if (phrase !== null) {
        this.showToast('Reset Cancelled', 'Confirmation phrase did not match RESET PRODUCTION.', 'error');
      }
    });

    document.getElementById('btnExportJson')?.addEventListener('click', () => {
      const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(opsStore.getState(), null, 2));
      const downloadAnchor = document.createElement('a');
      downloadAnchor.setAttribute('href', dataStr);
      downloadAnchor.setAttribute('download', `Civitas_Ops_Backup_${formatYMD(new Date())}.json`);
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();
    });

    const inputImport = document.getElementById('inputImportJson') as HTMLInputElement | null;
    document.getElementById('btnImportJson')?.addEventListener('click', () => {
      inputImport?.click();
    });

    inputImport?.addEventListener('change', (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = async (event) => {
        try {
          const content = event.target?.result as string;
          const parsed = JSON.parse(content);
          const validation = opsStore.validateDataset(parsed);
          if (!validation.valid) {
            throw new Error(validation.errors.join('\n'));
          }
          const warnMsg = validation.warnings.length > 0 ? `\n\nWarnings:\n- ${validation.warnings.join('\n- ')}` : '';
          const summaryMsg = `Validated Backup Summary:\n• Customers: ${validation.summary.customerCount}\n• Jobs: ${validation.summary.jobCount}\n• Invoices: ${validation.summary.invoiceCount} (Net Revenue: GH₵${validation.summary.totalInvoicedNet.toFixed(2)})\n• Cash Receipts: GH₵${validation.summary.totalCashCollected.toFixed(2)}\n• Expenses: GH₵${validation.summary.totalExpenses.toFixed(2)}${warnMsg}\n\nRestore this backup now? (Existing audit history will be preserved.)`;
          const confirmed = await this.showConfirmDialog({
            title: 'Restore Validated Backup',
            message: summaryMsg,
            confirmLabel: 'Restore Backup',
            danger: true
          });
          if (confirmed) {
            opsStore.loadState(parsed, opsStore.getActorLabel());
            this.showToast('Backup Restored', 'Database successfully validated and restored from JSON backup.', 'success');
          }
        } catch (err: any) {
          this.showToast('Backup Import Failed', err?.message || 'Invalid JSON backup file.', 'error');
        } finally {
          if (inputImport) inputImport.value = '';
        }
      };
      reader.readAsText(file);
    });

    // Quick creation modals
    document.getElementById('btnNewCustomer')?.addEventListener('click', () => this.showNewCustomerModal());
    document.getElementById('btnNewProperty')?.addEventListener('click', () => this.showNewPropertyModal());
    document.getElementById('btnNewPropertyOps')?.addEventListener('click', () => this.showNewPropertyModal());
    document.getElementById('btnNewEnquiry')?.addEventListener('click', () => this.showNewEnquiryModal());
    document.getElementById('btnNewQuote')?.addEventListener('click', () => this.showNewQuoteModal());
    document.getElementById('btnNewJob')?.addEventListener('click', () => this.showNewJobModal());
    document.getElementById('btnNewInvoice')?.addEventListener('click', () => this.showNewInvoiceModal());
    document.getElementById('btnNewPayment')?.addEventListener('click', () => this.showNewPaymentModal());
    document.getElementById('btnNewExpense')?.addEventListener('click', () => this.showNewExpenseModal());
    document.getElementById('btnNewContractor')?.addEventListener('click', () => this.showNewContractorModal());
    document.getElementById('btnNewAssignment')?.addEventListener('click', () => this.showNewAssignmentModal());
    document.getElementById('btnNewInspection')?.addEventListener('click', () => this.showNewInspectionModal());
    document.getElementById('btnNewAsset')?.addEventListener('click', () => this.showNewAssetModal());
    document.getElementById('btnNewMaintenance')?.addEventListener('click', () => this.showLogMaintenanceModal());
    document.getElementById('btnNewRisk')?.addEventListener('click', () => this.showNewRiskModal());
    document.getElementById('btnNewIncident')?.addEventListener('click', () => this.showNewIncidentModal());

    // Inline row edits for Assets, Contractors, Jobs, Risks, Compliance & Incidents
    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-edit-asset').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        if (id) this.showEditAssetModal(id);
      });
    });
    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-maint-asset').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        if (id) this.showLogMaintenanceModal(id);
      });
    });
    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-edit-contractor').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        if (id) this.showEditContractorModal(id);
      });
    });
    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-edit-job').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        if (id) this.showEditJobModal(id);
      });
    });
    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-edit-risk').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        if (id) this.showEditRiskModal(id);
      });
    });
    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-edit-compliance').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        if (id) this.showEditComplianceModal(id);
      });
    });
    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-resolve-incident').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        if (!id) return;
        const notes = await this.showPromptDialog({
          title: `Resolve Incident ${id}`,
          message: 'Enter resolution summary and corrective action taken:',
          defaultValue: 'Investigated and resolved.',
          confirmLabel: 'Mark Resolved',
          required: true
        });
        if (notes === null) return;
        opsStore.updateIncident(id, { status: 'Resolved', resolvedDate: formatYMD(new Date()), description: `${opsStore.getState().incidents.find(i => i.incidentId === id)?.description || ''} [Resolved: ${notes}]` });
        this.showToast('Incident Resolved', `${id} marked Resolved.`, 'success');
      });
    });
    // Spotlight Command Palette trigger on topbar Ctrl+K button
    document.getElementById('badgeSearchMatchCount')?.addEventListener('click', () => {
      this.openCommandPalette();
    });

    // Customer 360° Slide-Over Drawer triggers
    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-inspect-cust').forEach(btn => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const id = btn.getAttribute('data-id');
        if (id) this.showCustomerDrawer(id);
      });
    });
    this.mountEl.querySelectorAll<HTMLTableRowElement>('.customer-row-clickable').forEach(row => {
      row.addEventListener('click', (ev) => {
        if ((ev.target as HTMLElement)?.closest('button, a, input')) return;
        const id = row.getAttribute('data-customer-id');
        if (id) this.showCustomerDrawer(id);
      });
    });

    // Theme Toggle (Civitas Ivory Light / Heritage Forest Dark)
    document.getElementById('btnToggleTheme')?.addEventListener('click', () => {
      this.darkMode = !this.darkMode;
      if (typeof document !== 'undefined') {
        document.documentElement.dataset.theme = this.darkMode ? 'dark' : 'light';
      }
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem('civitas_mos_theme', this.darkMode ? 'dark' : 'light');
      }
      this.render();
    });

    // Executive Overview Timeframe Switcher
    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-timeframe-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        const range = btn.getAttribute('data-range') as '30d' | 'quarter' | 'ytd';
        if (range) {
          this.dashboardTimeframe = range;
          this.render();
        }
      });
    });

    // Action Queue 1-Click Expense Approve
    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-queue-approve-exp').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        if (!id) return;
        try {
          opsStore.approveExpense(id, 'Approved from Executive Action Queue');
          this.showToast('Expense Approved', `${id} signed off and ready for payment.`);
        } catch (err: any) {
          this.showToast('Approval Error', err?.message || 'Could not approve expense.', 'error');
        }
      });
    });

    // Jobs Table / Kanban Board View Toggle
    document.getElementById('btnJobsViewTable')?.addEventListener('click', () => {
      this.jobsViewMode = 'table';
      this.render();
    });
    document.getElementById('btnJobsViewBoard')?.addEventListener('click', () => {
      this.jobsViewMode = 'board';
      this.render();
    });

    // Mobile Drawer Toggle
    const toggleMobileMenu = (open: boolean) => {
      this.mobileMenuOpen = open;
      document.getElementById('dashboardSidebar')?.classList.toggle('mobile-open', open);
      document.getElementById('sidebarMobileBackdrop')?.classList.toggle('mobile-open', open);
    };
    document.getElementById('btnMobileMenuToggle')?.addEventListener('click', () => toggleMobileMenu(true));
    document.getElementById('btnMobileMenuClose')?.addEventListener('click', () => toggleMobileMenu(false));
    document.getElementById('sidebarMobileBackdrop')?.addEventListener('click', () => toggleMobileMenu(false));

    // Company & Fiscal Settings Modal
    document.getElementById('btnOpenCompanySettings')?.addEventListener('click', () => {
      toggleMobileMenu(false);
      this.showCompanySettingsModal();
    });

    // PWA Install App trigger (Android/Chrome native prompt or iOS Safari guide)
    document.getElementById('btnInstallPwa')?.addEventListener('click', async () => {
      if (this.deferredInstallPrompt) {
        try {
          await this.deferredInstallPrompt.prompt();
          const choice = await this.deferredInstallPrompt.userChoice;
          if (choice.outcome === 'accepted') {
            this.deferredInstallPrompt = null;
            this.render();
          }
        } catch {
          this.showToast('Install Cancelled', 'You can install Civitas MOS anytime from your browser menu.', 'info');
        }
      } else if (this.isIosSafari) {
        await this.showConfirmDialog({
          title: 'Install Civitas MOS on iPhone / iPad',
          message: '1. Tap the Share button (square with upward arrow) at the bottom of Safari.\n2. Scroll down and tap "Add to Home Screen".\n3. Tap "Add" — Civitas MOS will open full-screen like a native app for fast Property Watch inspections.',
          confirmLabel: 'Got It',
          cancelLabel: 'Close'
        });
      }
    });

    // 1-Click Excel / CSV Exports (Lazy-loaded on demand to keep mobile initial bundle small)
    document.getElementById('btnExportMgmtCsv')?.addEventListener('click', async () => {
      const { exportManagementAccountsCsv, downloadCsvFile, datedExportName } = await import('./exports.ts');
      const csv = exportManagementAccountsCsv(opsStore.getState(), opsStore.getManagementAccounts());
      downloadCsvFile(datedExportName('Management_Accounts'), csv);
      this.showToast('Excel/CSV Exported', '12-Month Management Accounts downloaded.');
    });
    document.getElementById('btnExportInvoicesCsv')?.addEventListener('click', async () => {
      const { exportInvoicesCsv, downloadCsvFile, datedExportName } = await import('./exports.ts');
      downloadCsvFile(datedExportName('Invoices_Receivables'), exportInvoicesCsv(opsStore.getState()));
      this.showToast('Excel/CSV Exported', 'Invoices & Receivables Ageing register downloaded.');
    });
    document.getElementById('btnExportPaymentsCsv')?.addEventListener('click', async () => {
      const { exportPaymentsAndWhtCsv, downloadCsvFile, datedExportName } = await import('./exports.ts');
      downloadCsvFile(datedExportName('Receipts_GRA_WHT'), exportPaymentsAndWhtCsv(opsStore.getState()));
      this.showToast('Excel/CSV Exported', 'Cash Receipts & 7.5% GRA WHT Schedule downloaded.');
    });
    document.getElementById('btnExportExpensesCsv')?.addEventListener('click', async () => {
      const { exportExpensesCsv, downloadCsvFile, datedExportName } = await import('./exports.ts');
      downloadCsvFile(datedExportName('Expenses_Grant_Spend'), exportExpensesCsv(opsStore.getState()));
      this.showToast('Excel/CSV Exported', 'Expenses & Grant Utilisation register downloaded.');
    });
    document.getElementById('btnExportFundingCsv')?.addEventListener('click', async () => {
      const { exportFundingAndCapitalCsv, downloadCsvFile, datedExportName } = await import('./exports.ts');
      downloadCsvFile(datedExportName('Capital_Grants_Loans'), exportFundingAndCapitalCsv(opsStore.getState()));
      this.showToast('Excel/CSV Exported', 'Capital, Grants, Loans & Founder Drawings ledger downloaded.');
    });
    document.getElementById('btnExportAuditCsv')?.addEventListener('click', async () => {
      const { exportAuditLogCsv, downloadCsvFile, datedExportName } = await import('./exports.ts');
      downloadCsvFile(datedExportName('Immutable_Audit_Trail'), exportAuditLogCsv(opsStore.getState()));
      this.showToast('Excel/CSV Exported', 'Cryptographic Audit Trail exported for external review.');
    });

    // Inline Record Editing & Credit Notes / Voiding
    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-edit-inv').forEach(btn => {
      btn.addEventListener('click', () => {
        const invNo = btn.getAttribute('data-id');
        if (invNo) this.showEditInvoiceModal(invNo);
      });
    });
    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-edit-cust').forEach(btn => {
      btn.addEventListener('click', () => {
        const custId = btn.getAttribute('data-id');
        if (custId) this.showEditCustomerModal(custId);
      });
    });

    document.getElementById('btnNewUser')?.addEventListener('click', () => this.showNewUserModal());
    document.getElementById('btnTopbarAddUser')?.addEventListener('click', () => this.showNewUserModal());
    document.getElementById('btnCloudSyncControl')?.addEventListener('click', () => this.showCloudSyncModal());
    document.getElementById('btnNewFounderCapital')?.addEventListener('click', () => this.showNewFundingModal('Founder capital'));
    document.getElementById('btnNewFounderDrawing')?.addEventListener('click', () => this.showNewFundingModal('Founder drawing'));
    document.getElementById('btnNewGrantOrLoan')?.addEventListener('click', () => this.showNewFundingModal('Bank / Microfinance Loan'));
    document.getElementById('btnRunRetainerBilling')?.addEventListener('click', () => {
      try {
        const res = opsStore.runMonthlyRetainerBilling();
        if (res.invoicesCreated.length === 0) {
          this.showToast(
            'Retainer Billing Up to Date',
            `All active Civitas Care & Property Watch properties have already been billed for ${res.monthKey}.`
          );
        } else {
          this.showToast(
            `Monthly Retainers Billed (${res.monthKey})`,
            `Created ${res.jobsCreated.length} Jobs, ${res.inspectionsCreated.length} Inspections & ${res.invoicesCreated.length} Invoices totalling GH₵${res.totalBilledNet.toLocaleString('en-US', { minimumFractionDigits: 2 })}.`
          );
        }
      } catch (err: any) {
        this.showToast('Retainer Billing Failed', err?.message || 'Could not run monthly retainer billing.', 'error');
      }
    });

    // Smart Upload & Auto-Entry Modal triggers
    document.getElementById('btnSmartUploadDoc')?.addEventListener('click', () => this.showSmartUploadModal('invoice'));
    document.getElementById('btnPrintSuiteUpload')?.addEventListener('click', () => this.showSmartUploadModal('invoice'));
    document.getElementById('btnUploadInvoiceQuick')?.addEventListener('click', () => this.showSmartUploadModal('invoice'));
    document.getElementById('btnUploadReceiptQuick')?.addEventListener('click', () => this.showSmartUploadModal('payment_receipt'));

    // Document Suite Filter Pills & Interactive Row Selection
    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-doc-filter').forEach(btn => {
      btn.addEventListener('click', () => {
        const f = btn.dataset.filter as any;
        if (f) {
          this.printDocFilter = f;
          this.render();
        }
      });
    });

    const toggleDocRowSelection = (key: string) => {
      if (this.selectedPrintDocKeys.has(key)) {
        this.selectedPrintDocKeys.delete(key);
      } else {
        this.selectedPrintDocKeys.add(key);
      }
      this.render();
    };

    this.mountEl.querySelectorAll<HTMLElement>('.selectable-doc-row').forEach(row => {
      row.addEventListener('click', (ev) => {
        if ((ev.target as HTMLElement)?.closest('input, button')) return;
        const key = row.dataset.key;
        if (key) toggleDocRowSelection(key);
      });
    });

    this.mountEl.querySelectorAll<HTMLInputElement>('.doc-row-checkbox').forEach(chk => {
      chk.addEventListener('change', () => {
        const key = chk.dataset.key;
        if (key) toggleDocRowSelection(key);
      });
    });

    const selectAllChk = document.getElementById('chkSelectAllDocs') as HTMLInputElement | null;
    selectAllChk?.addEventListener('change', () => {
      const visibleCheckboxes = this.mountEl.querySelectorAll<HTMLInputElement>('.doc-row-checkbox');
      visibleCheckboxes.forEach(chk => {
        const key = chk.dataset.key;
        if (!key) return;
        if (selectAllChk.checked) {
          this.selectedPrintDocKeys.add(key);
        } else {
          this.selectedPrintDocKeys.delete(key);
        }
      });
      this.render();
    });

    document.getElementById('btnPrintSelectedDocs')?.addEventListener('click', () => {
      this.printSelectedDocuments();
    });

    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-single-doc-print').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.key;
        if (key) this.printDocumentByKey(key);
      });
    });

    // Dashboard session & governance controls
    document.getElementById('btnGoLanding')?.addEventListener('click', () => {
      this.setScreen('landing');
    });

    document.getElementById('btnLogout')?.addEventListener('click', () => {
      opsStore.logout();
      this.setScreen('login');
    });

    document.getElementById('btnToggleSandboxMode')?.addEventListener('click', async () => {
      if (opsStore.isDemoMode()) {
        opsStore.setDemoSandboxMode(false);
        opsStore.logout('Exited Demo Sandbox Mode');
        this.setScreen('login');
      } else {
        const { createDemoState } = await import('./demo-data.ts');
        opsStore.setDemoSandboxMode(true, createDemoState);
        opsStore.loginAsUser('U0001');
        this.render();
      }
    });

    const quickSwitchSelect = document.getElementById('selectQuickSwitchUser') as HTMLSelectElement | null;
    quickSwitchSelect?.addEventListener('change', () => {
      if (quickSwitchSelect.value) {
        try {
          opsStore.loginAsUser(quickSwitchSelect.value);
        } catch (err: any) {
          this.showToast('Role Switch Blocked', err?.message || 'Role switch blocked.', 'error');
        }
      }
    });

    document.querySelectorAll('.btn-switch-to-user').forEach((el) => {
      const btn = el as HTMLElement;
      btn.addEventListener('click', () => {
        const userId = btn.dataset.id;
        if (userId) {
          try {
            opsStore.loginAsUser(userId);
          } catch (err: any) {
            this.showToast('Role Switch Blocked', err?.message || 'Role switch blocked.', 'error');
          }
        }
      });
    });

    document.querySelectorAll('.btn-toggle-user-status').forEach((el) => {
      const btn = el as HTMLElement;
      btn.addEventListener('click', () => {
        const userId = btn.dataset.id;
        const currentStatus = btn.dataset.status;
        if (!userId) return;
        const nextStatus = currentStatus === 'Active' ? 'Suspended' : 'Active';
        try {
          opsStore.updateUser(userId, { status: nextStatus as any });
          this.showToast('User Status Updated', `Account ${userId} is now ${nextStatus}.`, 'success');
        } catch (err: any) {
          this.showToast('Update Failed', err?.message || 'Failed to update user status.', 'error');
        }
      });
    });

    document.querySelectorAll('.btn-reset-user-pin').forEach((el) => {
      const btn = el as HTMLElement;
      btn.addEventListener('click', async () => {
        const userId = btn.dataset.id;
        const userName = btn.dataset.name || userId;
        if (!userId) return;
        const newPin = await this.showPromptDialog({
          title: 'Reset Staff Passcode',
          message: `Enter a new security PIN / passcode for ${userName} (${userId}):`,
          placeholder: 'e.g. 4829',
          confirmLabel: 'Update Passcode',
          inputType: 'password',
          required: true,
          minLength: 4
        });
        if (!newPin || !newPin.trim()) return;
        try {
          opsStore.updateUser(userId, { pinCode: newPin.trim(), failedLoginAttempts: 0, lockedUntil: undefined });
          this.showToast('Passcode Updated', `Security passcode updated and lockout cleared for ${userName}.`, 'success');
        } catch (err: any) {
          this.showToast('Reset Failed', err?.message || 'Failed to reset passcode.', 'error');
        }
      });
    });

    document.querySelectorAll('.btn-delete-user').forEach((el) => {
      const btn = el as HTMLElement;
      btn.addEventListener('click', async () => {
        const userId = btn.dataset.id;
        const userName = btn.dataset.name || userId;
        if (!userId) return;
        const confirmed = await this.showConfirmDialog({
          title: 'Delete Staff Account',
          message: `Delete staff user account "${userName}" (${userId})? This action will be permanently recorded in the audit log.`,
          confirmLabel: 'Delete Account',
          danger: true
        });
        if (confirmed) {
          try {
            opsStore.deleteUser(userId);
            this.showToast('Account Deleted', `Staff user "${userName}" has been removed.`, 'warning');
          } catch (err: any) {
            this.showToast('Delete Failed', err?.message || 'Failed to delete user.', 'error');
          }
        }
      });
    });

    document.querySelectorAll('.btn-approve-expense').forEach((el) => {
      const btn = el as HTMLElement;
      btn.addEventListener('click', () => {
        const expId = btn.dataset.id;
        if (expId) {
          try {
            opsStore.approveExpense(expId);
            this.showToast('Expense Approved', `Expense ${expId} approved for payment.`, 'success');
          } catch (err: any) {
            this.showToast('Approval Blocked', err?.message || 'Failed to approve expense.', 'error');
          }
        }
      });
    });

    document.querySelectorAll('.btn-reject-expense').forEach((el) => {
      const btn = el as HTMLElement;
      btn.addEventListener('click', async () => {
        const expId = btn.dataset.id;
        if (expId) {
          const reason = await this.showPromptDialog({
            title: `Reject Expense ${expId}`,
            message: 'Provide the documented reason for rejecting this expense claim:',
            defaultValue: 'Insufficient supporting documentation',
            confirmLabel: 'Reject Expense',
            danger: true,
            required: true
          });
          if (!reason) return;
          try {
            opsStore.rejectExpense(expId, reason);
            this.showToast('Expense Rejected', `Expense ${expId} rejected and logged.`, 'warning');
          } catch (err: any) {
            this.showToast('Rejection Failed', err?.message || 'Failed to reject expense.', 'error');
          }
        }
      });
    });

    document.getElementById('btnLockClosePeriod')?.addEventListener('click', async () => {
      const monthSelect = document.getElementById('selectCloseMonth') as HTMLSelectElement | null;
      const monthVal = monthSelect?.value;
      if (!monthVal) return;
      const confirmed = await this.showConfirmDialog({
        title: `Close Accounting Period (${monthVal})`,
        message: `Lock and close accounting period ${monthVal}? Once closed, transactions in ${monthVal} cannot be added or modified without an authorized reopen.`,
        confirmLabel: 'Lock & Close Period',
        danger: true
      });
      if (confirmed) {
        try {
          opsStore.closePeriod(monthVal, opsStore.getActorLabel());
          this.showToast('Period Closed', `Accounting period ${monthVal} is now locked.`, 'success');
        } catch (err: any) {
          this.showToast('Close Period Failed', err?.message || 'Failed to close accounting period.', 'error');
        }
      }
    });

    document.querySelectorAll('.btn-reopen-period').forEach((el) => {
      const btn = el as HTMLElement;
      btn.addEventListener('click', async () => {
        const monthVal = btn.dataset.month;
        if (!monthVal) return;
        const reason = await this.showPromptDialog({
          title: `Reopen Period (${monthVal})`,
          message: `Enter a documented business reason to reopen closed accounting period ${monthVal} (minimum 5 characters):`,
          placeholder: 'e.g. Post-close GRA adjustment entry',
          confirmLabel: 'Reopen Period',
          danger: true,
          required: true,
          minLength: 5
        });
        if (!reason) return;
        try {
          opsStore.reopenPeriod(monthVal, reason);
          this.showToast('Period Reopened', `${monthVal} reopened and audit trail updated.`, 'warning');
        } catch (err: any) {
          this.showToast('Reopen Failed', err?.message || 'Failed to reopen period.', 'error');
        }
      });
    });

    // Streamlined Operations Workflow (Phase 6: 1-Click Progression)
    document.querySelectorAll('.btn-convert-enq-quote').forEach((el) => {
      const btn = el as HTMLElement;
      btn.addEventListener('click', () => {
        const enqId = btn.dataset.id;
        if (!enqId) return;
        try {
          const quote = opsStore.convertEnquiryToQuote(enqId);
          this.showToast('Quotation Created', `Created Quotation ${quote.quoteId} from Enquiry ${enqId}.`, 'success');
        } catch (err: any) {
          this.showToast('Conversion Failed', err?.message || 'Failed to convert enquiry to quotation.', 'error');
        }
      });
    });

    document.querySelectorAll('.btn-approve-quote-job').forEach((el) => {
      const btn = el as HTMLElement;
      btn.addEventListener('click', () => {
        const quoteId = btn.dataset.id;
        if (!quoteId) return;
        try {
          const job = opsStore.approveQuoteAndCreateJob(quoteId);
          this.showToast('Quote Approved & Job Booked', `Approved Quotation ${quoteId} and scheduled Job ${job.jobId}.`, 'success');
        } catch (err: any) {
          this.showToast('Approval Failed', err?.message || 'Failed to approve quote and schedule job.', 'error');
        }
      });
    });

    document.querySelectorAll('.btn-complete-job-invoice').forEach((el) => {
      const btn = el as HTMLElement;
      btn.addEventListener('click', () => {
        const jobId = btn.dataset.id;
        if (!jobId) return;
        try {
          const inv = opsStore.completeJobAndGenerateInvoice(jobId);
          this.showToast('Job Completed & Invoiced', `Marked Job ${jobId} complete and generated Tax Invoice ${inv.invoiceNo} for GH₵${inv.amountBeforeTax.toFixed(2)}.`, 'success');
        } catch (err: any) {
          this.showToast('Completion Failed', err?.message || 'Failed to complete job and generate invoice.', 'error');
        }
      });
    });

    document.querySelectorAll('.btn-pay-assignment').forEach((el) => {
      const btn = el as HTMLElement;
      btn.addEventListener('click', async () => {
        const asnId = btn.dataset.id;
        if (!asnId) return;
        const ref = await this.showPromptDialog({
          title: `Settle Contractor Assignment ${asnId}`,
          message: 'Enter the Mobile Money or Bank payment reference:',
          defaultValue: `MOMO-ASN-${asnId}`,
          confirmLabel: 'Confirm Settlement',
          required: true
        });
        if (!ref) return;
        try {
          opsStore.payContractorAssignment(asnId, 'Mobile money', ref);
          this.showToast('Contractor Paid', `Assignment ${asnId} settled (Ref: ${ref}).`, 'success');
        } catch (err: any) {
          this.showToast('Settlement Failed', err?.message || 'Failed to settle contractor assignment.', 'error');
        }
      });
    });

    document.querySelectorAll('.btn-pay-expense').forEach((el) => {
      const btn = el as HTMLElement;
      btn.addEventListener('click', async () => {
        const expId = btn.dataset.id;
        if (!expId) return;
        const ref = await this.showPromptDialog({
          title: `Mark Expense ${expId} Paid`,
          message: 'Enter the payment / transfer reference:',
          defaultValue: `MOMO-EXP-${expId}`,
          confirmLabel: 'Mark Paid',
          required: true
        });
        if (!ref) return;
        try {
          opsStore.markExpensePaid(expId, 'Mobile money', ref);
          this.showToast('Expense Settled', `Expense ${expId} marked Paid (Ref: ${ref}).`, 'success');
        } catch (err: any) {
          this.showToast('Settlement Failed', err?.message || 'Failed to mark expense paid.', 'error');
        }
      });
    });

    // Print triggers
    document.getElementById('btnTriggerPrintQuote')?.addEventListener('click', () => {
      const sel = (document.getElementById('selectPrintQuote') as HTMLSelectElement)?.value;
      if (sel) this.printQuote(sel);
    });

    document.getElementById('btnTriggerPrintInvoice')?.addEventListener('click', () => {
      const sel = (document.getElementById('selectPrintInvoice') as HTMLSelectElement)?.value;
      if (sel) this.printInvoice(sel);
    });

    document.getElementById('btnTriggerPrintMonthly')?.addEventListener('click', () => {
      const sel = parseInt((document.getElementById('selectPrintMonth') as HTMLSelectElement)?.value, 10);
      this.printMonthly(sel);
    });

    document.getElementById('btnTriggerPrintInspection')?.addEventListener('click', () => {
      const sel = (document.getElementById('selectPrintInspection') as HTMLSelectElement)?.value;
      if (sel) this.printInspection(sel);
    });

    // Table action print buttons
    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-print-quote').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        if (id) this.printQuote(id);
      });
    });

    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-print-inv').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        if (id) this.printInvoice(id);
      });
    });

    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-print-receipt').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        if (id) this.printReceipt(id);
      });
    });

    // WhatsApp quick actions (dynamically driven from Company Settings)
    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-whatsapp-quote').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        if (!id) return;
        const state = opsStore.getState();
        const s = state.settings;
        const quote = state.quotes.find(q => q.quoteId === id);
        if (!quote) { this.showToast('Not Found', 'Quotation could not be located.', 'error'); return; }
        const cust = state.customers.find(c => c.customerId === quote.customerId);
        const phone = cust?.phone || '';
        if (!phone) { this.showToast('Missing Phone Number', 'This customer does not have a phone number registered.', 'warning'); return; }

        const paymentLines = [
          s.mobileMoneyDetails ? `📱 *Mobile Money:* ${s.mobileMoneyDetails}` : '',
          s.bankDetails ? `🏦 *Bank Transfer:* ${s.bankDetails}` : ''
        ].filter(Boolean).join('\n');

        const message =
`*${(s.companyName || 'Civitas Estate & Maintenance').toUpperCase()}*
_${s.tagline || 'Smart Living. Sustainable Legacy.'}_
${s.address || 'Accra & Tema, Ghana'} | ${s.phone || '+233 (0) 20 952 7426'}

Hello *${cust?.customerName || quote.customerName}*,

Here is your official service quotation from ${s.companyName || 'Civitas Estate & Maintenance'}:
📄 *Quote No:* ${quote.quoteId}
📅 *Date:* ${quote.quoteDate}
💰 *Quoted Net Amount:* GH₵${roundMoney(quote.netOfDiscount || 0).toFixed(2)}

*Payment Details:*
${paymentLines || `📱 *Mobile Money:* ${s.phone}`}
Reference: ${quote.quoteId}

Please reply to this message to confirm and schedule your service!`;

        window.open(formatGhanaWhatsAppLink(phone, message), '_blank');
      });
    });

    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-whatsapp-inv').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        if (!id) return;
        const state = opsStore.getState();
        const s = state.settings;
        const inv = state.invoices.find(i => i.invoiceNo === id);
        if (!inv) { this.showToast('Not Found', 'Invoice could not be located.', 'error'); return; }
        const cust = state.customers.find(c => c.customerId === inv.customerId);
        const phone = cust?.phone || '';
        if (!phone) { this.showToast('Missing Phone Number', 'This customer does not have a phone number registered.', 'warning'); return; }

        const paymentLines = [
          s.mobileMoneyDetails ? `📱 *Mobile Money:* ${s.mobileMoneyDetails}` : '',
          s.bankDetails ? `🏦 *Bank Transfer:* ${s.bankDetails}` : ''
        ].filter(Boolean).join('\n');

        const message =
`*${(s.companyName || 'Civitas Estate & Maintenance').toUpperCase()}*
_${s.tagline || 'Smart Living. Sustainable Legacy.'}_
${s.address || 'Accra & Tema, Ghana'} | ${s.phone || '+233 (0) 20 952 7426'}

Hello *${cust?.customerName || inv.customerName}*,

Here is your tax invoice from ${s.companyName || 'Civitas Estate & Maintenance'}:
📄 *Invoice No:* ${inv.invoiceNo}
📅 *Date:* ${inv.invoiceDate}
⏰ *Due Date:* ${inv.dueDate}
💵 *Total Billed:* GH₵${roundMoney(inv.amountBeforeTax).toFixed(2)}
⚖️ *Outstanding Balance:* GH₵${roundMoney(inv.balance || 0).toFixed(2)}

*Payment Details:*
${paymentLines || `📱 *Mobile Money:* ${s.phone}`}
Reference: ${inv.invoiceNo}

Kindly share your payment confirmation or transaction ID once transferred. Thank you!`;

        window.open(formatGhanaWhatsAppLink(phone, message), '_blank');
      });
    });

    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-whatsapp-assign').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        if (!id) return;
        const state = opsStore.getState();
        const s = state.settings;
        const assign = state.assignments.find(a => a.assignmentId === id);
        if (!assign) { this.showToast('Not Found', 'Contractor assignment could not be located.', 'error'); return; }
        const contractor = state.contractors.find(c => c.contractorId === assign.contractorId);
        const phone = contractor?.phone || '';
        if (!phone) { this.showToast('Missing Phone Number', 'This contractor does not have a phone number registered.', 'warning'); return; }
        const job = state.jobs.find(j => j.jobId === assign.jobId);
        const prop = state.properties.find(p => p.propertyId === job?.propertyId);

        const message =
`*${(s.companyName || 'Civitas Estate & Maintenance').toUpperCase()} - FIELD DISPATCH*
Hello *${assign.contractorName}*, you have an assignment scheduled:

🛠️ *Job ID:* ${assign.jobId}
📋 *Assignment:* ${assign.assignmentId}
📅 *Date:* ${assign.assignmentDate}
🔧 *Trade:* ${assign.trade || 'General'}
📍 *Property Location:* ${prop ? `${prop.addressOrDescription}, ${prop.area}` : 'Accra/Tema area'}
💵 *Agreed Pay:* GH₵${roundMoney(assign.amount || 0).toFixed(2)}

Please confirm receipt, arrive on time with proper PPE & tools, and contact the operations coordinator upon arrival on site.`;

        window.open(formatGhanaWhatsAppLink(phone, message), '_blank');
      });
    });

    // Payment reconciliation toggle
    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-toggle-pay-recon').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        if (!id) return;
        const p = opsStore.getState().payments.find(item => item.paymentId === id);
        if (!p) return;
        const nextStatus = p.reconciliationStatus === 'Reconciled' ? 'Unreconciled' : 'Reconciled';
        opsStore.updatePayment(id, { reconciliationStatus: nextStatus });
      });
    });

    // Property inspection print & WhatsApp
    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-print-inspection-item').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        if (id) this.printInspection(id);
      });
    });

    this.mountEl.querySelectorAll<HTMLButtonElement>('.btn-whatsapp-inspection').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        if (!id) return;
        const state = opsStore.getState();
        const s = state.settings;
        const ins = state.inspections.find(i => i.inspectionId === id);
        if (!ins) { this.showToast('Not Found', 'Inspection report could not be located.', 'error'); return; }
        const prop = state.properties.find(p => p.propertyId === ins.propertyId);
        const cust = state.customers.find(c => c.customerId === prop?.customerId);
        const phone = cust?.phone || '';
        if (!phone) { this.showToast('Missing Phone Number', 'This property owner does not have a phone number registered.', 'warning'); return; }

        const message =
`*${(s.companyName || 'Civitas Estate & Maintenance').toUpperCase()} - PROPERTY WATCH*
_${s.tagline || 'Smart Living. Sustainable Legacy.'}_
${s.address || 'Accra & Tema, Ghana'} | ${s.phone || '+233 (0) 20 952 7426'}

Hello *${cust?.customerName || 'Property Owner'}*,

Your latest Property Watch walkthrough report has been completed:
📋 *Report ID:* ${ins.inspectionId}
📅 *Date:* ${ins.inspectionDate}
📍 *Property:* ${prop ? `${prop.addressOrDescription}, ${prop.area}` : 'Your property'}
⭐ *Overall Condition Rating:* ${ins.conditionRating || 'Evaluated'}

*Area Summary:*
• Roof & Ceilings: ${ins.roofAndCeiling || 'Good'}
• Plumbing: ${ins.plumbing || 'Good'}
• Electrical: ${ins.electrical || 'Good'}
• Doors & Windows: ${ins.doorsLocksWindows || 'Good'}
• Compound & Exterior: ${ins.compoundAndExterior || 'Good'}

${ins.photosFolderReference ? `📸 *Photos & Media Link:* ${ins.photosFolderReference}\n` : ''}
${ins.observations ? `📝 *Observations:* ${ins.observations}\n` : ''}
${ins.recommendations ? `💡 *Recommendations:* ${ins.recommendations}\n` : ''}
An official PDF condition report is available upon request. Thank you for choosing ${s.companyName || 'Civitas Estate & Maintenance'}!`;

        window.open(formatGhanaWhatsAppLink(phone, message), '_blank');
      });
    });
  }

  // ==========================================
  // PRINT EXECUTION (Lazy-loaded PDF templates for fast mobile startup)
  // ==========================================
  private async printQuote(quoteId: string): Promise<void> {
    const state = opsStore.getState();
    const q = state.quotes.find(item => item.quoteId === quoteId);
    if (!q) { this.showToast('Not Found', 'Quotation could not be found.', 'error'); return; }
    const preWin = window.open('', '_blank');
    const { renderPrintQuoteHtml } = await import('./reports.ts');
    const c = state.customers.find(item => item.customerId === q.customerId) || {
      customerId: q.customerId,
      customerName: q.customerName || 'Client',
      phone: '',
      email: '',
      area: 'East Legon'
    } as Customer;
    const p = state.properties.find(item => item.propertyId === q.propertyId);

    const html = renderPrintQuoteHtml(q, state.quoteLines, c, p, state.settings);
    this.openPrintWindow(html, preWin);
  }

  private async printInvoice(invoiceNo: string): Promise<void> {
    const state = opsStore.getState();
    const inv = state.invoices.find(item => item.invoiceNo === invoiceNo);
    if (!inv) { this.showToast('Not Found', 'Invoice could not be found.', 'error'); return; }
    const preWin = window.open('', '_blank');
    const { renderPrintInvoiceHtml } = await import('./reports.ts');
    const c: Customer = state.customers.find(item => item.customerId === inv.customerId) || {
      customerId: inv.customerId,
      customerName: inv.customerName || 'Client',
      category: 'Homeowner',
      phone: '',
      email: '',
      preferredChannel: 'WhatsApp',
      area: 'Other Accra',
      leadSource: 'Referral',
      dateAcquired: '',
      relationshipOwner: 'Founder/CEO',
      consentRecorded: 'Yes',
      closed: 'No'
    };

    const html = renderPrintInvoiceHtml(inv, c, state.payments, state.settings);
    this.openPrintWindow(html, preWin);
  }

  private async printMonthly(monthIdx: number): Promise<void> {
    const preWin = window.open('', '_blank');
    const { renderPrintMonthlyReportHtml } = await import('./reports.ts');
    const state = opsStore.getState();
    const mgmt = opsStore.getManagementAccounts();
    const m = mgmt.months[monthIdx] || mgmt.months[0];
    const evalData = opsStore.getChecksEvaluation();

    const html = renderPrintMonthlyReportHtml(m, state.settings.reportingYear, state.settings, evalData.itemsNeedingAttention);
    this.openPrintWindow(html, preWin);
  }

  private async printInspection(inspectionId: string): Promise<void> {
    const state = opsStore.getState();
    const ins = state.inspections.find(item => item.inspectionId === inspectionId);
    if (!ins) { this.showToast('Not Found', 'Inspection report could not be found.', 'error'); return; }
    const preWin = window.open('', '_blank');
    const { renderPrintInspectionHtml } = await import('./reports.ts');
    const p = state.properties.find(item => item.propertyId === ins.propertyId);
    const c = p ? state.customers.find(item => item.customerId === p.customerId) : undefined;

    const html = renderPrintInspectionHtml(ins, p, c, state.settings);
    this.openPrintWindow(html, preWin);
  }

  private async printReceipt(paymentId: string): Promise<void> {
    const state = opsStore.getState();
    const pay = state.payments.find(item => item.paymentId === paymentId);
    if (!pay) { this.showToast('Not Found', 'Payment receipt could not be found.', 'error'); return; }
    const preWin = window.open('', '_blank');
    const { renderPrintReceiptHtml } = await import('./reports.ts');
    const inv = state.invoices.find(item => item.invoiceNo === pay.invoiceNo);
    const c: Customer = state.customers.find(item => item.customerId === (pay.customerId || inv?.customerId)) || {
      customerId: pay.customerId || 'C0001',
      customerName: pay.customerName || inv?.customerName || 'Valued Client',
      category: 'Homeowner',
      phone: '',
      email: '',
      preferredChannel: 'WhatsApp',
      area: 'East Legon',
      leadSource: 'WhatsApp',
      dateAcquired: '',
      relationshipOwner: 'Founder/CEO',
      consentRecorded: 'Yes',
      closed: 'No'
    };

    const html = renderPrintReceiptHtml(pay, inv, c, state.settings);
    this.openPrintWindow(html, preWin);
  }

  private async buildDocumentHtmlByKey(key: string): Promise<string | null> {
    const reports = await import('./reports.ts');
    const [type, id] = key.split(':');
    const state = opsStore.getState();
    if (type === 'quote') {
      const q = state.quotes.find(item => item.quoteId === id);
      if (!q) return null;
      const c = state.customers.find(item => item.customerId === q.customerId) || ({
        customerId: q.customerId,
        customerName: q.customerName || 'Client',
        phone: '',
        email: '',
        area: 'East Legon'
      } as Customer);
      const p = state.properties.find(item => item.propertyId === q.propertyId);
      return reports.renderPrintQuoteHtml(q, state.quoteLines, c, p, state.settings);
    }
    if (type === 'invoice') {
      const inv = state.invoices.find(item => item.invoiceNo === id);
      if (!inv) return null;
      const c: Customer = state.customers.find(item => item.customerId === inv.customerId) || {
        customerId: inv.customerId,
        customerName: inv.customerName || 'Client',
        category: 'Homeowner',
        phone: '',
        email: '',
        preferredChannel: 'WhatsApp',
        area: 'Other Accra',
        leadSource: 'Referral',
        dateAcquired: '',
        relationshipOwner: 'Founder/CEO',
        consentRecorded: 'Yes',
        closed: 'No'
      };
      return reports.renderPrintInvoiceHtml(inv, c, state.payments, state.settings);
    }
    if (type === 'receipt') {
      const pay = state.payments.find(item => item.paymentId === id);
      if (!pay) return null;
      const inv = state.invoices.find(item => item.invoiceNo === pay.invoiceNo);
      const c: Customer = state.customers.find(item => item.customerId === (pay.customerId || inv?.customerId)) || {
        customerId: pay.customerId || 'C0001',
        customerName: pay.customerName || inv?.customerName || 'Valued Client',
        category: 'Homeowner',
        phone: '',
        email: '',
        preferredChannel: 'WhatsApp',
        area: 'East Legon',
        leadSource: 'WhatsApp',
        dateAcquired: '',
        relationshipOwner: 'Founder/CEO',
        consentRecorded: 'Yes',
        closed: 'No'
      };
      return reports.renderPrintReceiptHtml(pay, inv, c, state.settings);
    }
    if (type === 'inspection') {
      const ins = state.inspections.find(item => item.inspectionId === id);
      if (!ins) return null;
      const p = state.properties.find(item => item.propertyId === ins.propertyId);
      const c = p ? state.customers.find(item => item.customerId === p.customerId) : undefined;
      return reports.renderPrintInspectionHtml(ins, p, c, state.settings);
    }
    return null;
  }

  private async printDocumentByKey(key: string): Promise<void> {
    const preWin = window.open('', '_blank');
    const html = await this.buildDocumentHtmlByKey(key);
    if (html) {
      this.openPrintWindow(html, preWin);
    } else if (preWin) {
      preWin.close();
    }
  }

  private async printSelectedDocuments(): Promise<void> {
    if (this.selectedPrintDocKeys.size === 0) {
      this.showToast('No Rows Selected', 'Select at least one document row before generating a batch PDF.', 'warning');
      return;
    }
    const preWin = window.open('', '_blank');
    const pages: string[] = [];
    for (const key of this.selectedPrintDocKeys) {
      const html = await this.buildDocumentHtmlByKey(key);
      if (html) pages.push(html);
    }
    if (pages.length === 0) {
      preWin?.close();
      return;
    }
    const combinedHtml = pages.join('<div style="page-break-after: always; height: 24px;"></div>');
    this.openPrintWindow(combinedHtml, preWin);
  }

  private openPrintWindow(html: string, preOpenedWin?: Window | null): void {
    const printWin = preOpenedWin ?? window.open('', '_blank');
    if (!printWin) {
      // Fallback in-page
      const printArea = document.getElementById('printArea');
      if (printArea) {
        printArea.innerHTML = html;
        printArea.style.display = 'block';
        window.print();
        printArea.style.display = 'none';
      }
      return;
    }
    printWin.document.open();
    printWin.document.write(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>Civitas Document Print</title>
        <style>
          @page { size: A4; margin: 15mm; }
          body { margin: 0; background: #ffffff; }
        </style>
      </head>
      <body>
        ${html}
      </body>
      </html>
    `);
    printWin.document.close();
    printWin.focus();
    setTimeout(() => {
      try {
        printWin.print();
      } catch {
        // ignore if popup was closed
      }
    }, 250);
  }

  // ==========================================
  // QUICK TRANSACTION MODALS
  // ==========================================
  private showNewCustomerModal(): void {
    const nextId = opsStore.nextCustomerId();
    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content">
          <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 16px 0;">Register New Customer (${nextId})</h3>
          <form id="formNewCustomer">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Customer Name *</label>
                <input type="text" id="custName" required style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Category</label>
                <select id="custCat" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  <option value="Homeowner">Homeowner</option>
                  <option value="Landlord">Landlord</option>
                  <option value="Tenant">Tenant</option>
                  <option value="Short-let operator">Short-let operator</option>
                  <option value="Diaspora owner">Diaspora owner</option>
                  <option value="Small business">Small business</option>
                </select>
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Phone (WhatsApp) *</label>
                <input type="text" id="custPhone" required placeholder="+233 24 000 0000" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Email</label>
                <input type="email" id="custEmail" placeholder="client@example.com" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Area</label>
                <select id="custArea" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  <option value="East Legon">East Legon</option>
                  <option value="Spintex">Spintex</option>
                  <option value="Adenta">Adenta</option>
                  <option value="Tema Community 25">Tema Community 25</option>
                  <option value="Airport Residential">Airport Residential</option>
                  <option value="Other Accra">Other Accra</option>
                  <option value="Other Tema">Other Tema</option>
                </select>
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Lead Source</label>
                <select id="custSource" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  <option value="WhatsApp">WhatsApp</option>
                  <option value="Telephone">Telephone</option>
                  <option value="Referral">Referral</option>
                  <option value="Website">Website</option>
                  <option value="Social media">Social media</option>
                </select>
              </div>
            </div>
            <div style="margin-bottom: 16px;">
              <label style="font-size: 12px; font-weight: 700; color: #475569;">Consent Recorded</label>
              <select id="custConsent" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                <option value="Yes">Yes (Consent recorded to store details)</option>
                <option value="No">No</option>
              </select>
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 10px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-brand-primary">Save Customer</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      document.getElementById('formNewCustomer')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const c: Customer = {
          customerId: nextId,
          customerName: (document.getElementById('custName') as HTMLInputElement).value,
          category: (document.getElementById('custCat') as HTMLSelectElement).value as any,
          phone: (document.getElementById('custPhone') as HTMLInputElement).value,
          email: (document.getElementById('custEmail') as HTMLInputElement).value,
          preferredChannel: 'WhatsApp',
          area: (document.getElementById('custArea') as HTMLSelectElement).value as any,
          leadSource: (document.getElementById('custSource') as HTMLSelectElement).value as any,
          dateAcquired: formatYMD(new Date()),
          relationshipOwner: 'Founder/CEO',
          consentRecorded: (document.getElementById('custConsent') as HTMLSelectElement).value as any,
          closed: 'No'
        };
        opsStore.addCustomer(c);
        this.closeModal();
      });
    });
  }

  private showNewEnquiryModal(): void {
    const nextId = opsStore.nextEnquiryId();
    const state = opsStore.getState();
    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content">
          <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 16px 0;">Log Sales Enquiry (${nextId})</h3>
          <form id="formNewEnquiry">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Contact Name *</label>
                <input type="text" id="enqContact" required style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Phone Number *</label>
                <input type="text" id="enqPhone" required style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Link Existing Customer (Optional)</label>
                <select id="enqCustomer" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  <option value="">None (New Prospect)</option>
                  ${state.customers.map(c => `<option value="${c.customerId}">${c.customerName}</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Lead Source</label>
                <select id="enqSource" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  <option value="WhatsApp">WhatsApp</option>
                  <option value="Telephone">Telephone</option>
                  <option value="Referral">Referral</option>
                  <option value="Website">Website</option>
                  <option value="Social media">Social media</option>
                  <option value="Google">Google</option>
                </select>
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Service Interest</label>
                <input type="text" id="enqInterest" placeholder="e.g. Deep cleaning, leak fix" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Service Area</label>
                <select id="enqArea" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  <option value="East Legon">East Legon</option>
                  <option value="Spintex">Spintex</option>
                  <option value="Adenta">Adenta</option>
                  <option value="Tema Community 25">Tema Community 25</option>
                  <option value="Other Accra">Other Accra</option>
                </select>
              </div>
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 10px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-brand-primary">Log Enquiry</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      document.getElementById('formNewEnquiry')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const e: Enquiry = {
          enquiryId: nextId,
          enquiryDate: formatYMD(new Date()),
          contactName: (document.getElementById('enqContact') as HTMLInputElement).value,
          phone: (document.getElementById('enqPhone') as HTMLInputElement).value,
          customerId: (document.getElementById('enqCustomer') as HTMLSelectElement).value || undefined,
          leadSource: (document.getElementById('enqSource') as HTMLSelectElement).value as any,
          serviceInterest: (document.getElementById('enqInterest') as HTMLInputElement).value,
          area: (document.getElementById('enqArea') as HTMLSelectElement).value as any,
          stage: 'New Enquiry',
          qualified: 'Yes',
          owner: 'Founder/CEO'
        };
        opsStore.addEnquiry(e);
        this.closeModal();
      });
    });
  }

  private showNewQuoteModal(): void {
    const nextId = opsStore.nextQuoteId();
    const state = opsStore.getState();
    if (state.customers.length === 0) {
      this.showToast('Add a Customer First', 'Register at least one Customer before creating a Quotation.', 'error');
      this.showNewCustomerModal();
      return;
    }
    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content">
          <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 16px 0;">Prepare Quotation (${nextId})</h3>
          <form id="formNewQuote">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Customer *</label>
                <select id="quoteCust" required style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  ${state.customers.map(c => `<option value="${c.customerId}">${c.customerName}</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Primary Catalogue Service *</label>
                <select id="quoteService" required style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  ${state.services.map(s => `<option value="${s.serviceId}">${s.service} (GH₵${s.standardPrice})</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Quantity</label>
                <input type="number" id="quoteQty" value="1" min="1" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Discount (GH₵)</label>
                <input type="number" id="quoteDiscount" value="0" min="0" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
              </div>
            </div>
            <div style="margin-bottom: 16px;">
              <label style="font-size: 12px; font-weight: 700; color: #475569;">Scope / Custom Description</label>
              <textarea id="quoteDesc" rows="2" placeholder="Specific areas, room layout, or inclusions" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;"></textarea>
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 10px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-brand-primary">Generate Quotation</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      document.getElementById('formNewQuote')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const custId = (document.getElementById('quoteCust') as HTMLSelectElement).value;
        const serviceId = (document.getElementById('quoteService') as HTMLSelectElement).value;
        const qty = parseInt((document.getElementById('quoteQty') as HTMLInputElement).value, 10) || 1;
        const discount = parseFloat((document.getElementById('quoteDiscount') as HTMLInputElement).value) || 0;
        const desc = (document.getElementById('quoteDesc') as HTMLTextAreaElement).value;

        const q: Quote = {
          quoteId: nextId,
          quoteDate: formatYMD(new Date()),
          customerId: custId,
          preparedBy: 'Founder/CEO',
          status: 'Sent',
          discountAmount: discount,
          discountApproval: discount > 0 ? 'Approved' : 'Not required'
        };

        const line = {
          quoteId: nextId,
          serviceId,
          customDescription: desc,
          quantity: qty
        };

        opsStore.addQuoteWithLines(q, [line]);
        this.closeModal();
      });
    });
  }

  private showNewJobModal(): void {
    const nextId = opsStore.nextJobId();
    const state = opsStore.getState();
    if (state.customers.length === 0) {
      this.showToast('Add a Customer First', 'Register at least one Customer before booking a Service Job.', 'error');
      this.showNewCustomerModal();
      return;
    }
    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content">
          <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 16px 0;">Book New Service Job (${nextId})</h3>
          <form id="formNewJob">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Customer *</label>
                <select id="jobCust" required style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  ${state.customers.map(c => `<option value="${c.customerId}">${c.customerName}</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Service Item *</label>
                <select id="jobService" required style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  ${state.services.map(s => `<option value="${s.serviceId}">${s.service} (GH₵${s.standardPrice})</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Scheduled Date *</label>
                <input type="date" id="jobSchedDate" required value="${formatYMD(new Date())}" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Agreed Quoted Amount (GH₵)</label>
                <input type="number" id="jobAmount" min="0" step="0.01" placeholder="Standard price or quote" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
              </div>
            </div>
            <div style="margin-bottom: 16px;">
              <label style="font-size: 12px; font-weight: 700; color: #475569;">Job Description</label>
              <textarea id="jobDesc" rows="2" placeholder="Specific property instructions" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;"></textarea>
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 10px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-brand-primary">Book Job</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      document.getElementById('formNewJob')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const sId = (document.getElementById('jobService') as HTMLSelectElement).value;
        const sObj = state.services.find(s => s.serviceId === sId);
        const quotedAmt = parseFloat((document.getElementById('jobAmount') as HTMLInputElement).value) || (sObj ? sObj.standardPrice : 300);

        const j: Job = {
          jobId: nextId,
          customerId: (document.getElementById('jobCust') as HTMLSelectElement).value,
          serviceId: sId,
          description: (document.getElementById('jobDesc') as HTMLTextAreaElement).value,
          requestDate: formatYMD(new Date()),
          scheduledDate: (document.getElementById('jobSchedDate') as HTMLInputElement).value,
          status: 'Scheduled',
          manualQuotedAmount: quotedAmt,
          estimatedLabour: sObj ? sObj.standardDirectCost * 0.6 : 100,
          estimatedMaterials: sObj ? sObj.standardDirectCost * 0.3 : 50,
          estimatedTransport: sObj ? sObj.standardDirectCost * 0.1 : 30
        };

        opsStore.addJob(j);
        this.closeModal();
      });
    });
  }

  private showNewInvoiceModal(): void {
    const nextNo = opsStore.nextInvoiceNo();
    const state = opsStore.getState();
    if (state.customers.length === 0) {
      this.showToast('Add a Customer First', 'Register at least one Customer before issuing a Tax Invoice.', 'error');
      this.showNewCustomerModal();
      return;
    }
    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content">
          <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 16px 0;">Create Invoice (${nextNo})</h3>
          <form id="formNewInvoice">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Customer *</label>
                <select id="invCust" required style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  ${state.customers.map(c => `<option value="${c.customerId}">${c.customerName}</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Link Job (Optional)</label>
                <select id="invJob" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  <option value="">No linked job (Direct billing)</option>
                  ${state.jobs.map(j => `<option value="${j.jobId}">Job ${j.jobId} &bull; ${j.customerName} (${j.description || 'Job'})</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Amount Before Tax (GH₵) *</label>
                <input type="number" id="invAmount" required min="1" step="0.01" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Payment Terms (Days)</label>
                <input type="number" id="invTerms" min="0" step="1" value="${state.settings.defaultPaymentTermsDays}" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
              </div>
            </div>
            <div style="margin-bottom: 16px;">
              <label style="font-size: 12px; font-weight: 700; color: #475569;">Notes / Billing Description</label>
              <input type="text" id="invNotes" placeholder="Service billing details" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 10px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-brand-primary">Issue Invoice</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      document.getElementById('formNewInvoice')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const amt = parseFloat((document.getElementById('invAmount') as HTMLInputElement).value);
        const inv: Invoice = {
          invoiceNo: nextNo,
          customerId: (document.getElementById('invCust') as HTMLSelectElement).value,
          jobId: (document.getElementById('invJob') as HTMLSelectElement).value || undefined,
          invoiceDate: formatYMD(new Date()),
          termsDays: parseInt((document.getElementById('invTerms') as HTMLInputElement).value, 10) || 7,
          amountBeforeTax: amt,
          cancelled: 'No',
          notes: (document.getElementById('invNotes') as HTMLInputElement).value
        };
        opsStore.addInvoice(inv);
        this.closeModal();
      });
    });
  }

  private showNewPaymentModal(): void {
    const nextId = opsStore.nextPaymentId();
    const state = opsStore.getState();
    const openInvoices = state.invoices.filter(i => (i.balance || 0) > 0);
    if (openInvoices.length === 0) {
      this.showToast('No Open Invoices', 'All invoices are currently paid, or no invoice has been issued yet. Create an Invoice first.', 'error');
      return;
    }
    const defaultBal = openInvoices[0]?.balance || 0;

    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content" style="max-width: 620px;">
          <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 6px 0;">Record Cash Receipt (${nextId})</h3>
          <p style="font-size: 12px; color: var(--text-muted); margin: 0 0 14px 0;">Cash received is recorded here only, never from invoices. Supports Ghana GRA 7.5% Withholding Tax (WHT) at source.</p>
          <form id="formNewPayment">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Target Invoice *</label>
                <select id="payInvoice" required style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  ${openInvoices.map(i => `<option value="${i.invoiceNo}" data-balance="${i.balance}">${i.invoiceNo} &bull; ${i.customerName} (Bal: GH₵${(i.balance || 0).toFixed(2)})</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Gross Invoice Amount Settled (GH₵) *</label>
                <input type="number" id="payAmount" required min="0.01" step="0.01" value="${defaultBal > 0 ? defaultBal.toFixed(2) : ''}" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px; font-weight: 700;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Payment Method</label>
                <select id="payMethod" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  <option value="Mobile money">Mobile money</option>
                  <option value="Bank transfer">Bank transfer</option>
                  <option value="Cash">Cash</option>
                </select>
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Transaction Reference *</label>
                <input type="text" id="payRef" required placeholder="MoMo / Bank transaction reference" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
              </div>
            </div>

            <!-- Ghana GRA Withholding Tax (WHT 7.5%) Section -->
            <div style="background: var(--civ-surface-subtle); border: 1px solid var(--civ-border-subtle); border-radius: 8px; padding: 12px 14px; margin-bottom: 14px;">
              <label style="display: flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 700; color: #0f172a; cursor: pointer;">
                <input type="checkbox" id="payWhtToggle" style="width: 15px; height: 15px; accent-color: #075545;">
                Corporate / Institutional Client Deducted 7.5% GRA Withholding Tax (WHT) at Source
              </label>
              <div id="payWhtFields" style="display: none; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 10px;">
                <div>
                  <label style="font-size: 11px; font-weight: 700; color: #475569;">GRA WHT Deducted (7.5% Default, GH₵)</label>
                  <input type="number" id="payWhtAmt" min="0" step="0.01" value="0.00" style="width: 100%; padding: 7px; border: 1px solid #cbd5e1; border-radius: 4px;">
                </div>
                <div>
                  <label style="font-size: 11px; font-weight: 700; color: #475569;">GRA WHT Credit Certificate Ref</label>
                  <input type="text" id="payWhtCert" placeholder="e.g. GRA-WHT-2026-0091" style="width: 100%; padding: 7px; border: 1px solid #cbd5e1; border-radius: 4px;">
                </div>
              </div>
              <div id="payWhtSummary" style="display: none; margin-top: 8px; font-size: 11.5px; color: var(--civ-brand-text); background: var(--civ-surface-green); border: 1px solid var(--civ-border-green); padding: 8px 10px; border-radius: 6px;">
              </div>
            </div>

            <div style="display: flex; justify-content: flex-end; gap: 10px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-brand-primary">Record Payment</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      const invSel = document.getElementById('payInvoice') as HTMLSelectElement;
      const amtInput = document.getElementById('payAmount') as HTMLInputElement;
      const whtToggle = document.getElementById('payWhtToggle') as HTMLInputElement;
      const whtFields = document.getElementById('payWhtFields') as HTMLElement;
      const whtAmtInput = document.getElementById('payWhtAmt') as HTMLInputElement;
      const whtSummary = document.getElementById('payWhtSummary') as HTMLElement;

      const refreshWhtCalc = (recalc75 = false) => {
        const gross = parseFloat(amtInput.value) || 0;
        if (!whtToggle.checked) {
          whtFields.style.display = 'none';
          whtSummary.style.display = 'none';
          whtAmtInput.value = '0.00';
          return;
        }
        whtFields.style.display = 'grid';
        whtSummary.style.display = 'block';
        if (recalc75) {
          whtAmtInput.value = roundMoney(gross * 0.075).toFixed(2);
        }
        const wht = parseFloat(whtAmtInput.value) || 0;
        const netCash = roundMoney(Math.max(0, gross - wht));
        whtSummary.innerHTML = `<strong>Double-Entry WHT Settlement:</strong> Invoice settled by <strong>GH₵${gross.toFixed(2)}</strong> &bull; GRA WHT Credit booked: <strong>GH₵${wht.toFixed(2)}</strong> &bull; Net Bank/MoMo Cash Deposited: <strong>GH₵${netCash.toFixed(2)}</strong>`;
      };

      invSel?.addEventListener('change', () => {
        const opt = invSel.selectedOptions[0];
        const bal = parseFloat(opt?.getAttribute('data-balance') || '0');
        if (bal > 0) {
          amtInput.value = bal.toFixed(2);
          refreshWhtCalc(true);
        }
      });

      amtInput?.addEventListener('input', () => refreshWhtCalc(true));
      whtToggle?.addEventListener('change', () => refreshWhtCalc(true));
      whtAmtInput?.addEventListener('input', () => refreshWhtCalc(false));

      document.getElementById('formNewPayment')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        try {
          const grossAmt = parseFloat(amtInput.value);
          const whtAmt = whtToggle.checked ? (parseFloat(whtAmtInput.value) || 0) : 0;
          const whtCert = (document.getElementById('payWhtCert') as HTMLInputElement)?.value.trim();

          const p: Payment = {
            paymentId: nextId,
            paymentDate: formatYMD(new Date()),
            invoiceNo: invSel.value,
            amount: grossAmt,
            method: (document.getElementById('payMethod') as HTMLSelectElement).value as any,
            reference: (document.getElementById('payRef') as HTMLInputElement).value,
            receivedBy: 'Founder/CEO',
            reconciliationStatus: 'Unreconciled'
          };
          opsStore.addPayment(p, 'Founder/CEO', whtAmt, whtCert);
          this.closeModal();
          this.showToast(
            'Payment Recorded',
            whtAmt > 0
              ? `${nextId} settled GH₵${grossAmt.toFixed(2)} (Net Cash: GH₵${roundMoney(grossAmt - whtAmt).toFixed(2)}, GRA WHT: GH₵${whtAmt.toFixed(2)}).`
              : `${nextId} of GH₵${grossAmt.toFixed(2)} recorded for ${p.invoiceNo}.`
          );
        } catch (err: any) {
          this.showToast('Payment Failed', err?.message || 'Could not record payment.', 'error');
        }
      });
    });
  }

  private showNewExpenseModal(): void {
    const nextId = opsStore.nextExpenseId();
    const state = opsStore.getState();
    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content">
          <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 16px 0;">Record Operating / Direct Expense (${nextId})</h3>
          <p style="font-size: 12px; color: var(--text-muted); margin: 0 0 14px 0;">Field labour is not recorded here (use Assignments). Direct costs must carry a Job ID.</p>
          <form id="formNewExpense">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Supplier / Vendor *</label>
                <input type="text" id="expSupplier" required style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Amount (GH₵) *</label>
                <input type="number" id="expAmount" required min="0.01" step="0.01" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Expense Category *</label>
                <select id="expCategory" required style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  <option value="Direct materials">Direct materials (Job supplies)</option>
                  <option value="Direct transport">Direct transport (Job travel)</option>
                  <option value="Marketing and customer acquisition">Marketing and customer acquisition</option>
                  <option value="Workforce training and safety">Workforce training and safety</option>
                  <option value="Administration and communication">Administration and communication</option>
                  <option value="Equipment (capital)">Equipment (capital)</option>
                  <option value="Digital operations">Digital operations</option>
                  <option value="Salaries and employer pension">Salaries and employer pension</option>
                </select>
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Link Job (Required for Direct costs)</label>
                <select id="expJob" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  <option value="">None (Overhead running cost)</option>
                  ${state.jobs.map(j => `<option value="${j.jobId}">Job ${j.jobId} &bull; ${j.customerName}</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Receipt Reference *</label>
                <input type="text" id="expEvidence" required placeholder="Receipt # or photo doc reference" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Funding Source</label>
                <select id="expFunding" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  <option value="Operations (customer receipts)">Operations (customer receipts)</option>
                  <option value="Own funds">Own funds (Founder Capital)</option>
                  <option value="NEIP funding">NEIP funding (Restricted Grant)</option>
                  <option value="Other Grant / Donor">Other Grant / Donor (Restricted)</option>
                  <option value="Loan facility">Loan facility</option>
                </select>
              </div>
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 10px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-brand-primary">Record Expense</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      document.getElementById('formNewExpense')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const amt = parseFloat((document.getElementById('expAmount') as HTMLInputElement).value);
        const isCEO = opsStore.getCurrentUser()?.role === 'Founder / CEO';
        const needsApproval = amt > state.settings.spendingApprovalThreshold;
        const e: Expense = {
          expenseId: nextId,
          expenseDate: formatYMD(new Date()),
          supplier: (document.getElementById('expSupplier') as HTMLInputElement).value,
          category: (document.getElementById('expCategory') as HTMLSelectElement).value as any,
          jobId: (document.getElementById('expJob') as HTMLSelectElement).value || undefined,
          amount: amt,
          paymentMethod: 'Mobile money',
          paymentStatus: 'Paid',
          approvalStatus: needsApproval ? (isCEO ? 'Approved' : 'Pending') : 'Not required',
          approvedBy: needsApproval && isCEO ? opsStore.getActorLabel() : undefined,
          evidenceReference: (document.getElementById('expEvidence') as HTMLInputElement).value,
          fundingSource: (document.getElementById('expFunding') as HTMLSelectElement).value as any
        };
        opsStore.addExpense(e);
        this.closeModal();
      });
    });
  }

  private showNewAssignmentModal(): void {
    const nextId = opsStore.nextAssignmentId();
    const state = opsStore.getState();
    if (state.jobs.length === 0) {
      this.showToast('Book a Job First', 'Create a Service Job before assigning a Field Professional.', 'error');
      return;
    }
    if (state.contractors.length === 0) {
      this.showToast('Add a Field Professional First', 'Register an Artisan / Field Professional before creating an Assignment.', 'error');
      this.showNewContractorModal();
      return;
    }
    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content">
          <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 16px 0;">Assign Field Professional (${nextId})</h3>
          <p style="font-size: 12px; color: var(--text-muted); margin: 0 0 14px 0;">Assign a vetted professional to an active job. Paid per assignment/day.</p>
          <form id="formNewAssignment">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Target Job *</label>
                <select id="asnJob" required style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  ${state.jobs.map(j => `<option value="${j.jobId}">Job ${j.jobId} &bull; ${j.customerName}</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Field Professional *</label>
                <select id="asnContractor" required style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  ${state.contractors.map(c => `<option value="${c.contractorId}">${c.contractorName} (${c.trade}) &bull; GH₵${c.agreedRate}</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Quantity (Days or Visits)</label>
                <input type="number" id="asnQty" value="1" min="1" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Agreed Assignment Rate (GH₵) *</label>
                <input type="number" id="asnRate" required min="1" step="0.01" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
              </div>
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 10px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-brand-primary">Confirm Assignment</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      document.getElementById('formNewAssignment')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const a: Assignment = {
          assignmentId: nextId,
          jobId: (document.getElementById('asnJob') as HTMLSelectElement).value,
          contractorId: (document.getElementById('asnContractor') as HTMLSelectElement).value,
          assignmentDate: formatYMD(new Date()),
          payBasis: 'Per day',
          quantity: parseInt((document.getElementById('asnQty') as HTMLInputElement).value, 10) || 1,
          rate: parseFloat((document.getElementById('asnRate') as HTMLInputElement).value),
          paymentStatus: 'Unpaid'
        };
        opsStore.addAssignment(a);
        this.closeModal();
      });
    });
  }

  private showNewInspectionModal(): void {
    const nextId = opsStore.nextInspectionId();
    const state = opsStore.getState();
    if (state.properties.length === 0) {
      this.showToast('Add a Client Property First', 'Register a Property before logging a Property Watch Inspection.', 'error');
      this.showNewPropertyModal();
      return;
    }
    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content" style="max-width: 620px;">
          <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 16px 0;">Log Property Watch Inspection (${nextId})</h3>
          <p style="font-size: 12px; color: var(--text-muted); margin: 0 0 14px 0;">Property condition evaluation for diaspora clients and property care contracts.</p>
          <form id="formNewInspection">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Target Property *</label>
                <select id="insProperty" required style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  ${state.properties.map(p => `<option value="${p.propertyId}">${p.propertyId} &bull; ${p.customerName || p.customerId} (${p.area})</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Inspection Date *</label>
                <input type="date" id="insDate" required value="${formatYMD(new Date())}" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Inspector Name</label>
                <input type="text" id="insInspector" value="Operations Lead" required style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Inspection Type</label>
                <select id="insType" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  <option value="Scheduled Property Watch">Scheduled Property Watch</option>
                  <option value="Move-in">Move-in</option>
                  <option value="Move-out">Move-out</option>
                  <option value="Pre-repair">Pre-repair</option>
                  <option value="Follow-up">Follow-up</option>
                </select>
              </div>
            </div>

            <div style="border-top: 1px solid #e2e8f0; padding-top: 12px; margin-bottom: 14px;">
              <p style="font-size: 12px; font-weight: 700; color: #075545; margin: 0 0 10px 0; text-transform: uppercase;">Area Condition Ratings</p>
              <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px;">
                <div>
                  <label style="font-size: 11px; font-weight: 600; color: #475569;">Roof &amp; Ceilings</label>
                  <select id="insRoof" style="width: 100%; padding: 6px; border: 1px solid #cbd5e1; border-radius: 4px;">
                    <option value="Good">Good</option>
                    <option value="Fair">Fair</option>
                    <option value="Poor">Poor</option>
                  </select>
                </div>
                <div>
                  <label style="font-size: 11px; font-weight: 600; color: #475569;">Plumbing &amp; Water</label>
                  <select id="insPlumbing" style="width: 100%; padding: 6px; border: 1px solid #cbd5e1; border-radius: 4px;">
                    <option value="Good">Good</option>
                    <option value="Fair">Fair</option>
                    <option value="Poor">Poor</option>
                  </select>
                </div>
                <div>
                  <label style="font-size: 11px; font-weight: 600; color: #475569;">Electrical &amp; DB</label>
                  <select id="insElectrical" style="width: 100%; padding: 6px; border: 1px solid #cbd5e1; border-radius: 4px;">
                    <option value="Good">Good</option>
                    <option value="Fair">Fair</option>
                    <option value="Poor">Poor</option>
                  </select>
                </div>
                <div>
                  <label style="font-size: 11px; font-weight: 600; color: #475569;">Doors, Locks &amp; Windows</label>
                  <select id="insDoors" style="width: 100%; padding: 6px; border: 1px solid #cbd5e1; border-radius: 4px;">
                    <option value="Good">Good</option>
                    <option value="Fair">Fair</option>
                    <option value="Poor">Poor</option>
                  </select>
                </div>
                <div>
                  <label style="font-size: 11px; font-weight: 600; color: #475569;">Damp &amp; Pests</label>
                  <select id="insDamp" style="width: 100%; padding: 6px; border: 1px solid #cbd5e1; border-radius: 4px;">
                    <option value="Good">Good</option>
                    <option value="Fair">Fair</option>
                    <option value="Poor">Poor</option>
                  </select>
                </div>
                <div>
                  <label style="font-size: 11px; font-weight: 600; color: #475569;">Compound &amp; Exterior</label>
                  <select id="insCompound" style="width: 100%; padding: 6px; border: 1px solid #cbd5e1; border-radius: 4px;">
                    <option value="Good">Good</option>
                    <option value="Fair">Fair</option>
                    <option value="Poor">Poor</option>
                  </select>
                </div>
              </div>
            </div>

            <div style="margin-bottom: 12px;">
              <label style="font-size: 12px; font-weight: 700; color: #475569;">Observations &amp; Findings</label>
              <textarea id="insObservations" rows="2" placeholder="Key visual findings and status of property components..." style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px; box-sizing: border-box;"></textarea>
            </div>

            <div style="margin-bottom: 12px;">
              <label style="font-size: 12px; font-weight: 700; color: #475569;">Recommendations</label>
              <textarea id="insRecommendations" rows="2" placeholder="Recommended preventive maintenance or urgent repairs..." style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px; box-sizing: border-box;"></textarea>
            </div>

            <div style="margin-bottom: 12px;">
              <label style="font-size: 12px; font-weight: 700; color: #475569;">Upload Site Inspection Photos (Private Supabase Storage — Embedded in Client PDF)</label>
              <input type="file" id="insPhotoFiles" accept="image/*" multiple style="width: 100%; padding: 8px; border: 1px dashed #075545; border-radius: 6px; background: var(--civ-surface-green); box-sizing: border-box; font-size: 12px;">
              <div id="insPhotoStatus" style="font-size: 11px; color: #475569; margin-top: 4px;">Optional: Select 1–6 photos from phone or computer.</div>
            </div>

            <div style="margin-bottom: 14px;">
              <label style="font-size: 12px; font-weight: 700; color: #475569;">Photo Folder / External Link (Optional)</label>
              <input type="text" id="insPhotos" placeholder="Google Drive / Dropbox link or internal storage reference" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px; box-sizing: border-box;">
            </div>

            <div style="display: flex; justify-content: flex-end; gap: 10px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" id="btnSaveInspectionSubmit" class="btn-brand-primary">Save Inspection Report</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      const fileInput = document.getElementById('insPhotoFiles') as HTMLInputElement | null;
      const statusEl = document.getElementById('insPhotoStatus');
      fileInput?.addEventListener('change', () => {
        const count = fileInput.files?.length || 0;
        if (statusEl) {
          statusEl.textContent = count > 0 ? `${count} site photo(s) queued for private encrypted upload.` : 'Optional: Select 1–6 photos from phone or computer.';
        }
      });

      document.getElementById('formNewInspection')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const btn = document.getElementById('btnSaveInspectionSubmit') as HTMLButtonElement | null;
        if (btn) {
          btn.disabled = true;
          btn.textContent = 'Saving & Uploading Photos...';
        }

        const propId = (document.getElementById('insProperty') as HTMLSelectElement).value;
        const uploadedUrls: string[] = [];
        const uploadedPaths: string[] = [];

        if (fileInput?.files && fileInput.files.length > 0 && !opsStore.isDemoMode()) {
          const { compressImageForMobile, formatBytesCompact } = await import('./image-compress.ts');
          const filesArr = Array.from(fileInput.files).slice(0, 6);
          let rawTotal = 0;
          let optTotal = 0;
          for (let idx = 0; idx < filesArr.length; idx++) {
            const rawFile = filesArr[idx];
            if (btn) btn.textContent = `Optimizing & Uploading Photo ${idx + 1}/${filesArr.length}...`;
            const opt = await compressImageForMobile(rawFile);
            rawTotal += opt.originalBytes;
            optTotal += opt.compressedBytes;
            const up = await opsStore.uploadDocumentFile(opt.file, {
              docType: 'inspection_photo',
              entityId: nextId,
              partyName: propId
            });
            if (up.ok && up.signedUrl && up.storagePath) {
              uploadedUrls.push(up.signedUrl);
              uploadedPaths.push(up.storagePath);
            }
          }
          if (uploadedUrls.length > 0 && rawTotal > optTotal) {
            this.showToast(
              'Mobile Data Optimized',
              `Uploaded ${uploadedUrls.length} photo(s): ${formatBytesCompact(rawTotal)} → ${formatBytesCompact(optTotal)}.`,
              'info'
            );
          }
        }

        const ins: PropertyInspection = {
          inspectionId: nextId,
          propertyId: propId,
          inspectionDate: (document.getElementById('insDate') as HTMLInputElement).value,
          inspector: (document.getElementById('insInspector') as HTMLInputElement).value,
          inspectionType: (document.getElementById('insType') as HTMLSelectElement).value as any,
          roofAndCeiling: (document.getElementById('insRoof') as HTMLSelectElement).value as any,
          plumbing: (document.getElementById('insPlumbing') as HTMLSelectElement).value as any,
          electrical: (document.getElementById('insElectrical') as HTMLSelectElement).value as any,
          doorsLocksWindows: (document.getElementById('insDoors') as HTMLSelectElement).value as any,
          dampAndPests: (document.getElementById('insDamp') as HTMLSelectElement).value as any,
          compoundAndExterior: (document.getElementById('insCompound') as HTMLSelectElement).value as any,
          observations: (document.getElementById('insObservations') as HTMLTextAreaElement).value,
          recommendations: (document.getElementById('insRecommendations') as HTMLTextAreaElement).value,
          photosFolderReference:
            (document.getElementById('insPhotos') as HTMLInputElement).value ||
            (uploadedPaths.length > 0 ? `${uploadedPaths.length} site photo(s) archived in Supabase Storage` : ''),
          photoUrls: uploadedUrls.length > 0 ? uploadedUrls : undefined,
          photoStoragePaths: uploadedPaths.length > 0 ? uploadedPaths : undefined,
          reportStatus: 'Draft'
        };
        opsStore.addInspection(ins);
        this.closeModal();
        this.showToast(
          'Inspection Logged',
          uploadedUrls.length > 0
            ? `${nextId} saved with ${uploadedUrls.length} private site photo(s) attached to the PDF report.`
            : `${nextId} saved to Property Watch register.`
        );
      });
    });
  }

  private showNewUserModal(): void {
    const nextId = opsStore.nextUserId();
    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content">
          <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 8px 0;">Add Staff / Governance User (${nextId})</h3>
          <p style="font-size: 12px; color: var(--text-muted); margin: 0 0 12px 0;">Provision a staff member's Role-Based Access Control (RBAC) profile. After saving, create their matching Email &amp; Password login in <a href="${opsStore.getCloudSyncState().authUsersUrl}" target="_blank" rel="noopener" style="color: #075545; font-weight: 700;">Supabase Auth Users &nearr;</a> so they can sign into <strong>mos.civitasestate.com</strong>.</p>
          <form id="formNewUser">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Full Name *</label>
                <input type="text" id="usrName" required placeholder="e.g. Ama Osei" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px; box-sizing: border-box;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Email Address *</label>
                <input type="email" id="usrEmail" required placeholder="e.g. operations@civitasestate.com" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px; box-sizing: border-box;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Phone Number (Ghana) *</label>
                <input type="text" id="usrPhone" required placeholder="e.g. +233 55 506 2589" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px; box-sizing: border-box;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Security Passcode / PIN *</label>
                <input type="text" id="usrPin" required placeholder="e.g. 1111" maxlength="12" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px; box-sizing: border-box; font-family: monospace;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Governance Role *</label>
                <select id="usrRole" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  <option value="Operations Coordinator">Operations Coordinator</option>
                  <option value="Finance & Accounts Officer">Finance &amp; Accounts Officer</option>
                  <option value="Field Supervisor">Field Supervisor</option>
                  <option value="Board / Internal Auditor">Board / Internal Auditor</option>
                  <option value="Founder / CEO">Founder / CEO</option>
                </select>
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #475569;">Department *</label>
                <select id="usrDept" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px;">
                  <option value="Service Operations">Service Operations</option>
                  <option value="Finance & Control">Finance &amp; Control</option>
                  <option value="Field Operations">Field Operations</option>
                  <option value="Board & Audit">Board &amp; Audit</option>
                  <option value="Executive & Governance">Executive &amp; Governance</option>
                </select>
              </div>
            </div>
            <div style="margin-bottom: 16px;">
              <label style="font-size: 12px; font-weight: 700; color: #475569;">Role Responsibilities / Notes</label>
              <input type="text" id="usrNotes" placeholder="e.g. Manages customer onboarding, quotations, and artisan dispatch" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 4px; box-sizing: border-box;">
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 10px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-brand-primary">Create User Account</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      document.getElementById('formNewUser')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        try {
          opsStore.addUser({
            userId: nextId,
            fullName: (document.getElementById('usrName') as HTMLInputElement).value.trim(),
            email: (document.getElementById('usrEmail') as HTMLInputElement).value.trim(),
            phone: (document.getElementById('usrPhone') as HTMLInputElement).value.trim(),
            pinCode: (document.getElementById('usrPin') as HTMLInputElement).value.trim() || '1234',
            role: (document.getElementById('usrRole') as HTMLSelectElement).value as any,
            department: (document.getElementById('usrDept') as HTMLSelectElement).value as any,
            notes: (document.getElementById('usrNotes') as HTMLInputElement).value.trim(),
            status: 'Active',
            createdDate: formatYMD(new Date())
          });
          this.closeModal();
          this.currentTab = 'users';
          this.render();
        } catch (err: any) {
          this.showToast('User Creation Failed', err?.message || 'Failed to create user account.', 'error');
        }
      });
    });
  }

  private showSmartUploadModal(defaultType: UploadedDocumentPayload['docType'] = 'invoice'): void {
    const state = opsStore.getState();
    const today = formatYMD(new Date());
    const customerOptions = state.customers
      .map(c => `<option value="${this.escapeHtml(c.customerName)}">${c.customerId} — ${this.escapeHtml(c.area || 'Accra')}</option>`)
      .join('');

    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-card" style="max-width: 720px;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px; margin-bottom:12px;">
            <div>
              <h3 style="margin: 0 0 4px 0; color: var(--civitas-Onyx); font-family: 'Fraunces', serif;">Smart Upload &amp; Auto-Entry Engine</h3>
              <p style="margin: 0; font-size: 0.82rem; color: var(--civitas-Sage);">
                Upload a Quotation, Tax Invoice, Official Payment Receipt, or Expense Receipt (PDF, Image, CSV, JSON, or Text). The system automatically posts all linked Customer, Job, Invoice, Receipt, and Ledger entries while keeping all 52 internal controls balanced.
              </p>
            </div>
          </div>

          <form id="formSmartUpload">
            <!-- File Dropzone -->
            <div id="uplDropzone" style="border: 2px dashed rgba(45, 79, 62, 0.35); background: rgba(45, 79, 62, 0.04); border-radius: 10px; padding: 14px 16px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap;">
              <div>
                <div style="font-weight: 700; font-size: 0.86rem; color: var(--civitas-Evergreen);">1. Attach Document File or Batch Sheet (Optional)</div>
                <div id="uplFileStatus" style="font-size: 0.76rem; color: var(--civitas-Sage);">Supports .pdf, .jpg, .png, .txt, .csv, or .json — auto-extracts details &amp; batch rows</div>
              </div>
              <div style="display: flex; gap: 8px; align-items: center;">
                <label for="uplFileInput" class="btn-brand-outline" style="padding: 6px 12px; font-size: 0.78rem; cursor: pointer; margin: 0;">Choose File...</label>
                <input type="file" id="uplFileInput" accept=".pdf,.png,.jpg,.jpeg,.csv,.txt,.json" style="display: none;" />
              </div>
            </div>

            <!-- Batch Row Selection Table (Appears when CSV/JSON multi-row file is uploaded) -->
            <div id="uplBatchContainer" style="display: none; margin-bottom: 14px; border: 1px solid var(--civitas-Sand); border-radius: 8px; overflow: hidden;">
              <div style="background: rgba(45, 79, 62, 0.08); padding: 8px 12px; display: flex; justify-content: space-between; align-items: center;">
                <span style="font-size: 0.8rem; font-weight: 700; color: var(--civitas-Evergreen);">Batch Rows Detected — Click Any Row to Toggle Selection</span>
                <span id="uplBatchCountBadge" class="badge-pill badge-success">0 selected</span>
              </div>
              <div style="max-height: 190px; overflow-y: auto;">
                <table class="ops-table" style="margin: 0; font-size: 0.78rem;">
                  <thead>
                    <tr>
                      <th style="width: 36px; text-align: center;"><input type="checkbox" id="chkUplBatchAll" checked style="cursor: pointer;" /></th>
                      <th>Type</th>
                      <th>Client / Vendor</th>
                      <th>Description / Service</th>
                      <th class="num">Amount (GH₵)</th>
                      <th>Date</th>
                    </tr>
                  </thead>
                  <tbody id="uplBatchTbody"></tbody>
                </table>
              </div>
            </div>

            <!-- Single Document Fields -->
            <div id="uplSingleFields">
              <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 12px;">
                <div>
                  <label style="display: block; font-size: 0.78rem; font-weight: 700; margin-bottom: 4px;">Document Type *</label>
                  <select id="uplDocType" class="ops-select" style="width: 100%; padding: 8px;">
                    <option value="quotation" ${defaultType === 'quotation' ? 'selected' : ''}>Quotation (Estimate)</option>
                    <option value="invoice" ${defaultType === 'invoice' ? 'selected' : ''}>Tax Invoice (Customer Billing)</option>
                    <option value="payment_receipt" ${defaultType === 'payment_receipt' ? 'selected' : ''}>Customer Payment Receipt (Cash In)</option>
                    <option value="expense_receipt" ${defaultType === 'expense_receipt' ? 'selected' : ''}>Supplier / Expense Receipt (Cash Out)</option>
                  </select>
                </div>
                <div>
                  <label style="display: block; font-size: 0.78rem; font-weight: 700; margin-bottom: 4px;">Client / Supplier Name *</label>
                  <input type="text" id="uplPartyName" list="uplCustomerList" required placeholder="e.g., Kojo Mensah or Electroland Ghana" style="width: 100%; padding: 8px; border: 1px solid var(--civitas-Sand); border-radius: 6px;" />
                  <datalist id="uplCustomerList">${customerOptions}</datalist>
                </div>
              </div>

              <div style="display: grid; grid-template-columns: 1.2fr 0.9fr 0.9fr; gap: 12px; margin-bottom: 12px;">
                <div>
                  <label style="display: block; font-size: 0.78rem; font-weight: 700; margin-bottom: 4px;">Service / Expense Description *</label>
                  <input type="text" id="uplDescription" required placeholder="e.g., Electrical rewiring &amp; DB upgrade" style="width: 100%; padding: 8px; border: 1px solid var(--civitas-Sand); border-radius: 6px;" />
                </div>
                <div>
                  <label style="display: block; font-size: 0.78rem; font-weight: 700; margin-bottom: 4px;">Amount (GH₵) *</label>
                  <input type="number" id="uplAmount" step="0.01" min="0.01" required placeholder="1500.00" style="width: 100%; padding: 8px; border: 1px solid var(--civitas-Sand); border-radius: 6px;" />
                </div>
                <div>
                  <label style="display: block; font-size: 0.78rem; font-weight: 700; margin-bottom: 4px;">Document Date *</label>
                  <input type="date" id="uplDate" value="${today}" required style="width: 100%; padding: 8px; border: 1px solid var(--civitas-Sand); border-radius: 6px;" />
                </div>
              </div>

              <div style="display: grid; grid-template-columns: 1fr 1fr 1fr 1fr; gap: 10px; margin-bottom: 14px;">
                <div>
                  <label style="display: block; font-size: 0.75rem; font-weight: 700; margin-bottom: 4px;">Division / Category</label>
                  <select id="uplCategory" class="ops-select" style="width: 100%; padding: 7px; font-size: 0.8rem;">
                    <option value="Electrical">Electrical</option>
                    <option value="Plumbing">Plumbing</option>
                    <option value="AC Servicing">AC Servicing</option>
                    <option value="General Repairs">General Repairs</option>
                    <option value="Painting">Painting</option>
                    <option value="Cleaning">Cleaning</option>
                    <option value="Inspection">Property Watch</option>
                    <option value="Materials">Direct Materials</option>
                    <option value="Fuel &amp; Transport">Fuel &amp; Transport</option>
                  </select>
                </div>
                <div>
                  <label style="display: block; font-size: 0.75rem; font-weight: 700; margin-bottom: 4px;">Location / Area</label>
                  <input type="text" id="uplArea" value="East Legon" style="width: 100%; padding: 7px; font-size: 0.8rem; border: 1px solid var(--civitas-Sand); border-radius: 6px;" />
                </div>
                <div>
                  <label style="display: block; font-size: 0.75rem; font-weight: 700; margin-bottom: 4px;">Payment Channel</label>
                  <select id="uplMethod" class="ops-select" style="width: 100%; padding: 7px; font-size: 0.8rem;">
                    <option value="Mobile Money">Mobile Money</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Cash">Cash</option>
                    <option value="Cheque">Cheque</option>
                  </select>
                </div>
                <div>
                  <label style="display: block; font-size: 0.75rem; font-weight: 700; margin-bottom: 4px;">Ref / Receipt #</label>
                  <input type="text" id="uplReference" placeholder="Auto-generated if blank" style="width: 100%; padding: 7px; font-size: 0.8rem; border: 1px solid var(--civitas-Sand); border-radius: 6px;" />
                </div>
              </div>

              <!-- Option for Invoice: Also record immediate payment receipt -->
              <div id="uplAutoPayRow" style="margin-bottom: 12px; padding: 8px 12px; background: rgba(200, 155, 60, 0.08); border-radius: 6px; border: 1px solid rgba(200, 155, 60, 0.25); display: ${defaultType === 'invoice' ? 'flex' : 'none'}; align-items: center; gap: 8px;">
                <input type="checkbox" id="chkUplAutoRecordReceipt" style="width: 16px; height: 16px; cursor: pointer;" />
                <label for="chkUplAutoRecordReceipt" style="font-size: 0.8rem; font-weight: 600; color: var(--civitas-Onyx); cursor: pointer;">
                  This uploaded invoice is already paid — automatically generate its Reconciled Official Payment Receipt too
                </label>
              </div>
            </div>

            <!-- Live Accounting & Ledger Preview Banner -->
            <div id="uplAutoEntriesPreview" style="background: rgba(45, 79, 62, 0.06); border-left: 4px solid var(--civitas-Evergreen); padding: 10px 14px; border-radius: 6px; margin-bottom: 16px; font-size: 0.8rem; color: var(--civitas-Onyx);">
            </div>

            <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px;">
              <label style="display: flex; align-items: center; gap: 6px; font-size: 0.78rem; color: var(--civitas-Sage); cursor: pointer;">
                <input type="checkbox" id="chkUplOpenPrintSuite" checked />
                Select &amp; highlight created document(s) in Print &amp; PDF Suite immediately
              </label>
              <div style="display: flex; gap: 10px;">
                <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
                <button type="submit" class="btn-brand-primary">Post &amp; Auto-Create Entries</button>
              </div>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      let batchRows: Array<UploadedDocumentPayload & { selected: boolean }> = [];
      let uploadedFileName = '';
      let selectedFileObj: File | null = null;

      const docTypeEl = document.getElementById('uplDocType') as HTMLSelectElement;
      const partyEl = document.getElementById('uplPartyName') as HTMLInputElement;
      const descEl = document.getElementById('uplDescription') as HTMLInputElement;
      const amountEl = document.getElementById('uplAmount') as HTMLInputElement;
      const dateEl = document.getElementById('uplDate') as HTMLInputElement;
      const catEl = document.getElementById('uplCategory') as HTMLSelectElement;
      const areaEl = document.getElementById('uplArea') as HTMLInputElement;
      const methodEl = document.getElementById('uplMethod') as HTMLSelectElement;
      const refEl = document.getElementById('uplReference') as HTMLInputElement;
      const autoPayRow = document.getElementById('uplAutoPayRow') as HTMLElement;
      const chkAutoReceipt = document.getElementById('chkUplAutoRecordReceipt') as HTMLInputElement;
      const previewEl = document.getElementById('uplAutoEntriesPreview') as HTMLElement;
      const batchContainer = document.getElementById('uplBatchContainer') as HTMLElement;
      const batchTbody = document.getElementById('uplBatchTbody') as HTMLElement;
      const batchBadge = document.getElementById('uplBatchCountBadge') as HTMLElement;
      const singleFields = document.getElementById('uplSingleFields') as HTMLElement;

      const updatePreview = () => {
        if (batchRows.length > 0) {
          const sel = batchRows.filter(r => r.selected);
          const total = sel.reduce((s, r) => s + (Number(r.amount) || 0), 0);
          previewEl.innerHTML = `<strong>Automatic Batch Entries (${sel.length} of ${batchRows.length} rows selected · GH₵ ${total.toFixed(2)}):</strong> Each selected row will automatically create/link its Customer, Property, Completed Service Job, Quotation/Invoice/Receipt, and update all 6 Reconciliation Control Totals.`;
          return;
        }
        const t = docTypeEl.value as UploadedDocumentPayload['docType'];
        autoPayRow.style.display = t === 'invoice' ? 'flex' : 'none';
        if (t === 'quotation') {
          previewEl.innerHTML = `<strong>Automatic Accounting &amp; Operational Entries:</strong><br/>1. Find or create <strong>Customer</strong> &amp; <strong>Property</strong> &rarr; 2. Create <strong>Service Job</strong> &rarr; 3. Post <strong>Approved Quotation (Q00xx)</strong> &amp; <strong>Quote Line Item</strong> ready for PDF printing.`;
        } else if (t === 'invoice') {
          const withRec = chkAutoReceipt?.checked;
          previewEl.innerHTML = `<strong>Automatic Accounting &amp; Operational Entries:</strong><br/>1. Find or create <strong>Customer</strong> &amp; <strong>Property</strong> &rarr; 2. Create Completed <strong>Service Job</strong> &rarr; 3. Post <strong>Tax Invoice (INV00xx)</strong> to Revenue &amp; AR Ledger${withRec ? ' &rarr; 4. Post <strong>Reconciled Payment Receipt (PAY00xx)</strong> to Cash Ledger' : ''}.`;
        } else if (t === 'payment_receipt') {
          previewEl.innerHTML = `<strong>Automatic Accounting &amp; Operational Entries:</strong><br/>1. Match open Customer Invoice (or auto-create Customer, Job &amp; backing Tax Invoice if none exists) &rarr; 2. Post <strong>Reconciled Official Payment Receipt (PAY00xx)</strong> &rarr; 3. Update Invoice Paid/Balance status &amp; Cash Control Totals.`;
        } else {
          previewEl.innerHTML = `<strong>Automatic Accounting &amp; Operational Entries:</strong><br/>1. Post <strong>Approved &amp; Reconciled Expense Voucher (EXP00xx)</strong> &rarr; 2. Link to Cost Category &amp; Job Costing &rarr; 3. Update Income Statement &amp; Cash Outflow Control Totals.`;
        }
      };

      const renderBatchTable = () => {
        if (batchRows.length === 0) {
          batchContainer.style.display = 'none';
          singleFields.style.display = 'block';
          updatePreview();
          return;
        }
        batchContainer.style.display = 'block';
        singleFields.style.display = 'none';
        const selectedCount = batchRows.filter(r => r.selected).length;
        batchBadge.textContent = `${selectedCount} of ${batchRows.length} selected`;

        batchTbody.innerHTML = batchRows.map((row, idx) => `
          <tr class="upl-batch-row" data-idx="${idx}" style="cursor: pointer; background: ${row.selected ? 'rgba(45, 79, 62, 0.08)' : 'transparent'};">
            <td style="text-align: center;"><input type="checkbox" class="chk-upl-row" data-idx="${idx}" ${row.selected ? 'checked' : ''} style="cursor: pointer;" /></td>
            <td><span class="badge-pill badge-neutral">${this.escapeHtml(row.docType)}</span></td>
            <td style="font-weight: 600;">${this.escapeHtml(row.partyName)}</td>
            <td>${this.escapeHtml(row.description)}</td>
            <td class="num" style="font-weight: 700;">${Number(row.amount).toFixed(2)}</td>
            <td>${this.escapeHtml(row.date || today)}</td>
          </tr>
        `).join('');

        batchTbody.querySelectorAll('.upl-batch-row').forEach(tr => {
          tr.addEventListener('click', (ev) => {
            const target = ev.target as HTMLElement;
            if (target.tagName === 'INPUT') return;
            const idx = Number(tr.getAttribute('data-idx'));
            if (!isNaN(idx) && batchRows[idx]) {
              batchRows[idx].selected = !batchRows[idx].selected;
              renderBatchTable();
            }
          });
        });

        batchTbody.querySelectorAll('.chk-upl-row').forEach(chk => {
          chk.addEventListener('change', (ev) => {
            const input = ev.target as HTMLInputElement;
            const idx = Number(input.getAttribute('data-idx'));
            if (!isNaN(idx) && batchRows[idx]) {
              batchRows[idx].selected = input.checked;
              renderBatchTable();
            }
          });
        });

        updatePreview();
      };

      document.getElementById('chkUplBatchAll')?.addEventListener('change', (ev) => {
        const checked = (ev.target as HTMLInputElement).checked;
        batchRows.forEach(r => { r.selected = checked; });
        renderBatchTable();
      });

      docTypeEl.addEventListener('change', updatePreview);
      chkAutoReceipt?.addEventListener('change', updatePreview);
      updatePreview();

      // Smart File Parser
      const fileInput = document.getElementById('uplFileInput') as HTMLInputElement;
      const fileStatus = document.getElementById('uplFileStatus') as HTMLElement;
      fileInput?.addEventListener('change', () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        selectedFileObj = file;
        uploadedFileName = file.name;
        const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();

        const lowerName = file.name.toLowerCase();
        if (lowerName.includes('quot') || lowerName.includes('est')) {
          docTypeEl.value = 'quotation';
        } else if (lowerName.includes('rec') || lowerName.includes('pay')) {
          docTypeEl.value = 'payment_receipt';
        } else if (lowerName.includes('exp') || lowerName.includes('bill') || lowerName.includes('voucher')) {
          docTypeEl.value = 'expense_receipt';
        } else if (lowerName.includes('inv')) {
          docTypeEl.value = 'invoice';
        }

        if (!refEl.value) refEl.value = `UPL-${file.name.slice(0, 18).toUpperCase()}`;
        if (!descEl.value) descEl.value = `Uploaded: ${baseName}`;

        if (lowerName.endsWith('.csv') || lowerName.endsWith('.txt') || lowerName.endsWith('.json')) {
          const reader = new FileReader();
          reader.onload = () => {
            const text = String(reader.result || '').trim();
            // Try JSON array or object first
            if (lowerName.endsWith('.json')) {
              try {
                const parsed = JSON.parse(text);
                const arr = Array.isArray(parsed) ? parsed : [parsed];
                if (arr.length > 1) {
                  batchRows = arr.map((item: any) => ({
                    docType: (item.docType || item.type || docTypeEl.value) as UploadedDocumentPayload['docType'],
                    partyName: String(item.partyName || item.customer || item.client || item.vendor || 'Walk-In Client'),
                    description: String(item.description || item.service || 'Uploaded service item'),
                    amount: Number(item.amount || item.total || 500),
                    date: String(item.date || today),
                    category: String(item.category || 'General Repairs'),
                    area: String(item.area || 'East Legon'),
                    paymentMethod: (item.paymentMethod || 'Mobile Money') as any,
                    reference: String(item.reference || ''),
                    fileName: file.name,
                    selected: true
                  }));
                  fileStatus.textContent = `Loaded ${batchRows.length} rows from ${file.name}`;
                  renderBatchTable();
                  return;
                } else if (arr.length === 1) {
                  const item = arr[0];
                  if (item.partyName || item.customer) partyEl.value = item.partyName || item.customer;
                  if (item.description || item.service) descEl.value = item.description || item.service;
                  if (item.amount || item.total) amountEl.value = String(item.amount || item.total);
                }
              } catch {
                // fallback to text extraction
              }
            }

            // Check if multi-line CSV
            const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
            if (lowerName.endsWith('.csv') && lines.length >= 2) {
              const dataLines = lines[0].toLowerCase().includes('amount') || lines[0].toLowerCase().includes('name') || lines[0].toLowerCase().includes('client')
                ? lines.slice(1)
                : lines;
              if (dataLines.length >= 1) {
                batchRows = dataLines.map((line) => {
                  const cols = line.split(',').map(c => c.trim().replace(/^"|"$/g, ''));
                  const rawType = (cols[0] || '').toLowerCase();
                  let dType: UploadedDocumentPayload['docType'] = docTypeEl.value as any;
                  if (rawType.includes('quot')) dType = 'quotation';
                  else if (rawType.includes('inv')) dType = 'invoice';
                  else if (rawType.includes('exp')) dType = 'expense_receipt';
                  else if (rawType.includes('rec') || rawType.includes('pay')) dType = 'payment_receipt';

                  const hasTypeCol = ['quotation', 'quote', 'invoice', 'receipt', 'payment_receipt', 'expense', 'expense_receipt'].some(k => rawType.includes(k));
                  const party = hasTypeCol ? (cols[1] || 'Client') : (cols[0] || 'Client');
                  const desc = hasTypeCol ? (cols[2] || 'Maintenance Service') : (cols[1] || 'Maintenance Service');
                  const amtStr = hasTypeCol ? (cols[3] || '0') : (cols[2] || '0');
                  const dt = hasTypeCol ? (cols[4] || today) : (cols[3] || today);
                  const amt = parseFloat(amtStr.replace(/[^0-9.]/g, '')) || 450;

                  return {
                    docType: dType,
                    partyName: party,
                    description: desc,
                    amount: amt,
                    date: /^\d{4}-\d{2}-\d{2}$/.test(dt) ? dt : today,
                    category: catEl.value,
                    area: areaEl.value || 'Accra',
                    paymentMethod: methodEl.value as any,
                    fileName: file.name,
                    selected: true
                  };
                });
                fileStatus.textContent = `Parsed ${batchRows.length} selectable rows from ${file.name}`;
                renderBatchTable();
                return;
              }
            }

            // Single text extraction
            const amountMatch = text.match(/(?:GH₵|GHS|Amount|Total)[:\s]*([0-9,]+(?:\.[0-9]{1,2})?)/i) || text.match(/\b([0-9]{2,6}\.[0-9]{2})\b/);
            if (amountMatch && !amountEl.value) {
              amountEl.value = amountMatch[1].replace(/,/g, '');
            }
            const clientMatch = text.match(/(?:Client|Customer|Bill To|Received From|Vendor)[:\s]+([^\r\n]+)/i);
            if (clientMatch && !partyEl.value) {
              partyEl.value = clientMatch[1].trim();
            }
          };
          reader.readAsText(file);
        } else {
          // Filename heuristics for PDF/Images
          const numMatch = baseName.match(/\b([0-9]{2,6}(?:\.[0-9]{1,2})?)\b/);
          if (numMatch && !amountEl.value) {
            amountEl.value = numMatch[1];
          }
          if (!partyEl.value && state.customers[0]) {
            const matchedCust = state.customers.find(c => baseName.toLowerCase().includes(c.customerName.toLowerCase().split(' ')[0]));
            if (matchedCust) partyEl.value = matchedCust.customerName;
          }
        }

        fileStatus.textContent = `Attached: ${file.name} (${(file.size / 1024).toFixed(1)} KB) — fields auto-populated`;
        updatePreview();
      });

      document.getElementById('formSmartUpload')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          const openPrintSuite = (document.getElementById('chkUplOpenPrintSuite') as HTMLInputElement)?.checked;
          const createdDocKeys: string[] = [];
          let lastSummary = '';
          let cloudFileUrl: string | undefined;

          // If a real document file was attached & Supabase Storage is active, compress images for mobile data & archive
          if (selectedFileObj && !opsStore.isDemoMode()) {
            const { compressImageForMobile } = await import('./image-compress.ts');
            const opt = await compressImageForMobile(selectedFileObj);
            const upRes = await opsStore.uploadDocumentFile(opt.file, {
              docType: docTypeEl.value,
              partyName: partyEl.value.trim() || undefined
            });
            if (upRes.ok && upRes.publicUrl) {
              cloudFileUrl = upRes.publicUrl;
            }
          }

          if (batchRows.length > 0) {
            const selected = batchRows.filter(r => r.selected);
            if (selected.length === 0) {
              this.showToast('Selection Required', 'Please select at least one row in the batch table.', 'error');
              return;
            }
            for (const row of selected) {
              const res = opsStore.autoPostUploadedDocument({ ...row, fileUrl: cloudFileUrl });
              lastSummary = res.summary;
              if (res.documentType === 'quote') createdDocKeys.push(`quote:${res.primaryId}`);
              else if (res.documentType === 'invoice') createdDocKeys.push(`invoice:${res.primaryId}`);
              else if (res.documentType === 'receipt') createdDocKeys.push(`receipt:${res.primaryId}`);
            }
            lastSummary = `Auto-posted ${selected.length} batch document(s)${cloudFileUrl ? ' + archived file to Supabase Storage' : ''} & reconciled all ledgers.`;
          } else {
            const payload: UploadedDocumentPayload = {
              docType: docTypeEl.value as UploadedDocumentPayload['docType'],
              partyName: partyEl.value.trim(),
              description: descEl.value.trim(),
              amount: parseFloat(amountEl.value) || 0,
              date: dateEl.value || today,
              category: catEl.value,
              area: areaEl.value.trim() || 'Accra',
              paymentMethod: methodEl.value as any,
              reference: refEl.value.trim(),
              fileName: uploadedFileName || undefined,
              fileUrl: cloudFileUrl,
              autoRecordReceiptForInvoice: docTypeEl.value === 'invoice' && Boolean(chkAutoReceipt?.checked)
            };
            const res = opsStore.autoPostUploadedDocument(payload);
            lastSummary = `${res.summary}${cloudFileUrl ? ' • File archived in Supabase Storage' : ''} (${res.relatedEntries.join(' · ')})`;
            if (res.documentType === 'quote') createdDocKeys.push(`quote:${res.primaryId}`);
            else if (res.documentType === 'invoice') createdDocKeys.push(`invoice:${res.primaryId}`);
            else if (res.documentType === 'receipt') createdDocKeys.push(`receipt:${res.primaryId}`);
          }

          this.closeModal();
          if (openPrintSuite && createdDocKeys.length > 0) {
            this.printDocFilter = 'all';
            createdDocKeys.forEach(k => this.selectedPrintDocKeys.add(k));
            this.currentTab = 'print';
          }
          this.render();
          this.showToast('Smart Auto-Entry Complete', lastSummary, 'success');
        } catch (err: any) {
          this.showToast('Upload Error', err?.message || 'Failed to process uploaded document.', 'error');
        }
      });
    });
  }

  private applyLiveTableFilter(rawQuery: string): void {
    const q = rawQuery.trim().toLowerCase();
    const badge = document.getElementById('badgeSearchMatchCount');
    const tables = this.mountEl.querySelectorAll<HTMLTableElement>('.ops-table');
    let matchCount = 0;
    let totalRows = 0;

    tables.forEach(tbl => {
      const rows = tbl.querySelectorAll<HTMLTableRowElement>('tbody tr');
      rows.forEach(tr => {
        totalRows++;
        if (!q) {
          tr.style.display = '';
          return;
        }
        const text = (tr.textContent || '').toLowerCase();
        if (text.includes(q)) {
          tr.style.display = '';
          matchCount++;
        } else {
          tr.style.display = 'none';
        }
      });
    });

    if (badge) {
      if (!q) {
        badge.textContent = 'Ctrl+K';
        badge.style.background = '#e2e8f0';
        badge.style.color = '#64748b';
      } else {
        badge.textContent = `${matchCount}/${totalRows}`;
        badge.style.background = matchCount > 0 ? '#dcfce7' : '#fee2e2';
        badge.style.color = matchCount > 0 ? '#15803d' : '#b91c1c';
      }
    }
  }

  private showNewFundingModal(defaultSource: FundSourceType = 'Founder capital'): void {
    const nextId = opsStore.nextFundingId();
    const cashSummary = opsStore.getUnrestrictedCashSummary();

    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content" style="max-width: 680px;">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 14px;">
            <div>
              <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 4px 0;">Record Financing Transaction (${nextId})</h3>
              <p style="font-size: 12px; color: #64748b; margin: 0;">Chartered-Accountant Financing Ledger &bull; Equity, Grants, Loans &amp; Founder Drawings</p>
            </div>
            <span class="ops-badge badge-green">IFRS FOR SMEs</span>
          </div>

          <div id="fundAccountingPreview" style="background: var(--civ-surface-green); border: 1px solid var(--civ-border-green); border-radius: 10px; padding: 12px 14px; margin-bottom: 14px; font-size: 12px; color: var(--civ-brand-text);">
          </div>

          <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 14px; font-size: 11px;">
            <div style="background: var(--civ-surface-subtle); border: 1px solid var(--civ-border-subtle); border-radius: 8px; padding: 8px 10px;">
              <div style="color: #64748b; font-weight: 700;">UNRESTRICTED DRAWING LIMIT</div>
              <div style="font-size: 14px; font-weight: 800; color: #075545; margin-top: 2px;">GH₵${cashSummary.maxWithdrawableCash.toLocaleString('en-US', { minimumFractionDigits: 2 })}</div>
            </div>
            <div style="background: var(--civ-surface-subtle); border: 1px solid var(--civ-border-subtle); border-radius: 8px; padding: 8px 10px;">
              <div style="color: #64748b; font-weight: 700;">RING-FENCED GRANT CASH</div>
              <div style="font-size: 14px; font-weight: 800; color: #1d4ed8; margin-top: 2px;">GH₵${cashSummary.unspentRestrictedGrantCash.toLocaleString('en-US', { minimumFractionDigits: 2 })}</div>
            </div>
            <div style="background: var(--civ-surface-subtle); border: 1px solid var(--civ-border-subtle); border-radius: 8px; padding: 8px 10px;">
              <div style="color: #64748b; font-weight: 700;">OUTSTANDING LOANS PAYABLE</div>
              <div style="font-size: 14px; font-weight: 800; color: #b45309; margin-top: 2px;">GH₵${cashSummary.loansPayable.toLocaleString('en-US', { minimumFractionDigits: 2 })}</div>
            </div>
          </div>

          <form id="formNewFunding">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 12px;">
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #334155; display: block; margin-bottom: 4px;">Financing Transaction Type *</label>
                <select id="fundSource" required style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px; font-weight: 700; color: #0f172a;">
                  <option value="Founder capital" ${defaultSource === 'Founder capital' ? 'selected' : ''}>+ Founder Capital Injection (Owner Equity)</option>
                  <option value="Founder drawing" ${defaultSource === 'Founder drawing' ? 'selected' : ''}>− Founder Drawing / Withdrawal (Contra-Equity)</option>
                  <option value="NEIP funding" ${defaultSource === 'NEIP funding' ? 'selected' : ''}>+ NEIP Grant Tranche (Restricted Grant Reserve)</option>
                  <option value="Other Grant / Donor" ${defaultSource === 'Other Grant / Donor' ? 'selected' : ''}>+ Other Grant / Donor Fund (Restricted Grant Reserve)</option>
                  <option value="Bank / Microfinance Loan" ${defaultSource === 'Bank / Microfinance Loan' ? 'selected' : ''}>+ Bank / Microfinance Loan Drawdown (Debt Liability)</option>
                  <option value="Director / Shareholder Loan" ${defaultSource === 'Director / Shareholder Loan' ? 'selected' : ''}>+ Director / Shareholder Loan Advance (Debt Liability)</option>
                  <option value="Loan repayment" ${defaultSource === 'Loan repayment' ? 'selected' : ''}>− Loan Principal Repayment (Reduces Loans Payable)</option>
                </select>
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #334155; display: block; margin-bottom: 4px;">Transaction Date *</label>
                <input type="date" id="fundDate" required value="${formatYMD(new Date())}" style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #334155; display: block; margin-bottom: 4px;">Amount (GH₵) *</label>
                <input type="number" id="fundAmount" required min="1" step="0.01" placeholder="e.g. 5000.00" style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px; font-weight: 700;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #334155; display: block; margin-bottom: 4px;">Payment Channel *</label>
                <select id="fundMethod" style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  <option value="Bank transfer">Bank transfer</option>
                  <option value="Mobile money">Mobile money</option>
                  <option value="Cash">Cash</option>
                  <option value="Cheque">Cheque</option>
                </select>
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #334155; display: block; margin-bottom: 4px;">Counterparty / Grantor / Lender Name</label>
                <input type="text" id="fundParty" value="${defaultSource === 'Founder capital' || defaultSource === 'Founder drawing' ? 'Isaac Agya Koomson (Founder)' : ''}" placeholder="e.g. Isaac Agya Koomson / Ecobank / Mastercard Foundation" style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #334155; display: block; margin-bottom: 4px;">Bank / MoMo / Resolution Reference *</label>
                <input type="text" id="fundRef" required placeholder="e.g. EQ-INJ-2026-02 / DRW-2026-01 / LN-001" style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #334155; display: block; margin-bottom: 4px;">Budget / Allocation Category *</label>
                <select id="fundCategory" style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  <option value="Working Capital">Working Capital</option>
                  <option value="Founder Drawings / Distribution">Founder Drawings / Distribution</option>
                  <option value="Debt Service / Loan Repayment">Debt Service / Loan Repayment</option>
                  <option value="Tools & Equipment">Tools &amp; Equipment</option>
                  <option value="Branding & Uniforms">Branding &amp; Uniforms</option>
                  <option value="Transport / Mobility Support">Transport / Mobility Support</option>
                  <option value="Digital / Admin Setup">Digital / Admin Setup</option>
                  <option value="Reserve / Contingency">Reserve / Contingency</option>
                </select>
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; color: #334155; display: block; margin-bottom: 4px;">Purpose / Resolution Notes *</label>
                <input type="text" id="fundPurpose" required placeholder="e.g. Additional founder working capital injection" style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div id="fundInterestRow" style="display: none; grid-column: span 2; background: var(--civ-surface-amber); border: 1px solid var(--civ-border-amber); border-radius: 8px; padding: 10px 12px;">
                <label style="font-size: 12px; font-weight: 700; color: #92400e; display: block; margin-bottom: 4px;">Optional: Concurrent Loan Interest / Finance Charge Component (GH₵)</label>
                <input type="number" id="fundInterestAmt" min="0" step="0.01" value="0.00" placeholder="e.g. 450.00 (Booked automatically to P&L Operating Expenses)" style="width: 100%; padding: 7px 10px; border: 1px solid #fcd34d; border-radius: 6px;">
                <div style="font-size: 11px; color: #b45309; margin-top: 4px;">If your bank installment includes both Principal and Interest, enter the Principal above and the Interest here—the system splits them automatically into Balance Sheet Debt Reduction + P&amp;L Finance Expense.</div>
              </div>
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 14px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-brand-primary">Post Financing Entry</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      const sourceEl = document.getElementById('fundSource') as HTMLSelectElement;
      const catEl = document.getElementById('fundCategory') as HTMLSelectElement;
      const partyEl = document.getElementById('fundParty') as HTMLInputElement;
      const previewEl = document.getElementById('fundAccountingPreview') as HTMLElement;

      const updatePreview = () => {
        const src = sourceEl.value as FundSourceType;
        const intRow = document.getElementById('fundInterestRow') as HTMLElement | null;
        if (intRow) intRow.style.display = src === 'Loan repayment' ? 'block' : 'none';
        if (src === 'Founder capital') {
          catEl.value = 'Working Capital';
          if (!partyEl.value) partyEl.value = 'Isaac Agya Koomson (Founder)';
          previewEl.style.background = '#f0fdf4';
          previewEl.style.borderColor = '#bbf7d0';
          previewEl.innerHTML = `<strong>Double-Entry Accounting Treatment (Equity Injection):</strong><br/>• <strong>Debit:</strong> Cash &amp; Bank (+Asset) &nbsp;|&nbsp; <strong>Credit:</strong> Founder Capital / Owner Equity (+Equity)<br/>• <em>Excluded from Operating Revenue (GH₵0.00 P&amp;L distortion).</em>`;
        } else if (src === 'Founder drawing') {
          catEl.value = 'Founder Drawings / Distribution';
          if (!partyEl.value) partyEl.value = 'Isaac Agya Koomson (Founder)';
          previewEl.style.background = '#fef2f2';
          previewEl.style.borderColor = '#fecaca';
          previewEl.innerHTML = `<strong>Double-Entry Accounting Treatment (Founder Drawing / Contra-Equity):</strong><br/>• <strong>Debit:</strong> Founder Drawings (−Owner Equity) &nbsp;|&nbsp; <strong>Credit:</strong> Cash &amp; Bank (−Asset)<br/>• <em>Excluded from Operating Expenses. Guarded against withdrawing ring-fenced NEIP/Donor grants (Max withdrawable: <strong>GH₵${cashSummary.maxWithdrawableCash.toFixed(2)}</strong>).</em>`;
        } else if (src === 'NEIP funding' || src === 'Other Grant / Donor') {
          catEl.value = 'Tools & Equipment';
          previewEl.style.background = '#eff6ff';
          previewEl.style.borderColor = '#bfdbfe';
          previewEl.innerHTML = `<strong>Double-Entry Accounting Treatment (Restricted Capital Grant):</strong><br/>• <strong>Debit:</strong> Cash &amp; Bank (+Restricted Asset) &nbsp;|&nbsp; <strong>Credit:</strong> Restricted Grant Reserve (+Equity Reserve)<br/>• <em>Ring-fenced from Founder Drawings; tracked for donor compliance &amp; verification.</em>`;
        } else if (src === 'Bank / Microfinance Loan' || src === 'Director / Shareholder Loan') {
          catEl.value = 'Working Capital';
          previewEl.style.background = '#fffbeb';
          previewEl.style.borderColor = '#fde68a';
          previewEl.innerHTML = `<strong>Double-Entry Accounting Treatment (Debt / Loan Drawdown):</strong><br/>• <strong>Debit:</strong> Cash &amp; Bank (+Asset) &nbsp;|&nbsp; <strong>Credit:</strong> Loans Payable (+Liability)<br/>• <em>Not revenue. Creates a Balance Sheet repayment obligation.</em>`;
        } else if (src === 'Loan repayment') {
          catEl.value = 'Debt Service / Loan Repayment';
          previewEl.style.background = '#fffbeb';
          previewEl.style.borderColor = '#fde68a';
          previewEl.innerHTML = `<strong>Double-Entry Accounting Treatment (Loan Principal Repayment):</strong><br/>• <strong>Debit:</strong> Loans Payable (−Liability) &nbsp;|&nbsp; <strong>Credit:</strong> Cash &amp; Bank (−Asset)<br/>• <em>Principal repayment reduces Balance Sheet debt (Max outstanding debt: <strong>GH₵${cashSummary.loansPayable.toFixed(2)}</strong>). Record loan interest in the Expenses tab under "Loan Interest / Finance Charges".</em>`;
        }
      };

      sourceEl.addEventListener('change', updatePreview);
      updatePreview();

      document.getElementById('formNewFunding')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        try {
          const src = sourceEl.value as FundSourceType;
          const amt = parseFloat((document.getElementById('fundAmount') as HTMLInputElement).value);
          const line: FundingLine = {
            fundingId: nextId,
            dateReceived: (document.getElementById('fundDate') as HTMLInputElement).value,
            source: src,
            status: 'Received',
            amountRequested: amt,
            amountApproved: amt,
            amountReceived: amt,
            lenderOrGrantor: partyEl.value.trim() || undefined,
            description: (document.getElementById('fundPurpose') as HTMLInputElement).value.trim(),
            reportingConditions: catEl.value,
            paymentMethod: (document.getElementById('fundMethod') as HTMLSelectElement).value as any,
            documentReference: (document.getElementById('fundRef') as HTMLInputElement).value.trim(),
            notes: (document.getElementById('fundPurpose') as HTMLInputElement).value.trim()
          };

          const interestAmt = src === 'Loan repayment'
            ? (parseFloat((document.getElementById('fundInterestAmt') as HTMLInputElement)?.value || '0') || 0)
            : 0;

          opsStore.addFundingLine(line, 'Founder/CEO', interestAmt);
          this.closeModal();
          this.showToast(
            'Financing Entry Posted',
            interestAmt > 0
              ? `${line.fundingId} Principal GH₵${amt.toFixed(2)} + Interest Expense GH₵${interestAmt.toFixed(2)} split & reconciled.`
              : `${line.fundingId} (${line.source}) of GH₵${amt.toLocaleString('en-US', { minimumFractionDigits: 2 })} posted & reconciled.`
          );
        } catch (err: any) {
          this.showToast('Financing Entry Failed', err?.message || 'Could not post financing transaction.', 'error');
        }
      });
    });
  }

  private showCompanySettingsModal(): void {
    const s = opsStore.getState().settings;
    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content" style="max-width: 760px;">
          <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 4px 0;">Company Profile &amp; Fiscal Control Settings</h3>
          <p style="font-size: 12px; color: #64748b; margin: 0 0 14px 0;">Changes here immediately update all printed Quotations, Tax Invoices, Official Receipts, and Financial Controls.</p>
          <form id="formCompanySettings">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 12px;">
              <div>
                <label style="font-size: 11px; font-weight: 700; color: #334155;">Registered Company Name *</label>
                <input type="text" id="setCompName" required value="${this.escapeHtml(s.companyName)}" style="width: 100%; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11px; font-weight: 700; color: #334155;">Tagline</label>
                <input type="text" id="setTagline" value="${this.escapeHtml(s.tagline)}" style="width: 100%; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11px; font-weight: 700; color: #334155;">RGD Business Registration No.</label>
                <input type="text" id="setRegNo" value="${this.escapeHtml(s.businessRegNumber)}" placeholder="e.g. CS123456789" style="width: 100%; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11px; font-weight: 700; color: #334155;">GRA Tax Identification No. (TIN)</label>
                <input type="text" id="setTin" value="${this.escapeHtml(s.tin)}" placeholder="e.g. C00XXXXXXXX" style="width: 100%; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11px; font-weight: 700; color: #334155;">Official Phone</label>
                <input type="text" id="setPhone" value="${this.escapeHtml(s.phone)}" style="width: 100%; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11px; font-weight: 700; color: #334155;">Official Email</label>
                <input type="email" id="setEmail" value="${this.escapeHtml(s.email)}" style="width: 100%; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div style="grid-column: span 2;">
                <label style="font-size: 11px; font-weight: 700; color: #334155;">Office Address</label>
                <input type="text" id="setAddress" value="${this.escapeHtml(s.address)}" style="width: 100%; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div style="grid-column: span 2;">
                <label style="font-size: 11px; font-weight: 700; color: #334155;">Corporate Bank Account Details (Printed on Tax Invoices)</label>
                <input type="text" id="setBank" value="${this.escapeHtml(s.bankDetails)}" placeholder="e.g. Ecobank Ghana • East Legon Branch • Acc: 1441XXXXXXXXX • Civitas Estate Ltd" style="width: 100%; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div style="grid-column: span 2;">
                <label style="font-size: 11px; font-weight: 700; color: #334155;">MTN Mobile Money / Merchant Details (Printed on Tax Invoices)</label>
                <input type="text" id="setMomo" value="${this.escapeHtml(s.mobileMoneyDetails)}" style="width: 100%; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11px; font-weight: 700; color: #334155;">Reporting Year</label>
                <input type="number" id="setYear" value="${s.reportingYear}" min="2024" max="2035" style="width: 100%; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11px; font-weight: 700; color: #334155;">Report Date Mode (Leave blank for Live Today)</label>
                <input type="date" id="setReportDate" value="${this.escapeHtml(s.reportDateOverride || '')}" style="width: 100%; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11px; font-weight: 700; color: #334155;">Opening Cash Balance (GH₵)</label>
                <input type="number" id="setOpenCash" min="0" step="0.01" value="${s.openingCashBalance}" style="width: 100%; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11px; font-weight: 700; color: #334155;">Minimum Cash Reserve (GH₵ — Protected from Drawings)</label>
                <input type="number" id="setMinCash" min="0" step="0.01" value="${s.minimumCashReserve}" style="width: 100%; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11px; font-weight: 700; color: #334155;">CEO Expense Approval Threshold (GH₵)</label>
                <input type="number" id="setSpendLimit" min="0" step="1" value="${s.spendingApprovalThreshold}" style="width: 100%; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11px; font-weight: 700; color: #334155;">Default Invoice Terms (Days)</label>
                <input type="number" id="setPayTerms" min="0" value="${s.defaultPaymentTermsDays}" style="width: 100%; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11px; font-weight: 700; color: #334155;">Apply VAT / Output Tax on Invoices</label>
                <select id="setApplyTax" style="width: 100%; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  <option value="No" ${s.applyTax === 'No' ? 'selected' : ''}>No (Non-VAT / Exempt)</option>
                  <option value="Yes" ${s.applyTax === 'Yes' ? 'selected' : ''}>Yes (Apply GRA VAT Rate)</option>
                </select>
              </div>
              <div>
                <label style="font-size: 11px; font-weight: 700; color: #334155;">Tax Rate (% e.g. 15 for 15%)</label>
                <input type="number" id="setTaxRatePct" step="0.1" min="0" max="50" value="${roundMoney((s.taxRate || 0) * 100)}" style="width: 100%; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 14px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-brand-primary">Save Settings &amp; Sync</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      document.getElementById('formCompanySettings')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        try {
          const taxPct = parseFloat((document.getElementById('setTaxRatePct') as HTMLInputElement).value) || 0;
          opsStore.updateSettings({
            companyName: (document.getElementById('setCompName') as HTMLInputElement).value.trim(),
            tagline: (document.getElementById('setTagline') as HTMLInputElement).value.trim(),
            businessRegNumber: (document.getElementById('setRegNo') as HTMLInputElement).value.trim(),
            tin: (document.getElementById('setTin') as HTMLInputElement).value.trim(),
            phone: (document.getElementById('setPhone') as HTMLInputElement).value.trim(),
            email: (document.getElementById('setEmail') as HTMLInputElement).value.trim(),
            address: (document.getElementById('setAddress') as HTMLInputElement).value.trim(),
            bankDetails: (document.getElementById('setBank') as HTMLInputElement).value.trim(),
            mobileMoneyDetails: (document.getElementById('setMomo') as HTMLInputElement).value.trim(),
            reportingYear: parseInt((document.getElementById('setYear') as HTMLInputElement).value, 10) || 2026,
            reportDateOverride: (document.getElementById('setReportDate') as HTMLInputElement).value.trim(),
            openingCashBalance: parseFloat((document.getElementById('setOpenCash') as HTMLInputElement).value) || 0,
            minimumCashReserve: parseFloat((document.getElementById('setMinCash') as HTMLInputElement).value) || 0,
            spendingApprovalThreshold: parseFloat((document.getElementById('setSpendLimit') as HTMLInputElement).value) || 500,
            defaultPaymentTermsDays: parseInt((document.getElementById('setPayTerms') as HTMLInputElement).value, 10) || 7,
            applyTax: (document.getElementById('setApplyTax') as HTMLSelectElement).value as any,
            taxRate: roundMoney(taxPct / 100)
          });
          this.closeModal();
          this.showToast('Company Settings Updated', 'Profile, bank details, TIN, and fiscal thresholds saved & reconciled.');
        } catch (err: any) {
          this.showToast('Settings Error', err?.message || 'Failed to update settings.', 'error');
        }
      });
    });
  }

  private showEditInvoiceModal(invoiceNo: string): void {
    const inv = opsStore.getState().invoices.find(i => i.invoiceNo === invoiceNo);
    if (!inv) return;

    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content" style="max-width: 600px;">
          <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 4px 0;">Manage Invoice ${inv.invoiceNo}</h3>
          <p style="font-size: 12px; color: #64748b; margin: 0 0 14px 0;">
            ${this.escapeHtml(inv.customerName)} &bull; Original: <strong>GH₵${inv.amountBeforeTax.toFixed(2)}</strong> &bull; Paid: <strong>GH₵${(inv.paymentsReceived || 0).toFixed(2)}</strong> &bull; Balance: <strong>GH₵${(inv.balance || 0).toFixed(2)}</strong>
          </p>

          <form id="formEditInvoice" style="margin-bottom: 16px; padding-bottom: 14px; border-bottom: 1px solid #e2e8f0;">
            <div style="font-size: 11px; font-weight: 800; color: #075545; text-transform: uppercase; margin-bottom: 8px;">1. Update Terms or Billing Notes</div>
            <div style="display: grid; grid-template-columns: 1fr 2fr; gap: 10px; margin-bottom: 10px;">
              <div>
                <label style="font-size: 11px; font-weight: 700; color: #475569;">Terms (Days)</label>
                <input type="number" id="editInvTerms" value="${inv.termsDays ?? 7}" min="0" style="width: 100%; padding: 7px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11px; font-weight: 700; color: #475569;">Notes / Description</label>
                <input type="text" id="editInvNotes" value="${this.escapeHtml(inv.notes || '')}" style="width: 100%; padding: 7px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
            </div>
            <button type="submit" class="btn-brand-primary" style="font-size: 12px; padding: 7px 14px;">Save Invoice Details</button>
          </form>

          <form id="formCreditNote" style="margin-bottom: 16px; padding-bottom: 14px; border-bottom: 1px solid #e2e8f0;">
            <div style="font-size: 11px; font-weight: 800; color: #b45309; text-transform: uppercase; margin-bottom: 8px;">2. Issue Audited Credit Note (Reduces Revenue &amp; Balance)</div>
            <div style="display: grid; grid-template-columns: 1fr 2fr; gap: 10px; margin-bottom: 10px;">
              <div>
                <label style="font-size: 11px; font-weight: 700; color: #475569;">Credit Amount (GH₵)</label>
                <input type="number" id="cnAmount" step="0.01" min="0.01" max="${inv.amountBeforeTax}" placeholder="0.00" style="width: 100%; padding: 7px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11px; font-weight: 700; color: #475569;">Reason for Credit Note *</label>
                <input type="text" id="cnReason" placeholder="e.g. Service scope reduction / agreed goodwill adjustment" style="width: 100%; padding: 7px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
            </div>
            <button type="submit" class="btn-brand-outline" style="font-size: 12px; padding: 7px 14px; border-color: #d97706; color: #b45309;">Issue Credit Note</button>
          </form>

          <div style="display: flex; justify-content: space-between; align-items: center;">
            <button type="button" id="btnVoidInvoiceAction" class="btn-brand-outline" style="font-size: 12px; padding: 7px 14px; color: #b91c1c; border-color: #fecaca;">
              ✕ Void / Cancel Unpaid Invoice
            </button>
            <button type="button" id="btnModalCancel" class="btn-brand-outline">Close</button>
          </div>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      document.getElementById('formEditInvoice')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        try {
          opsStore.updateInvoice(invoiceNo, {
            termsDays: parseInt((document.getElementById('editInvTerms') as HTMLInputElement).value, 10) || 7,
            notes: (document.getElementById('editInvNotes') as HTMLInputElement).value.trim()
          });
          this.closeModal();
          this.showToast('Invoice Updated', `${invoiceNo} updated and logged to immutable audit trail.`);
        } catch (err: any) {
          this.showToast('Invoice Update Failed', err?.message || 'Failed to update invoice.', 'error');
        }
      });

      document.getElementById('formCreditNote')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        try {
          const amt = parseFloat((document.getElementById('cnAmount') as HTMLInputElement).value) || 0;
          const reason = (document.getElementById('cnReason') as HTMLInputElement).value.trim();
          opsStore.issueInvoiceCreditNote(invoiceNo, amt, reason);
          this.closeModal();
          this.showToast('Credit Note Issued', `GH₵${amt.toFixed(2)} credited against ${invoiceNo}.`, 'success');
        } catch (err: any) {
          this.showToast('Credit Note Failed', err?.message || 'Could not issue credit note.', 'error');
        }
      });

      document.getElementById('btnVoidInvoiceAction')?.addEventListener('click', async () => {
        const reason = await this.showPromptDialog({
          title: `Void / Cancel Invoice ${invoiceNo}`,
          message: 'Enter the documented business reason for voiding this unpaid invoice:',
          placeholder: 'e.g. Duplicate billing or client cancelled before dispatch',
          confirmLabel: 'Void Invoice',
          danger: true,
          required: true,
          minLength: 4
        });
        if (!reason) return;
        try {
          opsStore.cancelInvoice(invoiceNo, reason);
          this.closeModal();
          this.showToast('Invoice Voided', `${invoiceNo} marked Cancelled and logged to audit trail.`, 'warning');
        } catch (err: any) {
          this.showToast('Cancel Failed', err?.message || 'Could not cancel invoice.', 'error');
        }
      });
    });
  }

  private showEditCustomerModal(customerId: string): void {
    const cust = opsStore.getState().customers.find(c => c.customerId === customerId);
    if (!cust) return;

    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content" style="max-width: 560px;">
          <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 14px 0;">Edit Customer (${cust.customerId})</h3>
          <form id="formEditCustomer">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 12px;">
              <div>
                <label style="font-size: 11px; font-weight: 700; color: #475569;">Customer Name *</label>
                <input type="text" id="edCustName" required value="${this.escapeHtml(cust.customerName)}" style="width: 100%; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11px; font-weight: 700; color: #475569;">Phone *</label>
                <input type="text" id="edCustPhone" required value="${this.escapeHtml(cust.phone)}" style="width: 100%; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11px; font-weight: 700; color: #475569;">Email</label>
                <input type="email" id="edCustEmail" value="${this.escapeHtml(cust.email || '')}" style="width: 100%; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11px; font-weight: 700; color: #475569;">Category</label>
                <select id="edCustCat" style="width: 100%; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  ${['Homeowner', 'Tenant', 'Landlord', 'Short-let operator', 'Property manager', 'Small business', 'Diaspora owner'].map(cat => `<option value="${cat}" ${cust.category === cat ? 'selected' : ''}>${cat}</option>`).join('')}
                </select>
              </div>
              <div style="grid-column: span 2;">
                <label style="font-size: 11px; font-weight: 700; color: #475569;">Feedback / Account Notes</label>
                <input type="text" id="edCustNotes" value="${this.escapeHtml(cust.feedbackNotes || '')}" style="width: 100%; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 10px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-brand-primary">Save Changes</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      document.getElementById('formEditCustomer')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        try {
          opsStore.updateCustomer(customerId, {
            customerName: (document.getElementById('edCustName') as HTMLInputElement).value.trim(),
            phone: (document.getElementById('edCustPhone') as HTMLInputElement).value.trim(),
            email: (document.getElementById('edCustEmail') as HTMLInputElement).value.trim(),
            category: (document.getElementById('edCustCat') as HTMLSelectElement).value as any,
            feedbackNotes: (document.getElementById('edCustNotes') as HTMLInputElement).value.trim()
          });
          this.closeModal();
          this.showToast('Customer Updated', `${customerId} profile changes saved.`);
        } catch (err: any) {
          this.showToast('Customer Update Failed', err?.message || 'Failed to update customer.', 'error');
        }
      });
    });
  }

  private showNewAssetModal(): void {
    const nextId = opsStore.nextAssetId();
    const state = opsStore.getState();
    const today = formatYMD(new Date());
    const defLife = state.settings.defaultUsefulLifeYears || 4;
    const capThreshold = state.settings.capitalThreshold || 500;

    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content" style="max-width: 680px;">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px;">
            <div>
              <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 4px 0;">Register New Equipment / Fixed Asset (${nextId})</h3>
              <p style="font-size: 12px; color: #64748b; margin: 0;">Automatically computes straight-line depreciation and links Capital Expenditure (Capex) to keep all 52 controls balanced.</p>
            </div>
            <span class="ops-badge badge-ok">CAPEX ASSET</span>
          </div>

          <div id="assetDeprPreview" style="background: var(--civ-surface-green); border: 1px solid var(--civ-border-green); border-radius: 8px; padding: 10px 12px; margin-bottom: 14px; font-size: 12px; color: var(--civ-brand-text);">
            Enter purchase cost and useful life to preview monthly straight-line depreciation.
          </div>

          <form id="formNewAsset">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 12px;">
              <div style="grid-column: span 2;">
                <label style="font-size: 11.5px; font-weight: 700; color: #334155;">Equipment Name &amp; Model *</label>
                <input type="text" id="asDesc" required placeholder="e.g. Karcher HD 5/15 Pressure Washer / Makita Cordless Drill Kit" style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #334155;">Asset Category *</label>
                <select id="asCategory" style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  <option value="Cleaning equipment">Cleaning equipment</option>
                  <option value="Tools">Tools &amp; Machinery</option>
                  <option value="Safety equipment">Safety equipment &amp; PPE</option>
                  <option value="Phone or IT">Phone or IT</option>
                  <option value="Other">Other Equipment</option>
                </select>
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #334155;">Purchase Date *</label>
                <input type="date" id="asDate" required value="${today}" style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #334155;">Purchase Cost (GH₵) *</label>
                <input type="number" id="asCost" required min="1" step="0.01" placeholder="e.g. 3500.00" style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px; font-weight: 700;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #334155;">Useful Life (Years)</label>
                <input type="number" id="asLife" min="1" max="20" value="${defLife}" style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #334155;">Supplier / Vendor</label>
                <input type="text" id="asSupplier" placeholder="e.g. Melcom / ToolBox Ghana" style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #334155;">Serial Number / Receipt Ref</label>
                <input type="text" id="asSerial" placeholder="e.g. SN-KAR-8821 / INV-441" style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #334155;">Funding Source *</label>
                <select id="asFunding" style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  <option value="Operations (customer receipts)">Operations (customer receipts)</option>
                  <option value="Own funds">Own funds (Founder Capital)</option>
                  <option value="NEIP funding">NEIP funding (Category A: Equipment &amp; Tools)</option>
                  <option value="Other Grant / Donor">Other Grant / Donor</option>
                  <option value="Loan facility">Loan facility</option>
                </select>
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #334155;">Custodian / Assigned Store</label>
                <input type="text" id="asCustodian" value="Operations Store (Accra)" style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #334155;">Condition</label>
                <select id="asCondition" style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  <option value="Good">Good (New / Excellent)</option>
                  <option value="Fair">Fair</option>
                  <option value="Poor">Poor</option>
                </select>
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #334155;">Payment Channel</label>
                <select id="asPayMethod" style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  <option value="Bank transfer">Bank transfer</option>
                  <option value="Mobile money">Mobile money</option>
                  <option value="Cash">Cash</option>
                </select>
              </div>
            </div>

            <div style="background: var(--civ-surface-subtle); border: 1px solid var(--civ-border-subtle); border-radius: 8px; padding: 10px 12px; margin-bottom: 14px;">
              <label style="display: flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 700; color: #0f172a; cursor: pointer;">
                <input type="checkbox" id="chkAssetAutoCapex" checked style="width: 15px; height: 15px; accent-color: #075545;">
                Automatically post linked Capital Expenditure (Capex) voucher to Expenses Register
              </label>
              <div style="font-size: 11px; color: #64748b; margin-top: 3px; padding-left: 23px;">
                Recommended for all new purchases so Cash Flow, NEIP Category A utilisation, and Asset-Expense Control Checks remain 100% reconciled. Uncheck only if registering already-owned equipment.
              </div>
            </div>

            <div style="display: flex; justify-content: flex-end; gap: 10px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-brand-primary">Register Equipment Asset</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      const costEl = document.getElementById('asCost') as HTMLInputElement;
      const lifeEl = document.getElementById('asLife') as HTMLInputElement;
      const previewEl = document.getElementById('assetDeprPreview') as HTMLElement;

      const updateDeprPreview = () => {
        const c = parseFloat(costEl.value) || 0;
        const yrs = Math.max(1, parseInt(lifeEl.value, 10) || defLife);
        if (c <= 0) {
          previewEl.innerHTML = 'Enter purchase cost and useful life to preview monthly straight-line depreciation.';
          return;
        }
        const monthly = roundMoney(c / (yrs * 12));
        const annual = roundMoney(c / yrs);
        const capNote = c >= capThreshold
          ? `<strong>Capitalised Fixed Asset:</strong> Straight-line depreciation = <strong>GH₵${monthly.toFixed(2)}/month</strong> (GH₵${annual.toFixed(2)}/year over ${yrs} yrs).`
          : `<strong>Below Capital Threshold (GH₵${capThreshold}):</strong> Recorded on Asset Register without monthly depreciation.`;
        previewEl.innerHTML = capNote;
      };
      costEl.addEventListener('input', updateDeprPreview);
      lifeEl.addEventListener('input', updateDeprPreview);

      document.getElementById('formNewAsset')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        try {
          const cost = parseFloat(costEl.value) || 0;
          const yrs = Math.max(1, parseInt(lifeEl.value, 10) || defLife);
          const fundingSrc = (document.getElementById('asFunding') as HTMLSelectElement).value as any;
          const autoCapex = (document.getElementById('chkAssetAutoCapex') as HTMLInputElement).checked;
          const serial = (document.getElementById('asSerial') as HTMLInputElement).value.trim();

          const asset: Asset = {
            assetId: nextId,
            description: (document.getElementById('asDesc') as HTMLInputElement).value.trim(),
            assetCategory: (document.getElementById('asCategory') as HTMLSelectElement).value as any,
            purchaseDate: (document.getElementById('asDate') as HTMLInputElement).value,
            supplier: (document.getElementById('asSupplier') as HTMLInputElement).value.trim() || undefined,
            purchaseCost: cost,
            fundingSource: fundingSrc,
            grantCategory: fundingSrc === 'NEIP funding' ? 'Equipment and tools' : undefined,
            serialNumber: serial || undefined,
            custodian: (document.getElementById('asCustodian') as HTMLInputElement).value.trim() || 'Operations Store',
            condition: (document.getElementById('asCondition') as HTMLSelectElement).value as any,
            depreciationMethod: cost >= capThreshold ? 'Straight-line' : 'None',
            usefulLifeYears: yrs,
            residualValue: 0,
            status: 'In use'
          };

          const res = opsStore.addAssetWithCapex(asset, {
            autoPostCapexExpense: autoCapex,
            paymentMethod: (document.getElementById('asPayMethod') as HTMLSelectElement).value as any,
            paymentReference: serial || `CAPEX-${nextId}`,
            paymentStatus: 'Paid'
          });
          this.closeModal();
          this.showToast(
            'Equipment Registered',
            `${res.asset.assetId} (${res.asset.description}) added${res.expenseId ? ` & linked to Capex ${res.expenseId}` : ''}.`
          );
        } catch (err: any) {
          this.showToast('Asset Registration Failed', err?.message || 'Could not register equipment asset.', 'error');
        }
      });
    });
  }

  private showEditAssetModal(assetId: string): void {
    const a = opsStore.getState().assets.find(x => x.assetId === assetId);
    if (!a) return;

    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content" style="max-width: 540px;">
          <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 14px 0;">Edit Equipment (${a.assetId})</h3>
          <form id="formEditAsset">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 14px;">
              <div style="grid-column: span 2;">
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Description *</label>
                <input type="text" id="edAsDesc" required value="${this.escapeHtml(a.description)}" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Custodian / Store</label>
                <input type="text" id="edAsCust" value="${this.escapeHtml(a.custodian || '')}" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Serial Number</label>
                <input type="text" id="edAsSerial" value="${this.escapeHtml(a.serialNumber || '')}" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Condition</label>
                <select id="edAsCond" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  ${['Good', 'Fair', 'Poor', 'Under repair', 'Disposed'].map(c => `<option value="${c}" ${a.condition === c ? 'selected' : ''}>${c}</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Operational Status</label>
                <select id="edAsStatus" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  ${['In use', 'Under maintenance', 'Disposed', 'Lost'].map(st => `<option value="${st}" ${a.status === st ? 'selected' : ''}>${st}</option>`).join('')}
                </select>
              </div>
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 10px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-brand-primary">Save Equipment Update</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      document.getElementById('formEditAsset')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        opsStore.updateAsset(assetId, {
          description: (document.getElementById('edAsDesc') as HTMLInputElement).value.trim(),
          custodian: (document.getElementById('edAsCust') as HTMLInputElement).value.trim(),
          serialNumber: (document.getElementById('edAsSerial') as HTMLInputElement).value.trim() || undefined,
          condition: (document.getElementById('edAsCond') as HTMLSelectElement).value as any,
          status: (document.getElementById('edAsStatus') as HTMLSelectElement).value as any
        });
        this.closeModal();
        this.showToast('Equipment Updated', `${assetId} details saved.`);
      });
    });
  }

  private showLogMaintenanceModal(defaultAssetId?: string): void {
    const state = opsStore.getState();
    if (state.assets.length === 0) {
      this.showToast('Add Equipment First', 'Register at least one Equipment Asset before logging maintenance.', 'error');
      this.showNewAssetModal();
      return;
    }
    const nextId = opsStore.nextMaintenanceLogId();
    const today = formatYMD(new Date());

    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content" style="max-width: 560px;">
          <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 14px 0;">Log Equipment Maintenance (${nextId})</h3>
          <form id="formNewMaint">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 12px;">
              <div style="grid-column: span 2;">
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Equipment Asset *</label>
                <select id="mtAsset" required style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  ${state.assets.map(a => `<option value="${a.assetId}" ${a.assetId === defaultAssetId ? 'selected' : ''}>${a.assetId} &bull; ${this.escapeHtml(a.description)}</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Maintenance Date *</label>
                <input type="date" id="mtDate" required value="${today}" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Type</label>
                <select id="mtType" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  <option value="Service">Routine Service</option>
                  <option value="Repair">Repair</option>
                  <option value="Inspection">Safety Inspection</option>
                </select>
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Cost (GH₵)</label>
                <input type="number" id="mtCost" min="0" step="0.01" value="0" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Performed By</label>
                <input type="text" id="mtBy" placeholder="Technician / Workshop" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Next Service Due</label>
                <input type="date" id="mtNextDue" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div style="grid-column: span 2;">
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Work Performed *</label>
                <input type="text" id="mtDesc" required placeholder="e.g. Replaced pressure nozzle, changed pump oil &amp; tested seals" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 10px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-brand-primary">Save Maintenance Log</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      document.getElementById('formNewMaint')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const log: MaintenanceLog = {
          logId: nextId,
          assetId: (document.getElementById('mtAsset') as HTMLSelectElement).value,
          maintenanceDate: (document.getElementById('mtDate') as HTMLInputElement).value,
          type: (document.getElementById('mtType') as HTMLSelectElement).value as any,
          description: (document.getElementById('mtDesc') as HTMLInputElement).value.trim(),
          cost: parseFloat((document.getElementById('mtCost') as HTMLInputElement).value) || 0,
          performedBy: (document.getElementById('mtBy') as HTMLInputElement).value.trim() || undefined,
          nextDueDate: (document.getElementById('mtNextDue') as HTMLInputElement).value || undefined
        };
        opsStore.addMaintenanceLog(log);
        this.closeModal();
        this.showToast('Maintenance Logged', `${nextId} saved for ${log.assetId}.`);
      });
    });
  }

  private showNewContractorModal(): void {
    const nextId = opsStore.nextContractorId();
    const today = formatYMD(new Date());

    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content" style="max-width: 640px;">
          <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 6px 0;">Register Field Professional / Artisan (${nextId})</h3>
          <p style="font-size: 12px; color: #64748b; margin: 0 0 14px 0;">Professionals become <strong>Eligible</strong> for dispatch once Vetting is <em>Verified</em> and Safety Orientation/Training is recorded.</p>
          <form id="formNewContractor">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 14px;">
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Full Name *</label>
                <input type="text" id="ctrName" required placeholder="e.g. Samuel Boateng" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Phone / WhatsApp *</label>
                <input type="text" id="ctrPhone" required placeholder="+233 24 000 0000" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Worker Type *</label>
                <select id="ctrType" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  <option value="Independent contractor">Independent contractor</option>
                  <option value="Temporary worker">Temporary worker</option>
                  <option value="Salaried employee">Salaried employee</option>
                </select>
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Primary Trade *</label>
                <select id="ctrTrade" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  ${['Cleaner', 'Cleaning team leader', 'Plumber', 'Electrician', 'Handyman', 'Painter', 'Tiler', 'AC technician', 'Property inspector'].map(t => `<option value="${t}">${t}</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Vetting Status</label>
                <select id="ctrVetting" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  <option value="Verified">Verified (Ghana Card + Ref Checked)</option>
                  <option value="In progress">In progress</option>
                  <option value="Not started">Not started</option>
                </select>
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Training &amp; Safety Status</label>
                <select id="ctrTraining" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  <option value="Safety orientation done">Safety orientation done</option>
                  <option value="Skills verified">Skills verified</option>
                  <option value="Fully trained">Fully trained</option>
                  <option value="None">None</option>
                </select>
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Agreed Rate (GH₵) *</label>
                <input type="number" id="ctrRate" required min="1" step="1" value="150" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Rate Basis</label>
                <select id="ctrBasis" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  <option value="Per day">Per day</option>
                  <option value="Per assignment">Per assignment</option>
                </select>
              </div>
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 10px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-brand-primary">Register Professional</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      document.getElementById('formNewContractor')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        try {
          const vetting = (document.getElementById('ctrVetting') as HTMLSelectElement).value as any;
          const training = (document.getElementById('ctrTraining') as HTMLSelectElement).value as any;
          const c: Contractor = {
            contractorId: nextId,
            contractorName: (document.getElementById('ctrName') as HTMLInputElement).value.trim(),
            workerType: (document.getElementById('ctrType') as HTMLSelectElement).value as any,
            trade: (document.getElementById('ctrTrade') as HTMLSelectElement).value as any,
            phone: (document.getElementById('ctrPhone') as HTMLInputElement).value.trim(),
            coverageArea: 'East Legon',
            vettingStatus: vetting,
            vettingDate: vetting === 'Verified' ? today : undefined,
            trainingStatus: training,
            safetyOrientationDate: training !== 'None' ? today : undefined,
            agreedRate: parseFloat((document.getElementById('ctrRate') as HTMLInputElement).value) || 150,
            rateBasis: (document.getElementById('ctrBasis') as HTMLSelectElement).value as any,
            startDate: today,
            status: 'Active'
          };
          opsStore.addContractor(c);
          this.closeModal();
          this.showToast('Professional Registered', `${c.contractorId} (${c.contractorName} · ${c.trade}) added to Field Workforce.`);
        } catch (err: any) {
          this.showToast('Onboarding Failed', err?.message || 'Could not add field professional.', 'error');
        }
      });
    });
  }

  private showEditContractorModal(contractorId: string): void {
    const c = opsStore.getState().contractors.find(x => x.contractorId === contractorId);
    if (!c) return;

    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content" style="max-width: 540px;">
          <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 14px 0;">Edit / Verify Professional (${c.contractorId})</h3>
          <form id="formEditContractor">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 14px;">
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Full Name</label>
                <input type="text" id="edCtrName" required value="${this.escapeHtml(c.contractorName)}" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Phone</label>
                <input type="text" id="edCtrPhone" required value="${this.escapeHtml(c.phone)}" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Vetting Status</label>
                <select id="edCtrVetting" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  ${['Verified', 'In progress', 'Not started', 'Rejected'].map(v => `<option value="${v}" ${c.vettingStatus === v ? 'selected' : ''}>${v}</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Training Status</label>
                <select id="edCtrTraining" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  ${['None', 'Safety orientation done', 'Skills verified', 'Fully trained'].map(t => `<option value="${t}" ${c.trainingStatus === t ? 'selected' : ''}>${t}</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Agreed Rate (GH₵)</label>
                <input type="number" id="edCtrRate" value="${c.agreedRate || 150}" min="1" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Status</label>
                <select id="edCtrStatus" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  <option value="Active" ${c.status === 'Active' ? 'selected' : ''}>Active</option>
                  <option value="Inactive" ${c.status === 'Inactive' ? 'selected' : ''}>Inactive</option>
                </select>
              </div>
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 10px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-brand-primary">Save Verification</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      document.getElementById('formEditContractor')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        opsStore.updateContractor(contractorId, {
          contractorName: (document.getElementById('edCtrName') as HTMLInputElement).value.trim(),
          phone: (document.getElementById('edCtrPhone') as HTMLInputElement).value.trim(),
          vettingStatus: (document.getElementById('edCtrVetting') as HTMLSelectElement).value as any,
          trainingStatus: (document.getElementById('edCtrTraining') as HTMLSelectElement).value as any,
          agreedRate: parseFloat((document.getElementById('edCtrRate') as HTMLInputElement).value) || c.agreedRate,
          status: (document.getElementById('edCtrStatus') as HTMLSelectElement).value as any
        });
        this.closeModal();
        this.showToast('Workforce Profile Updated', `${contractorId} vetting & eligibility recalculated.`);
      });
    });
  }

  private showNewPropertyModal(): void {
    const state = opsStore.getState();
    if (state.customers.length === 0) {
      this.showToast('Add a Customer First', 'Register a Customer before attaching a Property.', 'error');
      this.showNewCustomerModal();
      return;
    }
    const nextId = opsStore.nextPropertyId();

    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content" style="max-width: 600px;">
          <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 14px 0;">Register Client Property (${nextId})</h3>
          <form id="formNewProperty">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 12px;">
              <div style="grid-column: span 2;">
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Property Owner / Client *</label>
                <select id="propCust" required style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  ${state.customers.map(c => `<option value="${c.customerId}">${c.customerId} &bull; ${this.escapeHtml(c.customerName)} (${c.area})</option>`).join('')}
                </select>
              </div>
              <div style="grid-column: span 2;">
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Address / GhanaPost GPS / Description *</label>
                <input type="text" id="propAddr" required placeholder="e.g. 14 Lagos Ave, East Legon (GD-042-1182)" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Property Type</label>
                <select id="propType" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  ${['House', 'Apartment', 'Townhouse', 'Office', 'Shop', 'Short-let unit', 'Other'].map(t => `<option value="${t}">${t}</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Area (Accra / Tema)</label>
                <select id="propArea" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  ${['East Legon', 'Spintex', 'Adenta', 'Airport Residential', 'Cantonments & Labone', 'Dzorwulu & Roman Ridge', 'Tema Community 25', 'Sakumono & Lashibi', 'Other Accra', 'Other Tema'].map(ar => `<option value="${ar}">${ar}</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Occupancy / Use</label>
                <select id="propUse" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  ${['Owner-occupied', 'Rented out', 'Short-let', 'Vacant', 'Commercial'].map(u => `<option value="${u}">${u}</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Number of Units</label>
                <input type="number" id="propUnits" value="1" min="1" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div style="grid-column: span 2;">
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Access &amp; Caretaker Instructions</label>
                <input type="text" id="propAccess" placeholder="e.g. Call caretaker Kwesi 24h ahead; gate code on file" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 10px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-brand-primary">Register Property</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      document.getElementById('formNewProperty')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const prop: Property = {
          propertyId: nextId,
          customerId: (document.getElementById('propCust') as HTMLSelectElement).value,
          propertyType: (document.getElementById('propType') as HTMLSelectElement).value as any,
          addressOrDescription: (document.getElementById('propAddr') as HTMLInputElement).value.trim(),
          area: (document.getElementById('propArea') as HTMLSelectElement).value as any,
          propertyUse: (document.getElementById('propUse') as HTMLSelectElement).value as any,
          units: parseInt((document.getElementById('propUnits') as HTMLInputElement).value, 10) || 1,
          accessInstructions: (document.getElementById('propAccess') as HTMLInputElement).value.trim() || undefined,
          active: 'Yes'
        };
        opsStore.addProperty(prop);
        this.closeModal();
        this.showToast('Property Added', `${prop.propertyId} (${prop.addressOrDescription}) ready for jobs & inspections.`);
      });
    });
  }

  private showEditJobModal(jobId: string): void {
    const j = opsStore.getState().jobs.find(x => x.jobId === jobId);
    if (!j) return;

    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content" style="max-width: 540px;">
          <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 14px 0;">Edit / Reschedule Job (${j.jobId})</h3>
          <form id="formEditJob">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 14px;">
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Job Status</label>
                <select id="edJobStatus" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  ${['Requested', 'Assessed', 'Approved', 'Scheduled', 'Assigned', 'In progress', 'Quality inspection', 'Accepted by customer', 'Invoiced', 'Paid', 'Closed', 'Cancelled'].map(st => `<option value="${st}" ${j.status === st ? 'selected' : ''}>${st}</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Scheduled Date</label>
                <input type="date" id="edJobDate" value="${j.scheduledDate || formatYMD(new Date())}" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div style="grid-column: span 2;">
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Description / Site Notes</label>
                <input type="text" id="edJobDesc" value="${this.escapeHtml(j.description || '')}" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 10px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-brand-primary">Save Job Update</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      document.getElementById('formEditJob')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        opsStore.updateJob(jobId, {
          status: (document.getElementById('edJobStatus') as HTMLSelectElement).value as any,
          scheduledDate: (document.getElementById('edJobDate') as HTMLInputElement).value,
          description: (document.getElementById('edJobDesc') as HTMLInputElement).value.trim()
        });
        this.closeModal();
        this.showToast('Job Updated', `${jobId} schedule & status updated.`);
      });
    });
  }

  private showNewRiskModal(): void {
    const nextId = opsStore.nextRiskId();
    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content" style="max-width: 560px;">
          <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 14px 0;">Log Governance / Operational Risk (${nextId})</h3>
          <form id="formNewRisk">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 12px;">
              <div style="grid-column: span 2;">
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Risk Description *</label>
                <input type="text" id="rkDesc" required placeholder="e.g. Delayed corporate invoice settlement impacting cash cover" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Category</label>
                <select id="rkCat" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  ${['Financial', 'Operational', 'Compliance', 'Safety', 'People', 'Strategic', 'Reputation', 'Technology'].map(c => `<option value="${c}">${c}</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Risk Owner</label>
                <input type="text" id="rkOwner" value="Isaac Agya Koomson" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Probability (1–5)</label>
                <input type="number" id="rkProb" min="1" max="5" value="3" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Impact (1–5)</label>
                <input type="number" id="rkImpact" min="1" max="5" value="3" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div style="grid-column: span 2;">
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Mitigation Control *</label>
                <input type="text" id="rkMit" required placeholder="e.g. Require 50% mobilisation deposit on jobs > GH₵1,000" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 10px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-brand-primary">Log Risk</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      document.getElementById('formNewRisk')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const r: RiskItem = {
          riskId: nextId,
          lastReviewed: formatYMD(new Date()),
          category: (document.getElementById('rkCat') as HTMLSelectElement).value as any,
          riskDescription: (document.getElementById('rkDesc') as HTMLInputElement).value.trim(),
          probability: Math.min(5, Math.max(1, parseInt((document.getElementById('rkProb') as HTMLInputElement).value, 10) || 3)) as any,
          impact: Math.min(5, Math.max(1, parseInt((document.getElementById('rkImpact') as HTMLInputElement).value, 10) || 3)) as any,
          mitigation: (document.getElementById('rkMit') as HTMLInputElement).value.trim(),
          owner: (document.getElementById('rkOwner') as HTMLInputElement).value.trim(),
          status: 'Open'
        };
        opsStore.addRisk(r);
        this.closeModal();
        this.showToast('Risk Logged', `${nextId} scored and added to Risk Register.`);
      });
    });
  }

  private showEditRiskModal(riskId: string): void {
    const r = opsStore.getState().risks.find(x => x.riskId === riskId);
    if (!r) return;
    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content" style="max-width: 500px;">
          <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 12px 0;">Update Risk (${r.riskId})</h3>
          <form id="formEditRisk">
            <div style="margin-bottom: 12px;">
              <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Status</label>
              <select id="edRkStatus" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
                ${['Open', 'Mitigated', 'Accepted', 'Closed'].map(s => `<option value="${s}" ${r.status === s ? 'selected' : ''}>${s}</option>`).join('')}
              </select>
            </div>
            <div style="margin-bottom: 14px;">
              <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Mitigation Notes</label>
              <input type="text" id="edRkMit" value="${this.escapeHtml(r.mitigation || '')}" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 10px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-brand-primary">Save</button>
            </div>
          </form>
        </div>
      </div>
    `;
    this.showModal(modalHtml, () => {
      document.getElementById('formEditRisk')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        opsStore.updateRisk(riskId, {
          status: (document.getElementById('edRkStatus') as HTMLSelectElement).value as any,
          mitigation: (document.getElementById('edRkMit') as HTMLInputElement).value.trim()
        });
        this.closeModal();
        this.showToast('Risk Updated', `${riskId} status saved.`);
      });
    });
  }

  private showEditComplianceModal(itemId: string): void {
    const cp = opsStore.getState().compliance.find(x => x.itemId === itemId);
    if (!cp) return;
    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content" style="max-width: 540px;">
          <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 6px 0;">Update Compliance Item (${cp.itemId})</h3>
          <p style="font-size: 12px; color: #475569; margin: 0 0 14px 0;">${this.escapeHtml(cp.item)}</p>
          <form id="formEditCompliance">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 12px;">
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Status</label>
                <select id="edCpStatus" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  ${['Valid', 'Pending', 'Expired', 'Not required', 'Exception open', 'Closed'].map(s => `<option value="${s}" ${cp.status === s ? 'selected' : ''}>${s}</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Expiry / Renewal Date</label>
                <input type="date" id="edCpExpiry" value="${cp.expiryOrDueDate || ''}" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div style="grid-column: span 2;">
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Verification Reference / Notes</label>
                <input type="text" id="edCpNotes" value="${this.escapeHtml(cp.notes || '')}" placeholder="Certificate number, insurer policy #, or RGD/GRA reference" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 10px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-brand-primary">Save Compliance Status</button>
            </div>
          </form>
        </div>
      </div>
    `;
    this.showModal(modalHtml, () => {
      document.getElementById('formEditCompliance')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        opsStore.updateCompliance(itemId, {
          status: (document.getElementById('edCpStatus') as HTMLSelectElement).value as any,
          expiryOrDueDate: (document.getElementById('edCpExpiry') as HTMLInputElement).value || undefined,
          notes: (document.getElementById('edCpNotes') as HTMLInputElement).value.trim()
        });
        this.closeModal();
        this.showToast('Compliance Updated', `${itemId} updated in Statutory Register.`);
      });
    });
  }

  private showNewIncidentModal(): void {
    const nextId = opsStore.nextIncidentId();
    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content" style="max-width: 560px;">
          <h3 style="font-size: 18px; font-weight: 800; color: #b91c1c; margin: 0 0 14px 0;">Log Safety / Service Incident (${nextId})</h3>
          <form id="formNewIncident">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 12px;">
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Incident Date *</label>
                <input type="date" id="incDate" required value="${formatYMD(new Date())}" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Type</label>
                <select id="incType" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  ${['Safety injury', 'Near miss', 'Property damage', 'Customer complaint', 'Misconduct', 'Equipment loss', 'Other'].map(t => `<option value="${t}">${t}</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Severity</label>
                <select id="incSev" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
                  <option value="Low">Low</option>
                  <option value="Medium">Medium</option>
                  <option value="High">High</option>
                </select>
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Assigned Owner</label>
                <input type="text" id="incOwner" value="Isaac Agya Koomson" style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;">
              </div>
              <div style="grid-column: span 2;">
                <label style="font-size: 11.5px; font-weight: 700; color: #475569;">Incident Details *</label>
                <textarea id="incDesc" required rows="2" placeholder="Describe what happened and immediate containment action..." style="width: 100%; padding: 8px; border: 1px solid #cbd5e1; border-radius: 6px;"></textarea>
              </div>
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 10px;">
              <button type="button" id="btnModalCancel" class="btn-brand-outline">Cancel</button>
              <button type="submit" class="btn-danger">Log Incident</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      document.getElementById('formNewIncident')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const inc: Incident = {
          incidentId: nextId,
          incidentDate: (document.getElementById('incDate') as HTMLInputElement).value,
          type: (document.getElementById('incType') as HTMLSelectElement).value as any,
          severity: (document.getElementById('incSev') as HTMLSelectElement).value as any,
          description: (document.getElementById('incDesc') as HTMLTextAreaElement).value.trim(),
          reportedBy: (document.getElementById('incOwner') as HTMLInputElement).value.trim(),
          status: 'Open'
        };
        opsStore.addIncident(inc);
        this.closeModal();
        this.showToast('Incident Logged', `${nextId} recorded for investigation.`);
      });
    });
  }

  private showCloudSyncModal(): void {
    if (!opsStore.canCurrentUser('IMPORT_RESET_DATABASE')) {
      this.showToast('Restricted Access', 'Cloud Administration controls are restricted to Founder / CEO only.', 'error');
      return;
    }
    const cs = opsStore.getCloudSyncState();
    const statusBadgeClass =
      cs.status === 'synced' ? 'badge-ok' :
      cs.status === 'setup_required' || cs.status === 'auth_required' ? 'badge-pending' :
      cs.status === 'error' ? 'badge-attention' : 'badge-reconciled';

    const modalHtml = `
      <div class="ops-modal-backdrop" id="opsModal">
        <div class="ops-modal-content" style="max-width: 740px;">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 14px;">
            <div>
              <h3 style="font-size: 18px; font-weight: 800; color: #075545; margin: 0 0 4px 0;">Supabase Enterprise Cloud &amp; Private Storage</h3>
              <p style="font-size: 12px; color: #64748b; margin: 0;">Zero Anonymous Access &bull; Authenticated Staff JWT &bull; Private Signed Receipt Storage</p>
            </div>
            <span class="ops-badge ${statusBadgeClass}">${cs.status.toUpperCase().replace('_', ' ')}</span>
          </div>

          <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; margin-bottom: 14px; font-size: 12px;">
            <div style="background: var(--civ-surface-subtle); border: 1px solid var(--civ-border-subtle); border-radius: 8px; padding: 10px 12px;">
              <div style="font-size: 10px; font-weight: 700; color: #64748b; text-transform: uppercase;">Authenticated Session</div>
              <div style="font-weight: 700; color: #075545; margin-top: 3px; display: inline-flex; align-items: center; gap: 5px;">${cs.authEmail ? `${icon('lock', 13)} ${this.escapeHtml(cs.authEmail)}` : `${icon('alert', 13)} Not Signed Into Cloud Auth`}</div>
            </div>
            <div style="background: var(--civ-surface-subtle); border: 1px solid var(--civ-border-subtle); border-radius: 8px; padding: 10px 12px;">
              <div style="font-size: 10px; font-weight: 700; color: #64748b; text-transform: uppercase;">Workspace &amp; Private Portal</div>
              <div style="font-weight: 700; color: #0f172a; margin-top: 3px;">${this.escapeHtml(cs.workspaceId)} &bull; mos.civitasestate.com</div>
            </div>
            <div style="background: var(--civ-surface-subtle); border: 1px solid var(--civ-border-subtle); border-radius: 8px; padding: 10px 12px;">
              <div style="font-size: 10px; font-weight: 700; color: #64748b; text-transform: uppercase;">Cloud Version &amp; Realtime</div>
              <div style="font-weight: 700; color: #0f172a; margin-top: 3px;">v${cs.cloudVersion} &bull; <span style="color: ${cs.realtimeConnected ? '#15803d' : '#64748b'};">${cs.realtimeConnected ? 'Realtime Connected' : 'Standby'}</span></div>
            </div>
            <div style="background: var(--civ-surface-subtle); border: 1px solid var(--civ-border-subtle); border-radius: 8px; padding: 10px 12px;">
              <div style="font-size: 10px; font-weight: 700; color: #64748b; text-transform: uppercase;">Last Synced</div>
              <div style="font-weight: 700; color: #0f172a; margin-top: 3px;">${cs.lastSyncedAt ? cs.lastSyncedAt.replace('T', ' ').slice(0, 19) + ' UTC' : 'Not yet synced'}</div>
            </div>
          </div>

          ${cs.message ? `
            <div style="background: ${cs.status === 'setup_required' || cs.status === 'auth_required' ? '#fffbeb' : cs.status === 'synced' ? '#f0fdf4' : '#f8fafc'}; border: 1px solid ${cs.status === 'setup_required' || cs.status === 'auth_required' ? '#fde68a' : cs.status === 'synced' ? '#bbf7d0' : '#e2e8f0'}; border-radius: 8px; padding: 10px 12px; margin-bottom: 14px; font-size: 12px; color: #0f172a;">
              <strong>Status Detail:</strong> ${this.escapeHtml(cs.message)}
            </div>
          ` : ''}

          <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px;">
            <button type="button" id="btnCloudPullSync" class="btn-brand-primary" style="font-size: 12px; padding: 8px 14px;">${icon('refresh', 13)} Sync Now (Pull &amp; Verify)</button>
            <button type="button" id="btnCloudForcePush" class="btn-brand-outline" style="font-size: 12px; padding: 8px 14px;">${icon('cloud', 13)} Push Local State to Cloud</button>
            <button type="button" id="btnCopySupabaseSql" class="btn-brand-outline" style="font-size: 12px; padding: 8px 14px; border-color: #1d4ed8; color: #1d4ed8;">${icon('copy', 13)} Copy Lockdown SQL</button>
            <a href="${cs.sqlEditorUrl}" target="_blank" rel="noopener" class="btn-brand-outline" style="font-size: 12px; padding: 8px 14px; text-decoration: none;">${icon('external', 12)} SQL Editor</a>
            <a href="${cs.authUsersUrl}" target="_blank" rel="noopener" class="btn-brand-outline" style="font-size: 12px; padding: 8px 14px; text-decoration: none;">${icon('team', 13)} Manage Auth Users</a>
          </div>

          <div style="margin-bottom: 14px;">
            <div style="font-size: 11px; font-weight: 800; color: #075545; text-transform: uppercase; margin-bottom: 6px;">Private Archived Documents (Signed 1-Hour Access Links)</div>
            <div id="cloudDocsListBox" style="max-height: 150px; overflow-y: auto; border: 1px solid var(--civ-border-subtle); border-radius: 8px; padding: 8px 10px; font-size: 11.5px; color: var(--civ-ink-muted); background: var(--civ-surface-subtle);">
              Loading private archived receipts &amp; invoices...
            </div>
          </div>

          <div style="display: flex; justify-content: flex-end;">
            <button type="button" id="btnModalCancel" class="btn-brand-outline">Close</button>
          </div>
        </div>
      </div>
    `;

    this.showModal(modalHtml, () => {
      document.getElementById('btnCloudPullSync')?.addEventListener('click', async () => {
        const res = await opsStore.syncNowWithCloud('pull');
        this.closeModal();
        this.showToast(
          res.status === 'synced' ? 'Supabase Synced' : 'Cloud Sync Status',
          res.message || `Status: ${res.status}`,
          res.status === 'synced' ? 'success' : 'error'
        );
      });

      document.getElementById('btnCloudForcePush')?.addEventListener('click', async () => {
        const res = await opsStore.syncNowWithCloud('force_push');
        this.closeModal();
        this.showToast(
          res.status === 'synced' ? 'Cloud Backup Pushed' : 'Cloud Push Status',
          res.message || `Status: ${res.status}`,
          res.status === 'synced' ? 'success' : 'error'
        );
      });

      document.getElementById('btnCopySupabaseSql')?.addEventListener('click', async () => {
        const { SUPABASE_SETUP_SQL } = await import('./supabase-sql.ts');
        try {
          await navigator.clipboard.writeText(SUPABASE_SETUP_SQL);
          this.showToast(
            'Enterprise Lockdown SQL Copied',
            'Paste into Supabase SQL Editor and click Run, then click "Sync Now".',
            'success'
          );
        } catch {
          await this.showPromptDialog({
            title: 'Copy Supabase Lockdown SQL',
            message: 'Clipboard access was blocked by the browser. Copy the SQL below and run it in Supabase SQL Editor:',
            defaultValue: SUPABASE_SETUP_SQL,
            confirmLabel: 'Done',
            multiline: true
          });
        }
      });

      // Load archived documents asynchronously with time-limited private signed URLs
      opsStore.getCloudDocuments(15).then(docs => {
        const box = document.getElementById('cloudDocsListBox');
        if (!box) return;
        if (docs.length === 0) {
          box.innerHTML = 'No files uploaded to private bucket <code>civitas-documents</code> yet. Attach a PDF/JPG/PNG in <strong>Upload Quote / Invoice / Receipt</strong> to archive documents securely.';
          return;
        }
        box.innerHTML = docs.map(d => {
          const linkUrl = d.signed_url || d.public_url;
          return `
            <div style="display: flex; justify-content: space-between; align-items: center; padding: 5px 0; border-bottom: 1px solid #f1f5f9;">
              <div>
                <strong style="color: #0f172a; display: inline-flex; align-items: center; gap: 5px;">${icon('lock', 12)} ${this.escapeHtml(d.file_name)}</strong>
                <span style="margin-left: 6px; font-size: 10px; color: #64748b;">(${this.escapeHtml(d.doc_type)}${d.party_name ? ' · ' + this.escapeHtml(d.party_name) : ''})</span>
              </div>
              ${linkUrl ? `<a href="${this.escapeHtml(linkUrl)}" target="_blank" rel="noopener" style="color: #075545; font-weight: 700; text-decoration: none;">Signed Link &nearr;</a>` : ''}
            </div>
          `;
        }).join('');
      });
    });
  }

  private renderMiniSparkline(values: number[], strokeColor: string): string {
    const pts = values.length >= 2 ? values : [0, 0];
    const minV = Math.min(0, ...pts);
    const maxV = Math.max(1, ...pts);
    const span = Math.max(1, maxV - minV);
    const w = 78;
    const h = 28;
    const step = w / (pts.length - 1);
    const coords = pts.map((v, i) => `${roundMoney(i * step)},${roundMoney(h - 3 - ((v - minV) / span) * (h - 6))}`).join(' ');
    return `
      <svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="display: block; flex-shrink: 0; overflow: visible;" aria-hidden="true">
        <polyline fill="none" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${coords}" opacity="0.85"/>
      </svg>
    `;
  }

  private renderEmptyStateRow(colSpan: number, iconName: Parameters<typeof icon>[0], title: string, subtitle: string): string {
    return `
      <tr>
        <td colspan="${colSpan}" style="padding: 0; border-bottom: none;">
          <div class="civ-empty-state">
            <div class="civ-empty-icon-ring">${icon(iconName, 20)}</div>
            <div style="font-size: 13.5px; font-weight: 700;">${this.escapeHtml(title)}</div>
            <div style="font-size: 12px; color: var(--text-muted); max-width: 400px;">${this.escapeHtml(subtitle)}</div>
          </div>
        </td>
      </tr>
    `;
  }

  private showCustomerDrawer(customerId: string): void {
    document.getElementById('civCustomerDrawer')?.remove();
    const state = opsStore.getState();
    const cust = state.customers.find(c => c.customerId === customerId);
    if (!cust) return;
    const currency = state.settings.currencySymbol;
    const props = state.properties.filter(p => p.customerId === customerId);
    const jobs = state.jobs.filter(j => j.customerId === customerId);
    const invoices = state.invoices.filter(i => i.customerId === customerId && i.cancelled !== 'Yes');
    const initials = cust.customerName.split(' ').filter(Boolean).slice(0, 2).map(n => n[0]).join('').toUpperCase() || 'CL';
    const totalBilled = roundMoney(invoices.reduce((s, i) => s + (i.netRevenue || i.amountBeforeTax || 0), 0));
    const totalPaid = roundMoney(invoices.reduce((s, i) => s + (i.paymentsReceived || 0), 0));
    const totalDue = roundMoney(invoices.reduce((s, i) => s + Math.max(0, i.balance || 0), 0));
    const waLink = formatGhanaWhatsAppLink(cust.phone || '', `Hello ${cust.customerName}, this is Civitas Estate & Maintenance regarding your account.`);

    const wrap = document.createElement('div');
    wrap.id = 'civCustomerDrawer';
    wrap.className = 'civ-drawer-backdrop';
    wrap.innerHTML = `
      <div class="civ-drawer-panel" role="dialog" aria-label="Customer 360 Profile">
        <div class="civ-drawer-header">
          <div style="display: flex; align-items: center; gap: 12px;">
            <span class="avatar-chip" style="width: 44px; height: 44px; font-size: 15px; border-radius: 12px;">${this.escapeHtml(initials)}</span>
            <div>
              <div style="font-size: 11px; font-family: monospace; font-weight: 800; color: #075545;">${cust.customerId} &middot; ${cust.category}</div>
              <h3 style="margin: 2px 0 2px 0; font-family: var(--font-serif); font-size: 24px; font-weight: 700; line-height: 1.1;">${this.escapeHtml(cust.customerName)}</h3>
              <div style="font-size: 12px; color: var(--text-muted);">${cust.area} &middot; Acquired ${cust.dateAcquired || 'N/A'}</div>
            </div>
          </div>
          <button type="button" id="btnCloseCustomerDrawer" class="btn-brand-outline" style="padding: 5px 10px; font-size: 13px;">&times;</button>
        </div>

        <div class="civ-drawer-body">
          <!-- Contact & Quick Actions -->
          <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 18px;">
            <a href="${waLink}" target="_blank" rel="noopener" class="btn-brand-primary" style="text-decoration: none; font-size: 12px; padding: 7px 14px;">${icon('phone', 13)} WhatsApp Client</a>
            ${opsStore.canCurrentUser('MANAGE_CUSTOMERS_QUOTES') ? `<button type="button" id="btnDrawerEditCust" class="btn-brand-outline" style="font-size: 12px; padding: 7px 12px;">${icon('edit', 13)} Edit Profile</button>` : ''}
            ${opsStore.canCurrentUser('MANAGE_CUSTOMERS_QUOTES') ? `<button type="button" id="btnDrawerAddProp" class="btn-brand-outline" style="font-size: 12px; padding: 7px 12px;">${icon('building', 13)} Add Property</button>` : ''}
            ${opsStore.canCurrentUser('MANAGE_INVOICES_PAYMENTS') ? `<button type="button" id="btnDrawerNewInv" class="btn-brand-outline" style="font-size: 12px; padding: 7px 12px;">${icon('invoices', 13)} Issue Invoice</button>` : ''}
          </div>

          <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 20px;">
            <div class="ops-card" style="padding: 12px;">
              <div class="bento-label">Total Billed</div>
              <div style="font-size: 17px; font-weight: 800; color: #075545; font-variant-numeric: tabular-nums;">${currency}${totalBilled.toFixed(2)}</div>
            </div>
            <div class="ops-card" style="padding: 12px;">
              <div class="bento-label">Cash Paid</div>
              <div style="font-size: 17px; font-weight: 800; color: #15803d; font-variant-numeric: tabular-nums;">${currency}${totalPaid.toFixed(2)}</div>
            </div>
            <div class="ops-card" style="padding: 12px;">
              <div class="bento-label">Balance Due</div>
              <div style="font-size: 17px; font-weight: 800; color: ${totalDue > 0 ? '#b91c1c' : '#15803d'}; font-variant-numeric: tabular-nums;">${currency}${totalDue.toFixed(2)}</div>
            </div>
          </div>

          <div style="font-size: 12px; color: var(--text-muted); margin-bottom: 18px; display: flex; flex-direction: column; gap: 4px;">
            <div>${icon('phone', 12)} <strong>Phone:</strong> ${this.escapeHtml(cust.phone)}</div>
            ${cust.email ? `<div>${icon('mail', 12)} <strong>Email:</strong> ${this.escapeHtml(cust.email)}</div>` : ''}
            ${cust.feedbackNotes ? `<div><strong>Notes:</strong> ${this.escapeHtml(cust.feedbackNotes)}</div>` : ''}
          </div>

          <!-- Registered Properties -->
          <div style="margin-bottom: 18px;">
            <div class="bento-label" style="margin-bottom: 8px;">Registered Properties (${props.length})</div>
            ${props.length === 0 ? `<div style="font-size: 12px; color: var(--text-muted);">No properties registered yet.</div>` : props.map(p => `
              <div class="action-queue-item" style="margin-bottom: 6px;">
                <div>
                  <div style="font-size: 12.5px; font-weight: 700;">${p.propertyId} &middot; ${this.escapeHtml(p.addressOrDescription)}</div>
                  <div style="font-size: 11px; color: var(--text-muted);">${p.propertyType} &middot; ${p.area} &middot; ${p.propertyUse}</div>
                </div>
                <span class="ops-badge badge-ok">${p.active === 'Yes' ? 'Active' : 'Inactive'}</span>
              </div>
            `).join('')}
          </div>

          <!-- Service Jobs History -->
          <div style="margin-bottom: 18px;">
            <div class="bento-label" style="margin-bottom: 8px;">Service Jobs (${jobs.length})</div>
            ${jobs.length === 0 ? `<div style="font-size: 12px; color: var(--text-muted);">No jobs booked for this client yet.</div>` : jobs.slice(0, 6).map(j => `
              <div class="action-queue-item" style="margin-bottom: 6px;">
                <div>
                  <div style="font-size: 12.5px; font-weight: 700;">${j.jobId} &middot; ${this.escapeHtml(j.description || 'Service job')}</div>
                  <div style="font-size: 11px; color: var(--text-muted);">${j.scheduledDate || 'TBD'} &middot; ${currency}${roundMoney(j.quotedAmount || 0).toFixed(2)}</div>
                </div>
                <span class="ops-badge ${['Invoiced', 'Paid', 'Closed'].includes(j.status) ? 'badge-ok' : 'badge-pending'}">${j.status}</span>
              </div>
            `).join('')}
          </div>

          <!-- Invoices -->
          <div>
            <div class="bento-label" style="margin-bottom: 8px;">Tax Invoices (${invoices.length})</div>
            ${invoices.length === 0 ? `<div style="font-size: 12px; color: var(--text-muted);">No invoices issued yet.</div>` : invoices.slice(0, 6).map(inv => `
              <div class="action-queue-item" style="margin-bottom: 6px;">
                <div>
                  <div style="font-size: 12.5px; font-weight: 700;">${inv.invoiceNo} &middot; ${currency}${roundMoney(inv.amountBeforeTax).toFixed(2)}</div>
                  <div style="font-size: 11px; color: var(--text-muted);">Issued ${inv.invoiceDate} &middot; Bal: ${currency}${roundMoney(inv.balance || 0).toFixed(2)}</div>
                </div>
                <button type="button" class="queue-pill-btn btn-drawer-print-inv" data-id="${inv.invoiceNo}">Print PDF</button>
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(wrap);
    wrap.addEventListener('click', (ev) => {
      if (ev.target === wrap) wrap.remove();
    });
    document.getElementById('btnCloseCustomerDrawer')?.addEventListener('click', () => wrap.remove());
    document.getElementById('btnDrawerEditCust')?.addEventListener('click', () => {
      wrap.remove();
      this.showEditCustomerModal(customerId);
    });
    document.getElementById('btnDrawerAddProp')?.addEventListener('click', () => {
      wrap.remove();
      this.showNewPropertyModal();
    });
    document.getElementById('btnDrawerNewInv')?.addEventListener('click', () => {
      wrap.remove();
      this.showNewInvoiceModal();
    });
    wrap.querySelectorAll<HTMLButtonElement>('.btn-drawer-print-inv').forEach(btn => {
      btn.addEventListener('click', () => {
        const invNo = btn.getAttribute('data-id');
        if (invNo) this.printInvoice(invNo);
      });
    });
  }

  private openCommandPalette(): void {
    document.getElementById('civCommandPalette')?.remove();
    const currentUser = opsStore.getCurrentUser();
    if (!currentUser) return;
    const state = opsStore.getState();
    const allowedTabs = this.getAllowedTabsForRole(currentUser.role);

    interface CmdItem {
      group: string;
      label: string;
      hint: string;
      iconName: Parameters<typeof icon>[0];
      keywords: string;
      run: () => void;
    }

    const items: CmdItem[] = [];

    // Quick Actions
    if (opsStore.canCurrentUser('MANAGE_INVOICES_PAYMENTS')) {
      items.push({ group: 'Quick Actions', label: 'Create Tax Invoice', hint: 'Finance', iconName: 'invoices', keywords: 'invoice bill charge', run: () => this.showNewInvoiceModal() });
      items.push({ group: 'Quick Actions', label: 'Record Cash Receipt / GRA WHT', hint: 'Payments', iconName: 'capital', keywords: 'payment receipt momo wht', run: () => this.showNewPaymentModal() });
      items.push({ group: 'Quick Actions', label: 'Upload Quote, Invoice or Receipt', hint: 'Smart Upload', iconName: 'upload', keywords: 'upload pdf image receipt', run: () => this.showSmartUploadModal('invoice') });
    }
    if (opsStore.canCurrentUser('MANAGE_CUSTOMERS_QUOTES')) {
      items.push({ group: 'Quick Actions', label: 'Register New Customer', hint: 'CRM', iconName: 'clients', keywords: 'customer client add new', run: () => this.showNewCustomerModal() });
      items.push({ group: 'Quick Actions', label: 'Register Client Property', hint: 'Properties', iconName: 'building', keywords: 'property house apartment', run: () => this.showNewPropertyModal() });
    }
    if (opsStore.canCurrentUser('MANAGE_JOBS_ASSIGNMENTS')) {
      items.push({ group: 'Quick Actions', label: 'Book Service Job', hint: 'Operations', iconName: 'jobs', keywords: 'job service book schedule', run: () => this.showNewJobModal() });
    }
    if (opsStore.canCurrentUser('MANAGE_ASSETS')) {
      items.push({ group: 'Quick Actions', label: 'Register New Equipment / Asset', hint: 'Capex', iconName: 'equipment', keywords: 'equipment asset tool machine', run: () => this.showNewAssetModal() });
    }
    if (opsStore.canCurrentUser('RECORD_EXPENSE')) {
      items.push({ group: 'Quick Actions', label: 'Record Operating / Direct Expense', hint: 'Expenses', iconName: 'expenses', keywords: 'expense spend voucher', run: () => this.showNewExpenseModal() });
    }
    if (opsStore.canCurrentUser('UPDATE_SETTINGS')) {
      items.push({ group: 'Quick Actions', label: 'Open Company & Fiscal Settings', hint: 'Settings', iconName: 'settings', keywords: 'settings tin bank tax reserve', run: () => this.showCompanySettingsModal() });
    }
    items.push({
      group: 'Quick Actions',
      label: this.darkMode ? 'Switch to Warm Ivory Light Mode' : 'Switch to Heritage Forest Dark Mode',
      hint: 'Theme',
      iconName: this.darkMode ? 'sun' : 'moon',
      keywords: 'theme dark light mode appearance',
      run: () => {
        this.darkMode = !this.darkMode;
        document.documentElement.dataset.theme = this.darkMode ? 'dark' : 'light';
        window.localStorage?.setItem('civitas_mos_theme', this.darkMode ? 'dark' : 'light');
        this.render();
      }
    });

    // Navigation Tabs
    const tabMap: Array<{ tab: ActiveTab; label: string; iconName: Parameters<typeof icon>[0] }> = [
      { tab: 'dashboard', label: 'Executive Overview', iconName: 'overview' },
      { tab: 'sales', label: 'Clients & Quotes', iconName: 'clients' },
      { tab: 'operations', label: 'Jobs & Property Watch', iconName: 'jobs' },
      { tab: 'contractors', label: 'Field Workforce', iconName: 'workforce' },
      { tab: 'financial', label: '12-Month Financial Reports', iconName: 'finance' },
      { tab: 'receivables', label: 'Invoices & Receipts', iconName: 'invoices' },
      { tab: 'expenses', label: 'Expenses Register', iconName: 'expenses' },
      { tab: 'assets', label: 'Equipment & Assets', iconName: 'equipment' },
      { tab: 'grant', label: 'Capital, Grants & Loans', iconName: 'capital' },
      { tab: 'print', label: 'Print & PDF Suite', iconName: 'documents' },
      { tab: 'governance', label: 'Risk & Compliance', iconName: 'shield' },
      { tab: 'users', label: 'Team & Approvals', iconName: 'team' }
    ];
    tabMap.filter(t => allowedTabs.includes(t.tab)).forEach(t => {
      items.push({
        group: 'Go To Workspace',
        label: t.label,
        hint: 'Tab',
        iconName: t.iconName,
        keywords: t.label.toLowerCase(),
        run: () => this.setTab(t.tab)
      });
    });

    // Live Clients & Invoices
    state.customers.slice(0, 12).forEach(c => {
      items.push({
        group: 'Clients (360° Profile)',
        label: `${c.customerName} (${c.customerId})`,
        hint: c.area,
        iconName: 'clients',
        keywords: `${c.customerName} ${c.customerId} ${c.phone} ${c.area}`.toLowerCase(),
        run: () => this.showCustomerDrawer(c.customerId)
      });
    });
    state.invoices.slice(0, 10).forEach(i => {
      items.push({
        group: 'Invoices (Print PDF)',
        label: `${i.invoiceNo} · ${i.customerName || i.customerId}`,
        hint: `${state.settings.currencySymbol}${roundMoney(i.amountBeforeTax).toFixed(2)}`,
        iconName: 'invoices',
        keywords: `${i.invoiceNo} ${i.customerName || ''} invoice`.toLowerCase(),
        run: () => this.printInvoice(i.invoiceNo)
      });
    });

    const wrap = document.createElement('div');
    wrap.id = 'civCommandPalette';
    wrap.className = 'cmdk-backdrop';
    wrap.innerHTML = `
      <div class="cmdk-modal" role="dialog" aria-label="Civitas Command Palette">
        <div class="cmdk-input-bar">
          <span style="color: #075545; display: inline-flex;">${icon('command', 16)}</span>
          <input type="text" id="cmdkSearchInput" class="cmdk-input" placeholder="Type a command, tab, client name, or invoice number..." autocomplete="off" />
          <span class="ops-search-kbd">ESC</span>
        </div>
        <div id="cmdkResultsBox" class="cmdk-results"></div>
        <div class="cmdk-footer">
          <span>Use <strong>&uarr; &darr;</strong> to navigate &middot; <strong>Enter</strong> to open</span>
          <span>Civitas MOS Command</span>
        </div>
      </div>
    `;
    document.body.appendChild(wrap);

    const inputEl = document.getElementById('cmdkSearchInput') as HTMLInputElement;
    const resultsBox = document.getElementById('cmdkResultsBox') as HTMLElement;
    let activeIdx = 0;
    let filtered: CmdItem[] = items.slice(0, 14);

    const renderList = () => {
      const q = inputEl.value.trim().toLowerCase();
      filtered = q
        ? items.filter(it => it.label.toLowerCase().includes(q) || it.keywords.includes(q) || it.group.toLowerCase().includes(q)).slice(0, 14)
        : items.slice(0, 14);
      if (activeIdx >= filtered.length) activeIdx = 0;

      if (filtered.length === 0) {
        resultsBox.innerHTML = `<div style="padding: 28px 16px; text-align: center; font-size: 12.5px; color: var(--text-muted);">No matching commands, clients, or invoices for "${this.escapeHtml(inputEl.value)}".</div>`;
        return;
      }

      let lastGroup = '';
      resultsBox.innerHTML = filtered.map((it, idx) => {
        const groupHeader = it.group !== lastGroup ? `<div class="cmdk-group-title">${it.group}</div>` : '';
        lastGroup = it.group;
        return `
          ${groupHeader}
          <button type="button" class="cmdk-item ${idx === activeIdx ? 'active' : ''}" data-cmd-idx="${idx}">
            <span style="display: inline-flex; align-items: center; gap: 10px; font-size: 13px; font-weight: 600;">
              ${icon(it.iconName, 14)}
              <span>${this.escapeHtml(it.label)}</span>
            </span>
            <span style="font-size: 11px; color: var(--text-muted); font-weight: 600;">${this.escapeHtml(it.hint)}</span>
          </button>
        `;
      }).join('');

      resultsBox.querySelectorAll<HTMLButtonElement>('.cmdk-item').forEach(btn => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-cmd-idx'));
          const chosen = filtered[idx];
          wrap.remove();
          if (chosen) chosen.run();
        });
      });
    };

    wrap.addEventListener('click', (ev) => {
      if (ev.target === wrap) wrap.remove();
    });
    inputEl.addEventListener('input', () => {
      activeIdx = 0;
      renderList();
    });
    inputEl.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        activeIdx = filtered.length > 0 ? (activeIdx + 1) % filtered.length : 0;
        renderList();
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        activeIdx = filtered.length > 0 ? (activeIdx - 1 + filtered.length) % filtered.length : 0;
        renderList();
      } else if (ev.key === 'Enter' && filtered[activeIdx]) {
        ev.preventDefault();
        const chosen = filtered[activeIdx];
        wrap.remove();
        chosen.run();
      }
    });

    renderList();
    inputEl.focus();
  }

  private showToast(
    title: string,
    message: string,
    type: 'success' | 'error' | 'info' | 'warning' = 'success'
  ): void {
    if (typeof document === 'undefined') return;
    let container = document.getElementById('civToastStack');
    if (!container) {
      container = document.createElement('div');
      container.id = 'civToastStack';
      container.className = 'civ-toast-stack';
      container.setAttribute('aria-live', 'polite');
      document.body.appendChild(container);
    }

    const iconName = type === 'error' ? 'alert' : type === 'warning' ? 'alert' : type === 'info' ? 'shield' : 'check';
    const toast = document.createElement('div');
    toast.className = `civ-toast civ-toast-${type}`;
    toast.innerHTML = `
      <span class="civ-toast-icon">${icon(iconName, 14)}</span>
      <div class="civ-toast-body">
        <div style="font-size: 12.5px; font-weight: 800; letter-spacing: 0.15px; margin-bottom: 2px;">${this.escapeHtml(title)}</div>
        <div style="font-size: 12px; opacity: 0.92; font-weight: 500;">${this.escapeHtml(message)}</div>
      </div>
      <button type="button" class="civ-toast-close" aria-label="Dismiss notification">${icon('x', 14)}</button>
    `;

    const dismiss = () => {
      toast.classList.add('leaving');
      setTimeout(() => toast.remove(), 220);
    };

    toast.querySelector('.civ-toast-close')?.addEventListener('click', dismiss);
    container.appendChild(toast);
    setTimeout(dismiss, type === 'error' ? 6000 : 4600);
  }

  private showConfirmDialog(opts: {
    title: string;
    message: string;
    confirmLabel?: string;
    cancelLabel?: string;
    danger?: boolean;
  }): Promise<boolean> {
    return new Promise((resolve) => {
      document.getElementById('civDialogBackdrop')?.remove();
      const backdrop = document.createElement('div');
      backdrop.id = 'civDialogBackdrop';
      backdrop.className = 'civ-dialog-backdrop';
      backdrop.innerHTML = `
        <div class="civ-dialog-card" role="dialog" aria-modal="true" aria-labelledby="civDialogTitle">
          <div class="civ-dialog-header">
            <span class="civ-dialog-badge ${opts.danger ? 'danger' : ''}">${icon(opts.danger ? 'alert' : 'shield', 18)}</span>
            <h3 id="civDialogTitle" class="civ-dialog-title">${this.escapeHtml(opts.title)}</h3>
          </div>
          <div class="civ-dialog-body">${this.escapeHtml(opts.message)}</div>
          <div class="civ-dialog-actions">
            <button type="button" id="btnCivDialogCancel" class="btn-brand-outline">${this.escapeHtml(opts.cancelLabel || 'Cancel')}</button>
            <button type="button" id="btnCivDialogConfirm" class="${opts.danger ? 'btn-dialog-danger' : 'btn-brand-primary'}">${this.escapeHtml(opts.confirmLabel || 'Confirm')}</button>
          </div>
        </div>
      `;

      const close = (result: boolean) => {
        backdrop.remove();
        resolve(result);
      };

      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) close(false);
      });
      backdrop.querySelector('#btnCivDialogCancel')?.addEventListener('click', () => close(false));
      backdrop.querySelector('#btnCivDialogConfirm')?.addEventListener('click', () => close(true));
      document.body.appendChild(backdrop);
      (backdrop.querySelector('#btnCivDialogConfirm') as HTMLButtonElement | null)?.focus();
    });
  }

  private showPromptDialog(opts: {
    title: string;
    message: string;
    defaultValue?: string;
    placeholder?: string;
    confirmLabel?: string;
    cancelLabel?: string;
    danger?: boolean;
    multiline?: boolean;
    required?: boolean;
    minLength?: number;
    inputType?: 'text' | 'password';
  }): Promise<string | null> {
    return new Promise((resolve) => {
      document.getElementById('civDialogBackdrop')?.remove();
      const backdrop = document.createElement('div');
      backdrop.id = 'civDialogBackdrop';
      backdrop.className = 'civ-dialog-backdrop';
      const fieldHtml = opts.multiline
        ? `<textarea id="civDialogInput" class="civ-dialog-input" rows="5" placeholder="${this.escapeHtml(opts.placeholder || '')}">${this.escapeHtml(opts.defaultValue || '')}</textarea>`
        : `<input id="civDialogInput" type="${opts.inputType || 'text'}" class="civ-dialog-input" value="${this.escapeHtml(opts.defaultValue || '')}" placeholder="${this.escapeHtml(opts.placeholder || '')}" autocomplete="off">`;

      backdrop.innerHTML = `
        <div class="civ-dialog-card" role="dialog" aria-modal="true" aria-labelledby="civDialogTitle">
          <div class="civ-dialog-header">
            <span class="civ-dialog-badge ${opts.danger ? 'danger' : ''}">${icon(opts.danger ? 'alert' : 'edit', 18)}</span>
            <h3 id="civDialogTitle" class="civ-dialog-title">${this.escapeHtml(opts.title)}</h3>
          </div>
          <form id="civDialogForm">
            <div class="civ-dialog-body">
              <div>${this.escapeHtml(opts.message)}</div>
              ${fieldHtml}
              <div id="civDialogErr" class="civ-dialog-error" style="display: none;"></div>
            </div>
            <div class="civ-dialog-actions">
              <button type="button" id="btnCivDialogCancel" class="btn-brand-outline">${this.escapeHtml(opts.cancelLabel || 'Cancel')}</button>
              <button type="submit" id="btnCivDialogConfirm" class="${opts.danger ? 'btn-dialog-danger' : 'btn-brand-primary'}">${this.escapeHtml(opts.confirmLabel || 'Submit')}</button>
            </div>
          </form>
        </div>
      `;

      const close = (val: string | null) => {
        backdrop.remove();
        resolve(val);
      };

      const inputEl = backdrop.querySelector('#civDialogInput') as HTMLInputElement | HTMLTextAreaElement;
      const errEl = backdrop.querySelector('#civDialogErr') as HTMLElement;

      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) close(null);
      });
      backdrop.querySelector('#btnCivDialogCancel')?.addEventListener('click', () => close(null));
      backdrop.querySelector('#civDialogForm')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const val = inputEl.value.trim();
        if (opts.required && !val) {
          errEl.textContent = 'This field is required.';
          errEl.style.display = 'block';
          inputEl.focus();
          return;
        }
        if (opts.minLength && val.length < opts.minLength) {
          errEl.textContent = `Please enter at least ${opts.minLength} characters.`;
          errEl.style.display = 'block';
          inputEl.focus();
          return;
        }
        close(val);
      });

      document.body.appendChild(backdrop);
      inputEl.focus();
      if (!opts.multiline && opts.defaultValue) {
        inputEl.select();
      }
    });
  }

  private escapeHtml(str?: string): string {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  private showModal(html: string, onMounted: () => void): void {
    const existing = document.getElementById('opsModal');
    if (existing) existing.remove();

    const div = document.createElement('div');
    div.innerHTML = html;
    document.body.appendChild(div.firstElementChild as HTMLElement);

    document.getElementById('btnModalCancel')?.addEventListener('click', () => this.closeModal());
    onMounted();
  }

  private closeModal(): void {
    document.getElementById('opsModal')?.remove();
  }
}

// Instantiate on DOM ready
if (typeof window !== 'undefined') {
  window.addEventListener('DOMContentLoaded', () => {
    new OpsApp('opsMount');
  });
}
