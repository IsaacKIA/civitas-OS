/**
 * CIVITAS ESTATE & MAINTENANCE — ACCOUNTANT, GRA & NEIP EXCEL/CSV EXPORT ENGINE
 * Zero-dependency RFC-4180 CSV generator with UTF-8 BOM so GH₵ renders cleanly in Excel.
 */

import type { OpsDatabaseState } from './store.ts';
import type { YearManagementAccounts } from './management-accounts.ts';
import { roundMoney, formatYMD } from './calculations.ts';

function csvCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvContent(headers: string[], rows: Array<Array<unknown>>): string {
  const headerLine = headers.map(csvCell).join(',');
  const bodyLines = rows.map(row => row.map(csvCell).join(','));
  // Prepend UTF-8 BOM (\uFEFF) so Microsoft Excel opens GH₵ symbols cleanly
  return '\uFEFF' + [headerLine, ...bodyLines].join('\r\n');
}

export function downloadCsvFile(filename: string, csvContent: string): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportManagementAccountsCsv(state: OpsDatabaseState, mgmt: YearManagementAccounts): string {
  const headers = ['Line Item', ...mgmt.months.map(m => m.monthLabel), 'Year Total'];
  const row = (label: string, getter: (m: any) => number, totalVal: number) => [
    label,
    ...mgmt.months.map(m => roundMoney(getter(m)).toFixed(2)),
    roundMoney(totalVal).toFixed(2)
  ];

  const rows = [
    row('Revenue — Civitas Fix', m => m.revCivitasFix, mgmt.yearTotal.revCivitasFix),
    row('Revenue — Civitas Care', m => m.revCivitasCare, mgmt.yearTotal.revCivitasCare),
    row('Revenue — Civitas Property Watch', m => m.revCivitasWatch, mgmt.yearTotal.revCivitasWatch),
    row('TOTAL RECOGNISED REVENUE (ACCRUAL)', m => m.totalRevenue, mgmt.yearTotal.totalRevenue),
    row('Direct Field Labour (Assignments)', m => m.directLabour, mgmt.yearTotal.directLabour),
    row('Direct Materials', m => m.directMaterials, mgmt.yearTotal.directMaterials),
    row('Direct Transport', m => m.directTransport, mgmt.yearTotal.directTransport),
    row('GROSS CONTRIBUTION', m => m.grossContribution, mgmt.yearTotal.grossContribution),
    row('Total Operating Expenses (Opex)', m => m.totalOpex, mgmt.yearTotal.totalOpex),
    row('EBITDA', m => m.ebitda, mgmt.yearTotal.ebitda),
    row('Depreciation (Straight-Line)', m => m.depreciation, mgmt.yearTotal.depreciation),
    row('OPERATING PROFIT (EBIT)', m => m.operatingProfit, mgmt.yearTotal.operatingProfit),
    row('Cash Collected from Customers', m => m.cashReceivedCustomers, mgmt.yearTotal.cashReceivedCustomers),
    row('Cash Paid Out — Operating & Direct Expenses', m => m.cashPaidOpexDirect, mgmt.yearTotal.cashPaidOpexDirect),
    row('Cash Paid Out — Field Labour (Assignments)', m => m.cashPaidLabour, mgmt.yearTotal.cashPaidLabour),
    row('Capital Expenditure (Capex)', m => m.capex, mgmt.yearTotal.capex),
    row('Financing In — Founder Capital Injection', m => m.founderCapitalIn, mgmt.yearTotal.founderCapitalIn),
    row('Financing In — Restricted Grants (NEIP & Donor)', m => m.grantsReceived, mgmt.yearTotal.grantsReceived),
    row('Financing In — Loans Drawn Down', m => m.loansReceived, mgmt.yearTotal.loansReceived),
    row('Financing Out — Founder Drawings (Contra-Equity)', m => m.founderDrawingsOut, mgmt.yearTotal.founderDrawingsOut),
    row('Financing Out — Loan Principal Repaid', m => m.loanPrincipalRepaid, mgmt.yearTotal.loanPrincipalRepaid),
    row('CLOSING CASH BALANCE', m => m.closingCash, mgmt.yearTotal.closingCash),
    row('ACCOUNTS RECEIVABLE', m => m.receivables, mgmt.yearTotal.receivables),
    row('LOANS PAYABLE (OUTSTANDING DEBT)', m => m.loansPayable, mgmt.yearTotal.loansPayable),
    row('NET FOUNDER EQUITY', m => m.netFounderEquity, mgmt.yearTotal.netFounderEquity),
    row('RESTRICTED GRANT RESERVE', m => m.grantCapitalReserve, mgmt.yearTotal.grantCapitalReserve)
  ];

  return buildCsvContent(headers, rows);
}

