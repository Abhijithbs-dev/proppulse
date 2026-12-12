import { isValidUuid } from '@proppulse/shared';
import { Router } from 'express';
import PDFDocument from 'pdfkit';
import { PayInvoiceSchema } from '@proppulse/shared';
import { analyzeMonthlyPayments, type ExpenseRow } from '../ai/payment-analyzer.js';
import { pgPool, redis } from '../lib/db.js';
import { securityBlockedTotal } from '../lib/metrics.js';

export const invoicesRouter = Router();

invoicesRouter.get('/invoices', async (req, res, next) => {
  try {
    const role = String(req.headers['x-user-role'] ?? 'RESIDENT');
    const unitId = req.headers['x-unit-id'] ? String(req.headers['x-unit-id']) : null;

    if (role !== 'ADMIN' && role !== 'RESIDENT') {
      securityBlockedTotal.inc({ reason: 'rbac' });
      res.status(403).json({ error: 'Forbidden: role cannot access invoices' });
      return;
    }
    if (role === 'RESIDENT' && (!unitId || !isValidUuid(unitId))) {
      res.status(400).json({ error: 'Valid unitId is required for resident invoices' });
      return;
    }

    const query =
      role === 'ADMIN'
        ? `SELECT i.*, p.receipt_number, p.paid_at, p.payment_method
           FROM rent_invoices i
           LEFT JOIN rent_payments p ON p.invoice_id = i.id
           ORDER BY i.billing_month DESC`
        : `SELECT i.*, p.receipt_number, p.paid_at, p.payment_method
           FROM rent_invoices i
           LEFT JOIN rent_payments p ON p.invoice_id = i.id
           WHERE i.unit_id = $1
           ORDER BY i.billing_month DESC`;

    const result = await pgPool.query(query, role === 'ADMIN' ? [] : [unitId]);
    res.json({ invoices: result.rows });
  } catch (err) {
    next(err);
  }
});

