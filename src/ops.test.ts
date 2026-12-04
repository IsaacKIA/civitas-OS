/**
 * CIVITAS ESTATE & MAINTENANCE
 * Operations & Financial Control System — Version 2.1 Comprehensive QA Test Suite
 * Verifying Core Accounting Rules, Security & RBAC, Financial Controls, Data Integrity, and End-to-End Operations.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { OpsStore } from './store.ts';
import { createDemoState } from './demo-data.ts';
import { roundMoney } from './calculations.ts';
import { getSupabaseConfigInfo, isMissingTableError, isPermissionDeniedError } from './supabase.ts';
import {
  exportManagementAccountsCsv,
  exportInvoicesCsv,
  exportPaymentsAndWhtCsv,
  exportExpensesCsv,
  exportFundingAndCapitalCsv,
  exportAuditLogCsv
} from './exports.ts';
import { renderPrintInspectionHtml } from './reports.ts';
import { SUPABASE_SETUP_SQL } from './supabase-sql.ts';
import { sanitizeInputText } from './security.ts';

describe('Civitas Operations & Financial Control System — Version 2.1 Suite', () => {

  // ==========================================
  // 1. CORE ACCOUNTING INVARIANTS (REGRESSION)
  // ==========================================
  it('Rule 1: Revenue is not cash; funding is not revenue', () => {
    const store = new OpsStore();
    store.loadState(createDemoState());
    const mgmt = store.getManagementAccounts();

    assert.strictEqual(mgmt.yearTotal.totalRevenue, 1380.00); // 650 + 450 + 280
    assert.strictEqual(mgmt.yearTotal.cashReceivedCustomers, 1380.00);
    assert.strictEqual(mgmt.yearTotal.fundingReceived, 0.00); // Funding planning scenarios (GH₵80k / GH₵18k) are never revenue or cash until received
  });

  it('Rule 2: Field labour is counted once; person-days tracked separately from salaried staff', () => {
    const store = new OpsStore();
    store.loadState(createDemoState());
    const state = store.getState();

    const indOrTempAssignments = state.assignments.filter(
      a => a.workerType === 'Independent contractor' || a.workerType === 'Temporary worker'
    );
    const totalPersonDays = indOrTempAssignments.reduce((s, a) => s + (a.personDays || 0), 0);
    assert.ok(totalPersonDays > 0, 'Person-days must be tracked');

    const mgmt = store.getManagementAccounts();
    const sumAssignments = state.assignments.reduce((s, a) => s + (a.amount || 0), 0);
    assert.strictEqual(mgmt.yearTotal.directLabour, roundMoney(sumAssignments));
  });

  it('Rule 3: Straight-line depreciation calculates accurately', () => {
    const store = new OpsStore();
    store.loadState(createDemoState());
    const state = store.getState();

    const asset = state.assets.find(a => a.assetId === 'AS0001');
    assert.ok(asset, 'Asset AS0001 must exist');
    assert.strictEqual(asset!.depreciable, 'Yes');
    assert.strictEqual(asset!.purchaseCost, 2200);
    assert.strictEqual(asset!.residualValue, 200);
    assert.strictEqual(asset!.usefulLifeYears, 4);
    assert.strictEqual(asset!.monthlyDepreciation, 41.67);
  });

  it('Rule 4: Working capital reserve is held as cash and not an operating expense', () => {
    const store = new OpsStore();
    store.loadState(createDemoState());
    const state = store.getState();

    const reserveCat = state.grantBudget.find(c => c.grantCategory === 'Working capital reserve');
    assert.ok(reserveCat, 'Reserve category must exist');
    assert.strictEqual(reserveCat!.budget, 22000);
    assert.strictEqual(reserveCat!.spentFromNEIP, 0);
  });

  it('Rule 5: 52 Control Checks and 6 Reconciliation Totals evaluate cleanly', () => {
    const store = new OpsStore();
    store.loadState(createDemoState());
    const evaluation = store.getChecksEvaluation();

    assert.strictEqual(evaluation.checks.length, 52, 'Must evaluate exactly 52 control checks');
    assert.strictEqual(evaluation.controlTotals.length, 6, 'Must evaluate 6 reconciliation control totals');

    evaluation.controlTotals.forEach(t => {
      assert.strictEqual(t.status, 'RECONCILED', `Control total ${t.name} must be RECONCILED`);
      assert.strictEqual(t.countOrValue, 0.00, `Difference for ${t.name} must be 0.00`);
    });
  });

  it('Rule 6: Closed months flag subsequent modifications (tamper-evident control)', () => {
    const store = new OpsStore();
    store.loadState(createDemoState());

    let period = store.getState().periodClose.find(p => p.month === '2026-03-01');
    assert.ok(period, 'March 2026 must be in close register');
    assert.strictEqual(period!.status, 'Closed');
    assert.strictEqual(period!.changedFlag, '');

    store.addInvoice({
      invoiceNo: 'INV9999',
      customerId: 'C0001',
      invoiceDate: '2026-03-25',
      amountBeforeTax: 500,
      cancelled: 'No'
    });

    period = store.getState().periodClose.find(p => p.month === '2026-03-01');
    assert.strictEqual(period?.changedFlag, 'Records changed after close', 'System must flag late modifications to closed months');
  });

  // ==========================================
  // 2. SECURITY & AUTHENTICATION TESTS (PHASE 2)
  // ==========================================
  it('Security 1: Only Founder exists initially; Founder can add & delete users; credentials are salted and hashed', () => {
    const store = new OpsStore();
    store.loadState(createDemoState());

    const users = store.getUsers();
    assert.strictEqual(users.length, 1, 'Only the Founder / CEO (U0001) should exist initially');
    assert.strictEqual(users[0].userId, 'U0001');
    assert.strictEqual(users[0].role, 'Founder / CEO');
    users.forEach(u => {
      assert.strictEqual(u.pinCode, undefined, `User ${u.userId} must not retain plaintext pinCode`);
      assert.ok(u.passwordHash?.startsWith('cv21$'), `User ${u.userId} must store salted passwordHash`);
    });

    // Attempting passwordless account switching in production mode must throw
    assert.throws(
      () => store.loginAsUser('U0001'),
      /Security Policy Violation: Unrestricted account switching is disabled in production/,
      'Passwordless loginAsUser must be blocked in production'
    );

    // Sign in as Founder and add a staff user from the dashboard store
    store.authenticateUser('admin@civitasestate.com', '2026');
    store.addUser({
      userId: 'U0002',
      fullName: 'Ama Osei',
      email: 'operations@civitasestate.com',
      phone: '+233 55 506 2589',
      role: 'Operations Coordinator',
      department: 'Service Operations',
      pinCode: '1111',
      status: 'Active',
      createdDate: '2026-01-15'
    });
    assert.strictEqual(store.getUsers().length, 2);

    // Primary Founder (U0001) cannot be deleted, but U0002 can be deleted by Founder
    assert.throws(() => store.deleteUser('U0001'), /Primary Founder \/ CEO account \(U0001\) cannot be deleted/);
    store.deleteUser('U0002');
    assert.strictEqual(store.getUsers().length, 1);
  });

  it('Security 2: Brute-force protection locks account after 5 failed login attempts and blocks suspended users', () => {
    const store = new OpsStore();
    store.loadState(createDemoState());

    // Founder logs in and provisions U0002 (Operations) and U0004 (Field Supervisor)
    store.authenticateUser('admin@civitasestate.com', '2026');
    store.addUser({
      userId: 'U0002',
      fullName: 'Ama Osei',
      email: 'operations@civitasestate.com',
      phone: '+233 55 506 2589',
      role: 'Operations Coordinator',
      department: 'Service Operations',
      pinCode: '1111',
      status: 'Active',
      createdDate: '2026-01-15'
    });
    store.addUser({
      userId: 'U0004',
      fullName: 'Yaw Asante',
      email: 'field@civitasestate.com',
      phone: '+233 27 409 8812',
      role: 'Field Supervisor',
      department: 'Field Operations',
      pinCode: '3333',
      status: 'Active',
      createdDate: '2026-02-10'
    });

    // 5 failed attempts on U0002 (Ama Osei)
    for (let i = 1; i <= 4; i++) {
      const res = store.authenticateUser('operations@civitasestate.com', '9999');
      assert.strictEqual(res.success, false);
    }
    const fifth = store.authenticateUser('operations@civitasestate.com', '9999');
    assert.strictEqual(fifth.success, false);
    assert.ok(fifth.error?.includes('Account locked for 15 minutes'), 'Must lock account on 5th failed attempt');

    // Even with the correct PIN ('1111'), login must be rejected while locked
    const whileLocked = store.authenticateUser('operations@civitasestate.com', '1111');
    assert.strictEqual(whileLocked.success, false);
    assert.ok(whileLocked.error?.includes('Account temporarily locked'));

    // Authenticate as CEO and suspend U0004
    const ceoAuth = store.authenticateUser('admin@civitasestate.com', '2026');
    assert.strictEqual(ceoAuth.success, true);
    store.updateUser('U0004', { status: 'Suspended' });

    const suspendedAuth = store.authenticateUser('field@civitasestate.com', '3333');
    assert.strictEqual(suspendedAuth.success, false);
    assert.ok(suspendedAuth.error?.includes('suspended'));
  });

  it('Security 3: Role-Based Access Control (RBAC) and session expiration are strictly enforced at the store layer', () => {
    const store = new OpsStore();
    store.loadState(createDemoState());

    // Founder provisions Internal Auditor (U0005) and Finance Officer (U0003)
    store.authenticateUser('admin@civitasestate.com', '2026');
    store.addUser({
      userId: 'U0005',
      fullName: 'Abena Danquah',
      email: 'audit@civitasestate.com',
      phone: '+233 50 611 4400',
      role: 'Board / Internal Auditor',
      department: 'Board & Audit',
      pinCode: '4444',
      status: 'Active',
      createdDate: '2026-03-01'
    });
    store.addUser({
      userId: 'U0003',
      fullName: 'Kofi Boateng',
      email: 'finance@civitasestate.com',
      phone: '+233 24 812 3901',
      role: 'Finance & Accounts Officer',
      department: 'Finance & Control',
      pinCode: '2222',
      status: 'Active',
      createdDate: '2026-02-01'
    });

    // Sign in as Read-Only Internal Auditor (U0005, PIN 4444)
    const auditorAuth = store.authenticateUser('audit@civitasestate.com', '4444');
    assert.strictEqual(auditorAuth.success, true);

    assert.throws(
      () => store.addCustomer({
        customerId: 'C0999',
        customerName: 'Unauthorized Client',
        category: 'Homeowner',
        phone: '0240000000',
        email: '',
        preferredChannel: 'WhatsApp',
        area: 'East Legon',
        leadSource: 'WhatsApp',
        dateAcquired: '2026-06-01',
        relationshipOwner: 'Audit',
        consentRecorded: 'Yes',
        closed: 'No'
      }),
      /Access Denied: Role 'Board \/ Internal Auditor' is not authorized/,
      'Internal Auditor must be blocked from creating records'
    );

    // Sign in as Finance Officer (U0003, PIN 2222)
    store.authenticateUser('finance@civitasestate.com', '2222');
    assert.throws(
      () => store.closePeriod('2026-05-01'),
      /Access Denied: Role 'Finance & Accounts Officer' is not authorized for 'CLOSE_PERIOD'/,
      'Finance Officer must be blocked from closing accounting periods'
    );

    // Expire session and verify subsequent action is blocked
    store.setSessionExpiresAtForTest(Date.now() - 1000);
    assert.throws(
      () => store.addInvoice({
        invoiceNo: 'INV0888',
        customerId: 'C0001',
        invoiceDate: '2026-06-01',
        amountBeforeTax: 300
      }),
      /Authentication Required/,
      'Expired session must block mutations'
    );
  });

  // ==========================================
  // 3. FINANCIAL CONTROLS & ACCOUNTING TESTS (PHASE 4)
  // ==========================================
  it('Financial 1: Expense approval workflow, non-CEO self-approval prevention, and CEO sign-off', () => {
    const store = new OpsStore();
    store.loadState(createDemoState());

    // Founder provisions Finance Officer (U0003, PIN 2222)
    store.authenticateUser('admin@civitasestate.com', '2026');
    store.addUser({
      userId: 'U0003',
      fullName: 'Kofi Boateng',
      email: 'finance@civitasestate.com',
      phone: '+233 24 812 3901',
      role: 'Finance & Accounts Officer',
      department: 'Finance & Control',
      pinCode: '2222',
      status: 'Active',
      createdDate: '2026-02-01'
    });

    // Authenticate as Finance Officer (Kofi Boateng, U0003, PIN 2222)
    const finAuth = store.authenticateUser('finance@civitasestate.com', '2222');
    assert.strictEqual(finAuth.success, true);

    // Even if Finance Officer tries to pass approvalStatus: 'Approved' on a GH₵850 expense, store forces 'Pending' & 'Unpaid'
    store.addExpense({
      expenseId: 'EX0999',
      expenseDate: '2026-05-12',
      supplier: 'Accra Plumbing Depot',
      category: 'Direct materials',
      jobId: 'J0001',
      amount: 850,
      paymentMethod: 'Mobile money',
      paymentStatus: 'Paid',
      approvalStatus: 'Approved',
      evidenceReference: 'INV-APD-999',
      fundingSource: 'Operations (customer receipts)'
    });

    const recordedExp = store.getState().expenses.find(e => e.expenseId === 'EX0999');
    assert.strictEqual(recordedExp?.approvalStatus, 'Pending', 'Non-CEO expense > GH₵500 must be forced to Pending');
    assert.strictEqual(recordedExp?.paymentStatus, 'Unpaid', 'Pending expense cannot be marked Paid prior to approval');

    // Finance officer cannot approve the expense or pay it before approval
    assert.throws(() => store.approveExpense('EX0999'), /Access Denied/);
    assert.throws(() => store.markExpensePaid('EX0999', 'Mobile money', 'MOMO-999'), /must be Approved before payment/);

    // Check #8 must flag 1 unapproved expense
    let check8 = store.getChecksEvaluation().checks.find(c => c.checkNumber === 8);
    assert.strictEqual(check8?.status, 'ATTENTION');

    // Authenticate as Founder / CEO (U0001, PIN 2026) and approve
    store.authenticateUser('admin@civitasestate.com', '2026');
    store.approveExpense('EX0999');

    const approvedExp = store.getState().expenses.find(e => e.expenseId === 'EX0999');
    assert.strictEqual(approvedExp?.approvalStatus, 'Approved');
    assert.ok(approvedExp?.approvedBy?.includes('Isaac Agya Koomson'));

    // Now Finance Officer or CEO can mark it Paid
    store.markExpensePaid('EX0999', 'Mobile money', 'MOMO-999');
    assert.strictEqual(store.getState().expenses.find(e => e.expenseId === 'EX0999')?.paymentStatus, 'Paid');

    check8 = store.getChecksEvaluation().checks.find(c => c.checkNumber === 8);
    assert.strictEqual(check8?.status, 'OK');
  });

  it('Financial 2: Closed accounting period actively blocks modifications until reopened with a documented reason', () => {
    const store = new OpsStore();
    store.loadState(createDemoState());
    store.authenticateUser('admin@civitasestate.com', '2026');

    // March 2026 (2026-03-01) is Closed in demo state
    assert.throws(
      () => store.addInvoice({
        invoiceNo: 'INV0777',
        customerId: 'C0001',
        invoiceDate: '2026-03-15',
        amountBeforeTax: 400
      }),
      /Accounting period 2026-03-01 is CLOSED/,
      'Must block adding an invoice into a closed accounting period'
    );

    // Reopening without a valid reason must fail
    assert.throws(
      () => store.reopenPeriod('2026-03-01', 'abc'),
      /documented business reason/,
      'Reopening period requires at least 5 characters reason'
    );

    // Authorized reopen with documented reason succeeds
    store.reopenPeriod('2026-03-01', 'Late vendor adjustment authorized by executive review');
    store.addInvoice({
      invoiceNo: 'INV0777',
      customerId: 'C0001',
      invoiceDate: '2026-03-15',
      amountBeforeTax: 400
    });
    assert.ok(store.getState().invoices.some(i => i.invoiceNo === 'INV0777'));
  });

  it('Financial 3: Partial invoice payments, outstanding balance accuracy, and duplicate payment prevention', () => {
    const store = new OpsStore();
    store.loadState(createDemoState());
    store.authenticateUser('admin@civitasestate.com', '2026');

    store.addInvoice({
      invoiceNo: 'INV0500',
      customerId: 'C0001',
      invoiceDate: '2026-06-10',
      amountBeforeTax: 1000,
      cancelled: 'No'
    });

    // Record partial payment of GH₵400
    store.addPayment({
      paymentId: 'PAY0501',
      paymentDate: '2026-06-11',
      invoiceNo: 'INV0500',
      amount: 400,
      method: 'Mobile money',
      reference: 'MOMO-TX-5001',
      reconciliationStatus: 'Reconciled'
    });

    let inv = store.getState().invoices.find(i => i.invoiceNo === 'INV0500')!;
    assert.strictEqual(inv.paymentsReceived, 400);
    assert.strictEqual(inv.balance, 600);
    assert.strictEqual(inv.status, 'Part paid');

    // Attempting to record the exact same payment reference and amount again must be blocked
    assert.throws(
      () => store.addPayment({
        paymentId: 'PAY0502',
        paymentDate: '2026-06-11',
        invoiceNo: 'INV0500',
        amount: 400,
        method: 'Mobile money',
        reference: 'MOMO-TX-5001',
        reconciliationStatus: 'Unreconciled'
      }),
      /Duplicate payment blocked/,
      'Duplicate payment reference must be blocked'
    );

    // Record remaining balance of GH₵600
    store.addPayment({
      paymentId: 'PAY0503',
      paymentDate: '2026-06-12',
      invoiceNo: 'INV0500',
      amount: 600,
      method: 'Bank transfer',
      reference: 'BNK-TX-5002',
      reconciliationStatus: 'Reconciled'
    });

    inv = store.getState().invoices.find(i => i.invoiceNo === 'INV0500')!;
    assert.strictEqual(inv.balance, 0);
    assert.strictEqual(inv.status, 'Paid');
  });

  // ==========================================
  // 4. DATA INTEGRITY & AUDIT TRAIL TESTS (PHASES 3 & 8)
  // ==========================================
  it('Data Integrity 1: Unlimited audit log retention (>500 entries) and hash-chain verification', () => {
    const store = new OpsStore();
    store.loadState(createDemoState());
    store.authenticateUser('admin@civitasestate.com', '2026');

    for (let i = 1; i <= 520; i++) {
      store.updateCustomer('C0001', { feedbackNotes: `Audit stress test iteration ${i}` });
    }

    assert.ok(store.getState().auditLogs.length > 520, 'Audit log must not truncate at 500 entries');
    const chainStatus = store.verifyAuditTrailIntegrity();
    assert.strictEqual(chainStatus.valid, true, 'Cryptographic audit hash chain must verify cleanly');
  });

  it('Data Integrity 2: Dataset validator rejects corrupted imports and duplicate IDs', () => {
    const store = new OpsStore();
    store.loadState(createDemoState());
    store.authenticateUser('admin@civitasestate.com', '2026');

    assert.throws(
      () => store.addCustomer({
        customerId: 'C0001',
        customerName: 'Duplicate ID Client',
        category: 'Homeowner',
        phone: '0241112222',
        email: '',
        preferredChannel: 'WhatsApp',
        area: 'East Legon',
        leadSource: 'WhatsApp',
        dateAcquired: '2026-06-01',
        relationshipOwner: 'Admin',
        consentRecorded: 'Yes',
        closed: 'No'
      }),
      /Duplicate Customer ID: C0001/,
      'Duplicate Customer ID must be rejected'
    );

    const badDataset: any = { settings: {}, customers: [{ customerId: 'C1' }, { customerId: 'C1' }] };
    const report = store.validateDataset(badDataset);
    assert.strictEqual(report.valid, false);
    assert.ok(report.errors.length > 0);
  });

  // ==========================================
  // 5. END-TO-END OPERATIONAL WORKFLOW TEST (PHASE 6)
  // ==========================================
  it('Operations Workflow: Enquiry -> Quote -> Job -> Contractor Assignment -> Completion & Invoice -> Payment', () => {
    const store = new OpsStore();
    store.loadState(createDemoState());
    store.authenticateUser('admin@civitasestate.com', '2026');

    // 1. Log new customer enquiry
    store.addEnquiry({
      enquiryId: 'E0900',
      enquiryDate: '2026-07-01',
      contactName: 'Dr. Kwesi Mensah',
      phone: '0249998888',
      area: 'Cantonments & Labone',
      leadSource: 'Referral',
      serviceInterest: 'AC servicing',
      notes: 'Full servicing of 3 split AC units',
      qualified: 'Yes',
      stage: 'New Enquiry'
    });

    // 2. Convert Enquiry -> Quote (S14 AC servicing @ GH₵450)
    const quote = store.convertEnquiryToQuote('E0900', 'S14', 1);
    assert.strictEqual(quote.status, 'Sent');
    assert.strictEqual(quote.netOfDiscount, 450);

    // 3. Approve Quote -> Schedule Job
    const job = store.approveQuoteAndCreateJob(quote.quoteId, '2026-07-03');
    assert.strictEqual(job.status, 'Scheduled');
    assert.strictEqual(job.quotedAmount, 450);

    // 4. Assign Field Technician (W0001, GH₵150) & settle contractor payment
    store.addAssignment({
      assignmentId: 'A0900',
      jobId: job.jobId,
      contractorId: 'W0001',
      assignmentDate: '2026-07-03',
      payBasis: 'Per day',
      quantity: 1,
      rate: 150,
      paymentStatus: 'Unpaid'
    });
    store.payContractorAssignment('A0900', 'Mobile money', 'MOMO-ARTISAN-900', '2026-07-03');

    // 5. Complete Job -> Generate Tax Invoice
    const inv = store.completeJobAndGenerateInvoice(job.jobId, '2026-07-04');
    assert.strictEqual(inv.amountBeforeTax, 450);

    // 6. Record Customer Payment
    store.addPayment({
      paymentId: 'PAY0900',
      paymentDate: '2026-07-04',
      invoiceNo: inv.invoiceNo,
      amount: 450,
      method: 'Mobile money',
      reference: 'MOMO-CUST-900',
      reconciliationStatus: 'Reconciled'
    });

    // Verify Job Profitability (Gross Profit = 450 - 150 = 300; Gross Margin = 300 / 450 = 67%)
    const finalJob = store.getState().jobs.find(j => j.jobId === job.jobId)!;
    assert.strictEqual(finalJob.invoicedNet, 450);
    assert.strictEqual(finalJob.actualLabour, 150);
    assert.strictEqual(finalJob.jobContribution, 300);
    assert.strictEqual(finalJob.marginPct, 0.67);
  });

  it('Smart Document Upload: Auto-creates Quotation, Tax Invoice, Payment Receipt, and Expense entries while keeping all 6 Reconciliations at 0.00', () => {
    const store = new OpsStore();
    store.loadState(createDemoState());
    store.authenticateUser('admin@civitasestate.com', '2026');

    // 1. Upload Quotation for a brand new client
    const qRes = store.autoPostUploadedDocument({
      docType: 'quotation',
      partyName: 'Nana Ama Danquah',
      description: 'Full villa electrical surge protection & panel upgrade',
      amount: 2400,
      date: '2026-07-05',
      category: 'Electrical',
      area: 'Airport Residential',
      fileName: 'Quote_NanaAma_2400.pdf'
    });
    assert.strictEqual(qRes.documentType, 'quote');
    assert.ok(store.getState().quotes.some(q => q.quoteId === qRes.primaryId && q.netOfDiscount === 2400));

    // 2. Upload Tax Invoice for the same client
    const invRes = store.autoPostUploadedDocument({
      docType: 'invoice',
      partyName: 'Nana Ama Danquah',
      description: 'Full villa electrical surge protection & panel upgrade',
      amount: 2400,
      date: '2026-07-06',
      category: 'Electrical',
      area: 'Airport Residential',
      fileName: 'Invoice_NanaAma_2400.pdf'
    });
    assert.strictEqual(invRes.documentType, 'invoice');
    assert.ok(store.getState().invoices.some(i => i.invoiceNo === invRes.primaryId && i.amountBeforeTax === 2400));

    // 3. Upload Official Payment Receipt (auto-matches the open invoice or creates backing invoice if needed)
    const recRes = store.autoPostUploadedDocument({
      docType: 'payment_receipt',
      partyName: 'Nana Ama Danquah',
      description: 'Settlement of Electrical Surge Protection Invoice',
      amount: 2400,
      date: '2026-07-06',
      paymentMethod: 'Mobile Money',
      reference: 'MOMO-UPL-9901',
      fileName: 'Receipt_NanaAma_2400.pdf'
    });
    assert.strictEqual(recRes.documentType, 'receipt');
    assert.ok(store.getState().payments.some(p => p.paymentId === recRes.primaryId && p.amount === 2400));

    // 4. Upload Supplier Expense Receipt
    const expRes = store.autoPostUploadedDocument({
      docType: 'expense_receipt',
      partyName: 'Electroland Ghana Ltd',
      description: 'Schneider surge arrestors & breaker switches',
      amount: 850,
      date: '2026-07-06',
      category: 'Materials',
      paymentMethod: 'Mobile Money',
      reference: 'SUP-INV-7712',
      fileName: 'Electroland_Receipt_850.jpg'
    });
    assert.strictEqual(expRes.documentType, 'expense');
    assert.ok(store.getState().expenses.some(e => e.expenseId === expRes.primaryId && e.amount === 850));

    // Verify all 6 Reconciliation Control Totals remain RECONCILED (0.00 diff)
    const evaluation = store.getChecksEvaluation();
    evaluation.controlTotals.forEach(t => {
      assert.strictEqual(t.status, 'RECONCILED', `Control total ${t.name} must remain RECONCILED after smart upload`);
      assert.strictEqual(t.countOrValue, 0.00, `Difference for ${t.name} must remain 0.00`);
    });
  });

  it('Capital, Grants, Loans & Founder Drawings: Proper equity, debt, and contra-equity treatment with grant ring-fencing', () => {
    const store = new OpsStore();
    store.loadState(createDemoState());
    store.authenticateUser('admin@civitasestate.com', '2026');

    const beforeAcct = store.getManagementAccounts();
    const baseRevenue = beforeAcct.yearTotal.totalRevenue;
    const baseOpex = beforeAcct.yearTotal.totalOpex;
    const baseCash = beforeAcct.yearTotal.closingCash;

    // 1. Founder injects additional GH₵15,000 equity capital
    store.addFundingLine({
      fundingId: 'FND0010',
      dateReceived: '2026-07-10',
      source: 'Founder capital',
      status: 'Received',
      amountRequested: 15000,
      amountApproved: 15000,
      amountReceived: 15000,
      lenderOrGrantor: 'Isaac Agya Koomson (Founder)',
      description: 'Additional Q3 working capital injection',
      reportingConditions: 'Working Capital',
      paymentMethod: 'Bank transfer',
      documentReference: 'EQ-INJ-2026-07',
      notes: 'Expansion working capital'
    });

    // 2. Receive Other Grant / Donor fund of GH₵10,000
    store.addFundingLine({
      fundingId: 'FND0011',
      dateReceived: '2026-07-12',
      source: 'Other Grant / Donor',
      status: 'Received',
      amountRequested: 10000,
      amountApproved: 10000,
      amountReceived: 10000,
      lenderOrGrantor: 'Mastercard Foundation SME Fund',
      description: 'Green estate maintenance equipment co-grant',
      reportingConditions: 'Tools & Equipment',
      paymentMethod: 'Bank transfer',
      documentReference: 'MCF-GRT-2026-01',
      notes: 'Restricted equipment grant'
    });

    // 3. Draw down a Bank / Microfinance Loan of GH₵8,000
    store.addFundingLine({
      fundingId: 'FND0012',
      dateReceived: '2026-07-15',
      source: 'Bank / Microfinance Loan',
      status: 'Received',
      amountRequested: 8000,
      amountApproved: 8000,
      amountReceived: 8000,
      lenderOrGrantor: 'Ecobank SME Facility',
      description: 'Short-term working capital facility',
      reportingConditions: 'Working Capital',
      paymentMethod: 'Bank transfer',
      documentReference: 'ECO-LN-2026-01',
      notes: 'Revolving credit drawdown'
    });

    // 4. Repay GH₵3,000 of Loan Principal (reduces Loans Payable to GH₵5,000)
    store.addFundingLine({
      fundingId: 'FND0013',
      dateReceived: '2026-07-20',
      source: 'Loan repayment',
      status: 'Received',
      amountRequested: 3000,
      amountApproved: 3000,
      amountReceived: 3000,
      lenderOrGrantor: 'Ecobank SME Facility',
      description: 'First principal installment repayment',
      reportingConditions: 'Debt Service / Loan Repayment',
      paymentMethod: 'Bank transfer',
      documentReference: 'ECO-REP-2026-01',
      notes: 'Loan principal reduction'
    });

    // Guardrail check: Attempting to repay GH₵6,000 principal when only GH₵5,000 is outstanding must be blocked
    assert.throws(
      () => store.addFundingLine({
        fundingId: 'FND0014-BAD',
        dateReceived: '2026-07-21',
        source: 'Loan repayment',
        status: 'Received',
        amountRequested: 6000,
        amountApproved: 6000,
        amountReceived: 6000,
        description: 'Excess principal repayment',
        reportingConditions: 'Debt Service / Loan Repayment',
        documentReference: 'ECO-REP-BAD',
        notes: 'Should fail'
      }),
      /exceeds outstanding Loans Payable/,
      'Over-repayment of loan principal must be blocked'
    );

    // 5. Record Founder Drawing / Withdrawal of GH₵2,500 (Contra-Equity)
    store.addFundingLine({
      fundingId: 'FND0014',
      dateReceived: '2026-07-25',
      source: 'Founder drawing',
      status: 'Received',
      amountRequested: 2500,
      amountApproved: 2500,
      amountReceived: 2500,
      lenderOrGrantor: 'Isaac Agya Koomson (Founder)',
      description: 'Founder personal drawing',
      reportingConditions: 'Founder Drawings / Distribution',
      paymentMethod: 'Bank transfer',
      documentReference: 'DRW-2026-07',
      notes: 'Approved founder equity withdrawal'
    });

    // Guardrail check: Attempting to withdraw GH₵100,000 (breaching ring-fenced grant cash & reserve) must be blocked
    assert.throws(
      () => store.addFundingLine({
        fundingId: 'FND0015-BAD',
        dateReceived: '2026-07-26',
        source: 'Founder drawing',
        status: 'Received',
        amountRequested: 100000,
        amountApproved: 100000,
        amountReceived: 100000,
        description: 'Excessive founder withdrawal touching grant funds',
        reportingConditions: 'Founder Drawings / Distribution',
        documentReference: 'DRW-BAD-01',
        notes: 'Should fail ring-fence check'
      }),
      /exceeds Unrestricted Withdrawable Cash/,
      'Founder drawing that breaches ring-fenced grant cash or minimum reserve must be blocked'
    );

    const afterAcct = store.getManagementAccounts();
    // P&L must be 100% untouched by equity, grants, loans, principal repayments, or drawings
    assert.strictEqual(afterAcct.yearTotal.totalRevenue, baseRevenue, 'Financing transactions must not distort P&L revenue');
    assert.strictEqual(afterAcct.yearTotal.totalOpex, baseOpex, 'Founder drawings & principal repayments must not distort P&L operating expenses');

    // Verify Balance Sheet & Financing Cash Flow lines
    assert.strictEqual(afterAcct.yearTotal.founderCapitalIn, beforeAcct.yearTotal.founderCapitalIn + 15000);
    assert.strictEqual(afterAcct.yearTotal.grantsReceived, beforeAcct.yearTotal.grantsReceived + 10000);
    assert.strictEqual(afterAcct.yearTotal.loansReceived, 8000);
    assert.strictEqual(afterAcct.yearTotal.loanPrincipalRepaid, 3000);
    assert.strictEqual(afterAcct.yearTotal.loansPayable, 5000);
    assert.strictEqual(afterAcct.yearTotal.founderDrawingsOut, 2500);
    assert.strictEqual(afterAcct.yearTotal.netFounderEquity, roundMoney(beforeAcct.yearTotal.netFounderEquity + 15000 - 2500));
    // Net cash change = +15,000 (capital) + 10,000 (grant) + 8,000 (loan) - 3,000 (repaid) - 2,500 (drawing) = +27,500
    assert.strictEqual(afterAcct.yearTotal.closingCash, baseCash + 27500);

    // Verify all 6 Reconciliation Control Totals remain RECONCILED (0.00 diff)
    const evaluation = store.getChecksEvaluation();
    evaluation.controlTotals.forEach(t => {
      assert.strictEqual(t.status, 'RECONCILED', `Control total ${t.name} must remain RECONCILED`);
      assert.strictEqual(t.countOrValue, 0.00, `Difference for ${t.name} must remain 0.00`);
    });
  });

  it('Practical Ghana Accounting & Operations: Combined Loan Principal+Interest Split, 7.5% GRA WHT at Source, and Idempotent 1-Click Retainer Billing', () => {
    const store = new OpsStore();
    store.loadState(createDemoState());
    store.authenticateUser('admin@civitasestate.com', '2026');

    // 1. Draw down GH₵10,000 loan and repay GH₵2,000 Principal + GH₵350 Interest in a single installment
    store.addFundingLine({
      fundingId: 'FND0020',
      dateReceived: '2026-08-01',
      source: 'Bank / Microfinance Loan',
      status: 'Received',
      amountRequested: 10000,
      amountApproved: 10000,
      amountReceived: 10000,
      lenderOrGrantor: 'Fidelity Bank SME Desk',
      description: 'Equipment & working capital loan',
      documentReference: 'FID-LN-2026'
    });

    const opexBeforeInstallment = store.getManagementAccounts().yearTotal.totalOpex;
    store.addFundingLine(
      {
        fundingId: 'FND0021',
        dateReceived: '2026-08-28',
        source: 'Loan repayment',
        status: 'Received',
        amountRequested: 2000,
        amountApproved: 2000,
        amountReceived: 2000,
        lenderOrGrantor: 'Fidelity Bank SME Desk',
        description: 'Month 1 Loan Installment',
        documentReference: 'FID-INST-01'
      },
      'Founder/CEO',
      350 // GH₵350 concurrent interest charge
    );

    const acctAfterInstallment = store.getManagementAccounts();
    assert.strictEqual(acctAfterInstallment.yearTotal.loansPayable, 8000, 'Loans Payable must reduce by GH₵2,000 principal only');
    assert.strictEqual(
      acctAfterInstallment.yearTotal.totalOpex,
      roundMoney(opexBeforeInstallment + 350),
      'Concurrent loan interest (GH₵350) must be booked to P&L Operating Expenses'
    );

    // 2. Corporate client invoice of GH₵2,000 settled with 7.5% GRA Withholding Tax (GH₵150) deducted at source
    store.addInvoice({
      invoiceNo: 'INV0800',
      customerId: 'C0005', // Apex Logistics Ghana
      divisionIfNoJob: 'Civitas Care',
      invoiceDate: '2026-08-15',
      termsDays: 7,
      amountBeforeTax: 2000,
      cancelled: 'No',
      notes: 'August Corporate Facility Maintenance'
    });

    const cashBeforeWhtPay = store.getManagementAccounts().yearTotal.closingCash;
    store.addPayment(
      {
        paymentId: 'PAY0800',
        paymentDate: '2026-08-20',
        invoiceNo: 'INV0800',
        amount: 2000,
        method: 'Bank transfer',
        reference: 'APEX-BNK-800',
        reconciliationStatus: 'Reconciled'
      },
      'Founder/CEO',
      150, // 7.5% GRA WHT deducted at source
      'GRA-WHT-2026-8801'
    );

    const settledInv = store.getState().invoices.find(i => i.invoiceNo === 'INV0800')!;
    assert.strictEqual(settledInv.balance, 0, 'Invoice must be 100% settled (0.00 balance) when paid with WHT certificate');
    assert.strictEqual(settledInv.status, 'Paid');

    const cashAfterWhtPay = store.getManagementAccounts().yearTotal.closingCash;
    assert.strictEqual(
      cashAfterWhtPay,
      roundMoney(cashBeforeWhtPay + 1850),
      'Net bank cash must increase by 92.5% (GH₵1,850) after 7.5% WHT deduction at source'
    );

    // 3. Run 1-Click Monthly Retainer Billing for December 2026 (2026-12-01)
    const retainerRun1 = store.runMonthlyRetainerBilling('2026-12-01');
    assert.ok(retainerRun1.invoicesCreated.length > 0, 'Must generate retainer invoices for active properties');
    assert.ok(retainerRun1.inspectionsCreated.length > 0, 'Must auto-generate Property Watch inspections for Diaspora properties');
    assert.ok(retainerRun1.totalBilledNet > 0);

    // Idempotency check: Running a second time for 2026-12 must create 0 duplicate invoices
    const retainerRun2 = store.runMonthlyRetainerBilling('2026-12-01');
    assert.strictEqual(retainerRun2.invoicesCreated.length, 0, 'Second retainer run in same month must be idempotent (0 duplicates)');

    // 4. Verify all 6 Reconciliation Control Totals remain RECONCILED (0.00 diff)
    const evaluation = store.getChecksEvaluation();
    evaluation.controlTotals.forEach(t => {
      assert.strictEqual(t.status, 'RECONCILED', `Control total ${t.name} must remain RECONCILED`);
      assert.strictEqual(t.countOrValue, 0.00, `Difference for ${t.name} must remain 0.00`);
    });
  });

  it('Supabase Cloud Persistence & Storage: Configured endpoint, graceful missing-table detection, and cloud file URL archiving', () => {
    const cfg = getSupabaseConfigInfo();
    assert.strictEqual(cfg.configured, true, 'Supabase must be configured');
    assert.strictEqual(cfg.projectRef, 'bkjhlivrqwluvkcgdmsx');
    assert.strictEqual(cfg.url, 'https://bkjhlivrqwluvkcgdmsx.supabase.co');
    assert.strictEqual(cfg.workspaceId, 'civitas-prod');

    assert.strictEqual(isMissingTableError({ code: 'PGRST205', message: 'Could not find the table' }), true);
    assert.strictEqual(isMissingTableError({ code: '42P01', message: 'relation does not exist' }), true);
    assert.strictEqual(isMissingTableError({ code: '23505', message: 'duplicate key' }), false);
    assert.strictEqual(isPermissionDeniedError({ code: '42501', message: 'permission denied for table civitas_workspaces' }), true);
    assert.strictEqual(isPermissionDeniedError({ status: 401, message: 'Unauthorized' }), true);

    const store = new OpsStore();
    store.loadState(createDemoState());
    store.authenticateUser('admin@civitasestate.com', '2026');

    const cloudState = store.getCloudSyncState();
    assert.strictEqual(cloudState.provider, 'supabase');
    assert.strictEqual(cloudState.projectRef, 'bkjhlivrqwluvkcgdmsx');
    assert.strictEqual(cloudState.status, 'auth_required', 'Unauthenticated browser boot must default to auth_required (zero-anon lockdown)');

    // Verify Smart Document Upload preserves Supabase Storage file URL on posted Expense voucher
    const cloudUrl = 'https://bkjhlivrqwluvkcgdmsx.supabase.co/storage/v1/object/public/civitas-documents/civitas-prod/expense_receipt/sample.pdf';
    const res = store.autoPostUploadedDocument({
      docType: 'expense_receipt',
      partyName: 'Melcom Hardware Accra',
      description: 'Plumbing sealants & valves',
      amount: 320,
      date: '2026-09-02',
      category: 'Materials',
      fileName: 'melcom_receipt.pdf',
      fileUrl: cloudUrl
    });

    const exp = store.getState().expenses.find(e => e.expenseId === res.primaryId)!;
    assert.strictEqual(exp.evidenceReference, cloudUrl, 'Expense evidenceReference must store Supabase Storage URL');
    assert.ok((exp.notes || '').includes(cloudUrl), 'Expense notes must include cloud archive URL');
  });

  it('Day-1 Company Operations Pack: Settings Editor, Invoice Credit Note & Void Guard, Excel/CSV Exports, and Inspection Site Photo PDF', () => {
    const store = new OpsStore();
    store.loadState(createDemoState());
    store.authenticateUser('admin@civitasestate.com', '2026');

    // 1. Update live Company Profile & Fiscal Settings
    store.updateSettings({
      businessRegNumber: 'CS998877665',
      tin: 'C0012345678',
      bankDetails: 'Ecobank Ghana • East Legon Branch • Acc: 144100998877',
      minimumCashReserve: 4000
    });
    assert.strictEqual(store.getState().settings.tin, 'C0012345678');
    assert.strictEqual(store.getState().settings.minimumCashReserve, 4000);

    // 2. Create unpaid invoice, issue a GH₵200 Credit Note, and verify Net Revenue & Receivables reconcile cleanly
    store.addInvoice({
      invoiceNo: 'INV0950',
      customerId: 'C0001',
      divisionIfNoJob: 'Civitas Fix',
      invoiceDate: '2026-09-10',
      termsDays: 7,
      amountBeforeTax: 1000,
      cancelled: 'No',
      notes: 'Electrical panel refurbishment'
    });
    const credited = store.issueInvoiceCreditNote('INV0950', 200, 'Client supplied own breaker box');
    assert.strictEqual(credited.creditNoteAmount, 200);
    assert.strictEqual(credited.netRevenue, 800);
    assert.strictEqual(credited.balance, 800);

    // 3. Void/Cancel an unpaid invoice vs. blocking cancellation of a paid invoice
    store.cancelInvoice('INV0950', 'Duplicate billing entry');
    const voided = store.getState().invoices.find(i => i.invoiceNo === 'INV0950')!;
    assert.strictEqual(voided.cancelled, 'Yes');
    assert.strictEqual(voided.netRevenue, 0);

    // Closed-period invoice INV0001 must be blocked by Closed Period lock
    assert.throws(
      () => store.cancelInvoice('INV0001', 'Closed period attempt'),
      /CLOSED/,
      'Closed accounting period must block invoice cancellation'
    );

    // Paid open-period invoice INV0951 must be blocked because cash receipt exists
    store.addInvoice({
      invoiceNo: 'INV0951',
      customerId: 'C0001',
      divisionIfNoJob: 'Civitas Fix',
      invoiceDate: '2026-09-11',
      termsDays: 7,
      amountBeforeTax: 500,
      cancelled: 'No'
    });
    store.addPayment({
      paymentId: 'PAY0951',
      paymentDate: '2026-09-11',
      invoiceNo: 'INV0951',
      amount: 500,
      method: 'Mobile money',
      reference: 'MOMO-951',
      reconciliationStatus: 'Reconciled'
    });
    assert.throws(
      () => store.cancelInvoice('INV0951', 'Should be blocked because cash is paid'),
      /already has .* cash receipt/,
      'Paid invoice must not be cancelled (must use Credit Note instead)'
    );

    // 4. Verify all 6 Accountant/GRA/NEIP CSV exports generate UTF-8 BOM & valid rows
    const state = store.getState();
    const mgmt = store.getManagementAccounts();
    const csvMgmt = exportManagementAccountsCsv(state, mgmt);
    const csvInv = exportInvoicesCsv(state);
    const csvPay = exportPaymentsAndWhtCsv(state);
    const csvExp = exportExpensesCsv(state);
    const csvFund = exportFundingAndCapitalCsv(state);
    const csvAudit = exportAuditLogCsv(state);

    for (const csv of [csvMgmt, csvInv, csvPay, csvExp, csvFund, csvAudit]) {
      assert.ok(csv.startsWith('\uFEFF'), 'CSV export must begin with UTF-8 BOM for Microsoft Excel compatibility');
      assert.ok(csv.split('\r\n').length >= 2, 'CSV export must contain header + data rows');
    }
    assert.ok(csvMgmt.includes('NET FOUNDER EQUITY'));
    assert.ok(csvPay.includes('GRA WHT Deducted at Source'));

    // 5. Verify Property Watch printable PDF embeds Site Photos
    const sampleInsp = {
      inspectionId: 'IS0900',
      propertyId: 'P0003',
      inspectionDate: '2026-09-12',
      inspector: 'Isaac Agya Koomson',
      inspectionType: 'Scheduled Property Watch' as const,
      roofAndCeiling: 'Good' as const,
      plumbing: 'Good' as const,
      electrical: 'Good' as const,
      doorsLocksWindows: 'Good' as const,
      dampAndPests: 'Good' as const,
      compoundAndExterior: 'Good' as const,
      observations: 'Perimeter gate and water tank verified intact.',
      recommendations: 'No action needed.',
      photoUrls: ['https://bkjhlivrqwluvkcgdmsx.supabase.co/storage/v1/object/sign/civitas-documents/photo1.jpg'],
      reportStatus: 'Issued' as const
    };
    const html = renderPrintInspectionHtml(sampleInsp, state.properties[0], state.customers[0], state.settings);
    assert.ok(html.includes('Photographic Site Evidence'), 'Inspection PDF must render Photographic Site Evidence gallery');
    assert.ok(html.includes('photo1.jpg'), 'Inspection PDF must embed attached site photo URLs');

    // 6. Verify all 6 Reconciliation Control Totals remain RECONCILED (0.00 diff)
    const evaluation = store.getChecksEvaluation();
    evaluation.controlTotals.forEach(t => {
      assert.strictEqual(t.status, 'RECONCILED', `Control total ${t.name} must remain RECONCILED`);
      assert.strictEqual(t.countOrValue, 0.00, `Difference for ${t.name} must remain 0.00`);
    });
  });

  it('Equipment/Asset Registration with Auto-Capex, Maintenance, Contractor Onboarding & Governance Registers stay 100% reconciled', () => {
    const store = new OpsStore();
    store.loadState(createDemoState());
    store.authenticateUser('admin@civitasestate.com', '2026');

    // 1. Register a new GH₵4,800 Pressure Washer with auto-linked Capex Expense (4-year life = GH₵100/mo depreciation)
    const assetRes = store.addAssetWithCapex(
      {
        assetId: 'AS0050',
        description: 'Karcher HD 5/15 Commercial Pressure Washer',
        assetCategory: 'Cleaning equipment',
        purchaseDate: '2026-09-05',
        supplier: 'ToolBox Ghana',
        purchaseCost: 4800,
        fundingSource: 'NEIP funding',
        grantCategory: 'Equipment and tools',
        serialNumber: 'KAR-2026-881',
        custodian: 'Operations Store (Accra)',
        condition: 'Good',
        depreciationMethod: 'Straight-line',
        usefulLifeYears: 4,
        residualValue: 0,
        status: 'In use'
      },
      {
        autoPostCapexExpense: true,
        paymentMethod: 'Bank transfer',
        paymentReference: 'KAR-2026-881',
        paymentStatus: 'Paid'
      }
    );

    assert.ok(assetRes.expenseId, 'Auto-linked Capex Expense ID must be generated');
    assert.strictEqual(assetRes.asset.monthlyDepreciation, 100, 'Straight-line depreciation must equal 4800 / 48 = 100/mo');
    assert.strictEqual(assetRes.asset.expenseLinkFlag, '', 'Asset must have zero expenseLinkFlag warning');

    // 2. Log Equipment Maintenance
    store.addMaintenanceLog({
      logId: 'MT0050',
      assetId: 'AS0050',
      maintenanceDate: '2026-10-05',
      type: 'Service',
      description: 'Nozzle check and pump oil replacement',
      cost: 120,
      performedBy: 'Accra Tool Service'
    });
    assert.ok(store.getState().maintenance.some(m => m.logId === 'MT0050'));

    // 3. Register a new Field Professional and verify eligibility calculation
    store.addContractor({
      contractorId: 'W0050',
      contractorName: 'Samuel Boateng',
      workerType: 'Independent contractor',
      trade: 'Electrician',
      phone: '+233 24 888 9900',
      vettingStatus: 'Verified',
      trainingStatus: 'Safety orientation done',
      agreedRate: 180,
      rateBasis: 'Per day',
      status: 'Active'
    });
    const addedCtr = store.getState().contractors.find(c => c.contractorId === 'W0050')!;
    assert.strictEqual(addedCtr.eligibility, 'Eligible');

    // 4. Register a Risk, update a Compliance item, and log an Incident
    store.addRisk({
      riskId: 'RK0050',
      lastReviewed: '2026-09-10',
      category: 'Operational',
      riskDescription: 'Heavy rain delaying outdoor pressure washing',
      probability: 3,
      impact: 2,
      mitigation: 'Maintain 24h flexible rescheduling window',
      owner: 'Isaac Agya Koomson',
      status: 'Open'
    });
    store.updateCompliance('CP0001', { status: 'Valid', notes: 'RGD Cert CS123456 on file' });
    store.addIncident({
      incidentId: 'IN0050',
      incidentDate: '2026-09-15',
      type: 'Near miss',
      severity: 'Low',
      description: 'Slippery tile during deep clean — wet-floor cones deployed',
      reportedBy: 'Isaac Agya Koomson',
      status: 'Open'
    });

    assert.strictEqual(store.getState().compliance.find(c => c.itemId === 'CP0001')?.status, 'Valid');
    assert.ok(store.getState().incidents.some(i => i.incidentId === 'IN0050'));

    // 5. Verify all 6 Reconciliation Control Totals remain RECONCILED (0.00 diff)
    const evaluation = store.getChecksEvaluation();
    evaluation.controlTotals.forEach(t => {
      assert.strictEqual(t.status, 'RECONCILED', `Control total ${t.name} must remain RECONCILED`);
      assert.strictEqual(t.countOrValue, 0.00, `Difference for ${t.name} must remain 0.00`);
    });
  });

  it('Security Hardening: Zero-Trust DB Whitelist SQL, Private Storage, and CEO-Only Destructive Backup Controls', () => {
    // 1. Verify Lockdown SQL enforces Database-Kernel Email Whitelist & Role Enforcement
    assert.ok(SUPABASE_SETUP_SQL.includes('civitas_authorized_staff'), 'Must create database-kernel staff whitelist table');
    assert.ok(SUPABASE_SETUP_SQL.includes('is_civitas_active_staff()'), 'RLS must enforce active staff email whitelist');
    assert.ok(SUPABASE_SETUP_SQL.includes('is_civitas_writer()'), 'RLS must block Read-Only Auditors from writing at DB level');
    assert.ok(SUPABASE_SETUP_SQL.includes('is_civitas_founder()'), 'RLS must restrict whitelist modifications to Founder/CEO');
    assert.ok(SUPABASE_SETUP_SQL.includes('REVOKE ALL ON public.civitas_workspaces FROM anon, public'), 'Must explicitly revoke anon access');
    assert.ok(SUPABASE_SETUP_SQL.includes("SET public = false WHERE id = 'civitas-documents'"), 'Storage bucket must be locked private');

    // 2. Verify Non-Founder staff roles are strictly denied IMPORT_RESET_DATABASE & resetToEmpty
    const store = new OpsStore();
    store.loadState(createDemoState());
    store.authenticateUser('admin@civitasestate.com', '2026');

    store.addUser({
      userId: 'U0099',
      fullName: 'External Board Auditor',
      email: 'auditor@civitasestate.com',
      phone: '+233 20 000 0099',
      role: 'Board / Internal Auditor',
      department: 'Board & Audit',
      pinCode: '9999',
      status: 'Active',
      createdDate: '2026-09-01'
    });

    store.logout();
    const auth = store.authenticateUser('auditor@civitasestate.com', '9999');
    assert.strictEqual(auth.success, true);
    assert.strictEqual(store.canCurrentUser('IMPORT_RESET_DATABASE'), false, 'Auditor must never have Cloud Admin / Reset permission');
    assert.throws(
      () => store.resetToEmpty(),
      /Access Denied/,
      'Non-CEO user must be blocked from resetting the database'
    );

    // 3. Verify XSS / Script-Injection Sanitizer strips payloads while preserving legitimate GH₵ text
    const dirty = 'Acme <script>alert(1)</script> <img src=x onerror=fetch("https://evil.test")> javascript:void(0) GH₵1,250.00';
    const clean = sanitizeInputText(dirty);
    assert.ok(!clean.toLowerCase().includes('<script'), 'Script tags must be stripped');
    assert.ok(!clean.toLowerCase().includes('onerror='), 'Inline event handlers must be stripped');
    assert.ok(!clean.toLowerCase().includes('javascript:'), 'javascript: URIs must be stripped');
    assert.ok(clean.includes('GH₵1,250.00'), 'Legitimate Ghana Cedi text must be preserved');
  });

});