export function exportInvoicesCsv(state: OpsDatabaseState): string {
  const headers = [
    'Invoice No',
    'Invoice Date',
    'Due Date',
    'Customer ID',
    'Customer Name',
    'Division',
    'Job ID',
    'Amount Before Tax (GHS)',
    'Credit Note (GHS)',
    'Tax (GHS)',
    'Net Revenue (GHS)',
    'Payments Received (GHS)',
    'Balance Due (GHS)',
    'Status',
    'Ageing Bucket',
    'Cancelled',
    'Notes'
  ];

  const rows = state.invoices.map(i => [
    i.invoiceNo,
    i.invoiceDate,
    i.dueDate || '',
    i.customerId,
    i.customerName || '',
    i.division || i.divisionIfNoJob || '',
    i.jobId || '',
    roundMoney(i.amountBeforeTax).toFixed(2),
    roundMoney(i.creditNoteAmount || 0).toFixed(2),
    roundMoney(i.tax || 0).toFixed(2),
    roundMoney(i.netRevenue || 0).toFixed(2),
    roundMoney(i.paymentsReceived || 0).toFixed(2),
    roundMoney(i.balance || 0).toFixed(2),
    i.status || '',
    i.ageingBucket || '',
    i.cancelled || 'No',
    i.notes || ''
  ]);

  return buildCsvContent(headers, rows);
}

export function exportPaymentsAndWhtCsv(state: OpsDatabaseState): string {
  const headers = [
    'Payment ID',
    'Payment Date',
    'Invoice No',
    'Customer Name',
    'Gross Settled (GHS)',
    'GRA WHT Deducted at Source (GHS)',
    'Net Cash Deposited (GHS)',
    'GRA WHT Certificate Ref',
    'Payment Method',
    'Transaction Reference',
    'Reconciliation Status',
    'Reconciled Date',
    'Notes'
  ];

  const rows = state.payments.map(p => {
    const wht = roundMoney(p.whtDeductedAmount || 0);
    const netCash = roundMoney(p.amount - wht);
    return [
      p.paymentId,
      p.paymentDate,
      p.invoiceNo,
      p.customerName || '',
      roundMoney(p.amount).toFixed(2),
      wht.toFixed(2),
      netCash.toFixed(2),
      p.whtCertificateRef || '',
      p.method,
      p.reference || '',
      p.reconciliationStatus,
      p.reconciledDate || '',
      p.notes || ''
    ];
  });

  return buildCsvContent(headers, rows);
}

export function exportExpensesCsv(state: OpsDatabaseState): string {
  const headers = [
    'Expense ID',
    'Expense Date',
    'Supplier',
    'Supplier Ref',
    'Category',
    'Class',
    'Division',
    'Job ID',
    'Amount (GHS)',
    'Funding Source',
    'Grant Category',
    'Approval Status',
    'Approved By',
    'Payment Status',
    'Payment Method',
    'Evidence Ref',
    'Notes'
  ];

  const rows = state.expenses.map(e => [
    e.expenseId,
    e.expenseDate,
    e.supplier,
    e.supplierReference || '',
    e.category,
    e.class || '',
    e.division || '',
    e.jobId || '',
    roundMoney(e.amount).toFixed(2),
    e.fundingSource || '',
    e.grantCategory || '',
    e.approvalStatus,
    e.approvedBy || '',
    e.paymentStatus,
    e.paymentMethod,
    e.evidenceReference || '',
    e.notes || ''
  ]);

  return buildCsvContent(headers, rows);
}

export function exportFundingAndCapitalCsv(state: OpsDatabaseState): string {
  const headers = [
    'Funding ID',
    'Date Received',
    'Source Type',
    'Financing Class',
    'Grantor / Lender / Counterparty',
    'Description',
    'Status',
    'Amount Approved (GHS)',
    'Amount Transacted (GHS)',
    'Payment Method',
    'Document Reference',
    'Notes'
  ];

  const rows = state.funding.map(f => [
    f.fundingId,
    f.dateReceived || '',
    f.source,
    f.financingClass || '',
    f.lenderOrGrantor || '',
    f.description,
    f.status,
    roundMoney(f.amountApproved || 0).toFixed(2),
    roundMoney(f.amountReceived || 0).toFixed(2),
    f.paymentMethod || '',
    f.documentReference || '',
    f.notes || ''
  ]);

  return buildCsvContent(headers, rows);
}

export function exportAuditLogCsv(state: OpsDatabaseState): string {
  const headers = [
    'Audit ID',
    'Timestamp (UTC)',
    'User ID',
    'Actor',
    'Action',
    'Entity',
    'Entity ID',
    'Details',
    'Reason',
    'Cryptographic Hash'
  ];

  const rows = (state.auditLogs || []).map(l => [
    l.id,
    l.timestamp,
    l.userId || '',
    l.actor,
    l.action,
    l.entity,
    l.entityId,
    l.details || '',
    l.reason || '',
    l.entryHash || ''
  ]);

  return buildCsvContent(headers, rows);
}

export function datedExportName(prefix: string): string {
  return `Civitas_${prefix}_${formatYMD(new Date())}.csv`;
}