invoicesRouter.post('/invoices/:id/pay', async (req, res, next) => {
  try {
    const invoiceId = req.params.id;
    const userId = String(req.headers['x-user-id'] ?? '');
    const role = String(req.headers['x-user-role'] ?? 'RESIDENT');
    const unitId = String(req.headers['x-unit-id'] ?? '');
    const idempotencyKey = String(req.headers['idempotency-key'] ?? '').trim();

    if (!isValidUuid(invoiceId) || !isValidUuid(userId)) {
      res.status(400).json({ error: 'Valid invoice UUID and user UUID are required' });
      return;
    }
    if (!idempotencyKey) {
      res.status(400).json({ error: 'Idempotency-Key header is required' });
      return;
    }

    const parsed = PayInvoiceSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid payment payload' });
      return;
    }

    const existingPay = await pgPool.query(
      `SELECT * FROM rent_payments WHERE idempotency_key = $1`,
      [idempotencyKey],
    );
    if (existingPay.rows[0]) {
      res.json({ idempotentReplay: true, payment: existingPay.rows[0] });
      return;
    }

    const client = await pgPool.connect();
    let paymentRow: unknown = null;
    let invUnitId = '';
    let invYear = 2026;
    try {
      await client.query('BEGIN');

      const invRes = await client.query<{
        id: string;
        unit_id: string;
        resident_id: string;
        billing_month: string;
        rent_amount: string;
        maintenance_amount: string;
        utility_amount: string;
        repair_amount: string;
        total_amount: string;
        status: string;
      }>(`SELECT * FROM rent_invoices WHERE id = $1 FOR UPDATE`, [invoiceId]);

      const inv = invRes.rows[0];
      if (!inv) {
        await client.query('ROLLBACK');
        res.status(404).json({ error: 'Invoice not found' });
        return;
      }
      if (role !== 'ADMIN' && inv.unit_id !== unitId) {
        await client.query('ROLLBACK');
        securityBlockedTotal.inc({ reason: 'rbac' });
        res.status(403).json({ error: 'Cannot pay invoice for another unit' });
        return;
      }
      if (inv.status === 'PAID') {
        await client.query('ROLLBACK');
        res.status(409).json({ error: 'Invoice already PAID' });
        return;
      }

      invUnitId = inv.unit_id;
      const receiptNumber = `RCPT-${inv.billing_month.replace('-', '')}-${Date.now().toString().slice(-6)}`;
      const [yearStr, monthStr] = inv.billing_month.split('-');
      invYear = Number(yearStr);
      const month = Number(monthStr);

      const payInsert = await client.query(
        `INSERT INTO rent_payments (invoice_id, resident_id, idempotency_key, amount_paid, payment_method, receipt_number)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [
          inv.id,
          inv.resident_id,
          idempotencyKey,
          inv.total_amount,
          parsed.data.paymentMethod,
          receiptNumber,
        ],
      );
      paymentRow = payInsert.rows[0];

      await client.query(`UPDATE rent_invoices SET status = 'PAID' WHERE id = $1`, [inv.id]);

      const breakdown: Array<{ category: string; amount: number; notes: string }> = [
        { category: 'RENT', amount: Number(inv.rent_amount), notes: `Monthly rent ${inv.billing_month}` },
        { category: 'MAINTENANCE', amount: Number(inv.maintenance_amount), notes: `Society maintenance ${inv.billing_month}` },
        { category: 'UTILITY', amount: Number(inv.utility_amount), notes: `Utilities ${inv.billing_month}` },
        { category: 'REPAIR', amount: Number(inv.repair_amount), notes: `Repair charges ${inv.billing_month}` },
      ];

      for (const item of breakdown) {
        if (item.amount <= 0) continue;
        await client.query(
          `INSERT INTO expense_entries (resident_id, unit_id, entry_type, category, amount, expense_date, year, month, reference_id, notes)
           VALUES ($1, $2, 'OUTAKE', $3, $4, CURRENT_DATE, $5, $6, $7, $8)`,
          [inv.resident_id, inv.unit_id, item.category, item.amount, invYear, month, receiptNumber, item.notes],
        );
      }

      await client.query(
        `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
         VALUES ('rent_payment', $1, 'payment.completed', $2::jsonb)`,
        [
          inv.id,
          JSON.stringify({
            invoiceId: inv.id,
            unitId: inv.unit_id,
            residentId: userId || inv.resident_id,
            amountPaid: Number(inv.total_amount),
            receiptNumber,
            billingMonth: inv.billing_month,
          }),
        ],
      );

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    try {
      await redis.del(`bff:expenses:summary:${invUnitId}:${invYear}`);
    } catch {
      // Cache invalidation failure after COMMIT must not fail the paid response
    }

    res.status(201).json({ idempotentReplay: false, payment: paymentRow });
  } catch (err) {
    next(err);
  }
});

invoicesRouter.get('/invoices/:id/receipt.pdf', async (req, res, next) => {
  try {
    const invoiceId = req.params.id;
    const role = String(req.headers['x-user-role'] ?? 'RESIDENT');
    const unitId = String(req.headers['x-unit-id'] ?? '');

    const invRes = await pgPool.query<{
      id: string;
      unit_id: string;
      unit_number: string;
      resident_name: string;
      billing_month: string;
      rent_amount: string;
      maintenance_amount: string;
      utility_amount: string;
      repair_amount: string;
      tax_amount: string;
      total_amount: string;
      status: string;
      receipt_number: string | null;
      paid_at: string | null;
    }>(
      `SELECT i.*, un.unit_number, u.name AS resident_name, p.receipt_number, p.paid_at
       FROM rent_invoices i
       JOIN units un ON un.id = i.unit_id
       JOIN users u ON u.id = i.resident_id
       LEFT JOIN rent_payments p ON p.invoice_id = i.id
       WHERE i.id = $1`,
      [invoiceId],
    );

    const inv = invRes.rows[0];
    if (!inv) {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }
    if (role !== 'ADMIN' && inv.unit_id !== unitId) {
      securityBlockedTotal.inc({ reason: 'rbac' });
      res.status(403).json({ error: 'Forbidden receipt access' });
      return;
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="PropPulse-Receipt-${inv.billing_month}-${inv.unit_number}.pdf"`,
    );

    const doc = new PDFDocument({ margin: 50 });
    doc.pipe(res);

    doc.fontSize(20).text('PropPulse — Official Rent & Tax Receipt', { align: 'left' });
    doc.moveDown(0.5);
    doc.fontSize(11).fillColor('#555555').text('PropPulse Crestwood Residency');
    doc.moveDown();

    doc.fillColor('#000000').fontSize(12);
    doc.text(`Receipt Number: ${inv.receipt_number ?? 'PENDING-PAYMENT'}`);
    doc.text(`Unit: ${inv.unit_number} | Resident: ${inv.resident_name}`);
    doc.text(`Billing Month: ${inv.billing_month} | Status: ${inv.status}`);
    doc.moveDown();

    doc.fontSize(13).text('Itemized Breakdown', { underline: true });
    doc.moveDown(0.5);
    doc.fontSize(11);
    doc.text(`Monthly Rent: INR ${inv.rent_amount}`);
    doc.text(`Society Maintenance: INR ${inv.maintenance_amount}`);
    doc.text(`Utilities (Water/DG): INR ${inv.utility_amount}`);
    doc.text(`Repair Charges: INR ${inv.repair_amount}`);
    doc.text(`GST / Taxes: INR ${inv.tax_amount}`);
    doc.moveDown(0.5);
    doc.fontSize(13).text(`Total Amount: INR ${inv.total_amount}`, { bold: true } as never);
    doc.end();
  } catch (err) {
    next(err);
  }
});

const DEFAULT_ADMIN_UNIT_ID = '11111111-1111-4111-8111-111111111101';

invoicesRouter.get('/expenses/summary', async (req, res, next) => {
  try {
    const role = String(req.headers['x-user-role'] ?? 'RESIDENT');
    const rawUnitId = String(req.headers['x-unit-id'] ?? '');
    const unitId = role === 'ADMIN' && !isValidUuid(rawUnitId) ? DEFAULT_ADMIN_UNIT_ID : rawUnitId;
    if (!isValidUuid(unitId)) {
      res.status(400).json({ error: 'Valid unitId is required for expense summary' });
      return;
    }
    const year = Number(req.query.year ?? 2026);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      res.status(400).json({ error: 'Invalid year parameter' });
      return;
    }

    const monthlyRes = await pgPool.query(
      `SELECT month, entry_type, category, SUM(amount)::float AS total
       FROM expense_entries
       WHERE unit_id = $1 AND year = $2
       GROUP BY month, entry_type, category
       ORDER BY month ASC`,
      [unitId, year],
    );

    const yearlyRes = await pgPool.query(
      `SELECT year, entry_type, SUM(amount)::float AS total
       FROM expense_entries
       WHERE unit_id = $1
       GROUP BY year, entry_type
       ORDER BY year DESC`,
      [unitId],
    );

    res.json({
      year,
      monthlyBreakdown: monthlyRes.rows,
      yearlyTotals: yearlyRes.rows,
    });
  } catch (err) {
    next(err);
  }
});

invoicesRouter.get('/expenses/ai-analysis', async (req, res, next) => {
  try {
    const userId = String(req.headers['x-user-id'] ?? '');
    const role = String(req.headers['x-user-role'] ?? 'RESIDENT');
    const rawUnitId = String(req.headers['x-unit-id'] ?? '');
    const unitId = role === 'ADMIN' && !isValidUuid(rawUnitId) ? DEFAULT_ADMIN_UNIT_ID : rawUnitId;
    if (!isValidUuid(unitId)) {
      res.status(400).json({ error: 'Valid unitId is required for AI expense analysis' });
      return;
    }
    const year = Number(req.query.year ?? 2026);
    const month = Number(req.query.month ?? 12);
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
      res.status(400).json({ error: 'Invalid year or month parameter' });
      return;
    }

    const monthRes = await pgPool.query<ExpenseRow>(
      `SELECT id, entry_type, category, amount, to_char(expense_date, 'YYYY-MM-DD') AS expense_date,
              year, month, notes, is_flagged_unnecessary
       FROM expense_entries
       WHERE unit_id = $1 AND year = $2 AND month = $3
       ORDER BY expense_date ASC`,
      [unitId, year, month],
    );

    const baselineRes = await pgPool.query<{ category: string; avg_amt: string }>(
      `SELECT category, AVG(amount)::numeric(10,2) AS avg_amt
       FROM expense_entries
       WHERE unit_id = $1 AND entry_type = 'OUTAKE' AND NOT (year = $2 AND month = $3)
       GROUP BY category`,
      [unitId, year, month],
    );

    const rollingMap = new Map<string, number>();
    for (const r of baselineRes.rows) {
      rollingMap.set(r.category, Number(r.avg_amt));
    }

    const analysis = await analyzeMonthlyPayments({
      userId,
      year,
      month,
      monthRows: monthRes.rows,
      rollingCategoryAvg: rollingMap,
    });

    res.json(analysis);
  } catch (err) {
    next(err);
  }
});
