import {
  GenerateInvoicesSchema,
  PayInvoiceSchema,
  UpdateInvoiceSchema,
  isValidUuid,
} from '@proppulse/shared';
import { Router } from 'express';
import PDFDocument from 'pdfkit';
import { analyzeMonthlyPayments, type ExpenseRow } from '../ai/payment-analyzer.js';
import { pgPool, redis } from '../lib/db.js';
import { securityBlockedTotal } from '../lib/metrics.js';
import { notifyResident, notifyResidentsBatch, type BatchNotificationItem } from '../lib/notifications.js';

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
        ? `SELECT i.*, un.unit_number, u.name AS resident_name, u.on_vacation, u.vacation_note,
                  p.receipt_number, p.paid_at, p.payment_method
           FROM rent_invoices i
           JOIN units un ON un.id = i.unit_id
           JOIN users u ON u.id = i.resident_id
           LEFT JOIN rent_payments p ON p.invoice_id = i.id
           ORDER BY i.billing_month DESC, un.unit_number ASC`
        : `SELECT i.*, un.unit_number, u.name AS resident_name, u.on_vacation, u.vacation_note,
                  p.receipt_number, p.paid_at, p.payment_method
           FROM rent_invoices i
           JOIN units un ON un.id = i.unit_id
           JOIN users u ON u.id = i.resident_id
           LEFT JOIN rent_payments p ON p.invoice_id = i.id
           WHERE i.unit_id = $1
           ORDER BY i.billing_month DESC`;

    const result = await pgPool.query(query, role === 'ADMIN' ? [] : [unitId]);
    res.json({ invoices: result.rows });
  } catch (err) {
    next(err);
  }
});

invoicesRouter.post('/invoices/generate', async (req, res, next) => {
  try {
    const role = String(req.headers['x-user-role'] ?? 'RESIDENT');
    if (role !== 'ADMIN') {
      securityBlockedTotal.inc({ reason: 'rbac' });
      res.status(403).json({ error: 'Forbidden: admin access required' });
      return;
    }

    const parsed = GenerateInvoicesSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid generate invoices payload', details: parsed.error.flatten() });
      return;
    }

    const { billingMonth, waterAmount, electricityAmount, taxAmount } = parsed.data;
    const dueDate = `${billingMonth}-10`;

    const [residentsRes, existingRes] = await Promise.all([
      pgPool.query<{
        resident_id: string;
        resident_name: string;
        email: string | null;
        phone: string | null;
        unit_id: string;
        on_vacation: boolean;
        unit_number: string;
        monthly_rent: string;
        monthly_maintenance: string;
      }>(
        `SELECT u.id AS resident_id, u.name AS resident_name, u.email, u.phone,
                u.unit_id, u.on_vacation,
                un.unit_number, un.monthly_rent, un.monthly_maintenance
         FROM users u
         JOIN units un ON un.id = u.unit_id
         WHERE u.role = 'RESIDENT' AND u.is_active = TRUE AND u.unit_id IS NOT NULL
         ORDER BY un.unit_number ASC`,
      ),
      pgPool.query<{ unit_id: string }>(
        `SELECT unit_id FROM rent_invoices WHERE billing_month = $1`,
        [billingMonth],
      ),
    ]);

    const billedUnitIds = new Set(existingRes.rows.map((r) => r.unit_id));
    let skippedCount = 0;

    const toInsert: Array<{
      unitId: string;
      residentId: string;
      email: string | null;
      phone: string | null;
      unitNumber: string;
      rent: number;
      maintenance: number;
      water: number;
      electricity: number;
      utility: number;
      repair: number;
      tax: number;
      total: number;
      isVacationAdjusted: boolean;
      adminAdjustmentNote: string | null;
    }> = [];

    for (const r of residentsRes.rows) {
      if (billedUnitIds.has(r.unit_id)) {
        skippedCount += 1;
        continue;
      }
      billedUnitIds.add(r.unit_id);

      const isVacationAdjusted = Boolean(r.on_vacation);
      const water = isVacationAdjusted ? 0 : waterAmount;
      const electricity = isVacationAdjusted ? 0 : electricityAmount;
      const adminAdjustmentNote = isVacationAdjusted ? 'Auto-adjusted for resident vacation' : null;
      const rent = Number(r.monthly_rent);
      const maintenance = Number(r.monthly_maintenance);
      const utility = Number((water + electricity).toFixed(2));
      const repair = 0;
      const tax = taxAmount;
      const total = Number((rent + maintenance + utility + repair + tax).toFixed(2));

      toInsert.push({
        unitId: r.unit_id,
        residentId: r.resident_id,
        email: r.email,
        phone: r.phone,
        unitNumber: r.unit_number,
        rent,
        maintenance,
        water,
        electricity,
        utility,
        repair,
        tax,
        total,
        isVacationAdjusted,
        adminAdjustmentNote,
      });
    }

    let createdInvoices: Array<{ unit_id: string }> = [];
    if (toInsert.length > 0) {
      const ins = await pgPool.query<{ unit_id: string }>(
        `INSERT INTO rent_invoices (
           unit_id, resident_id, billing_month,
           rent_amount, maintenance_amount, water_amount, electricity_amount,
           utility_amount, repair_amount, tax_amount, total_amount,
           status, due_date, is_vacation_adjusted, admin_adjustment_note
         )
         SELECT uid::uuid, rid::uuid, $1, r, m, w, e, ut, rep, tx, tot, 'UNPAID', $2::date, va, note
         FROM unnest(
           $3::text[], $4::text[], $5::numeric[], $6::numeric[], $7::numeric[],
           $8::numeric[], $9::numeric[], $10::numeric[], $11::numeric[], $12::numeric[],
           $13::boolean[], $14::text[]
         ) AS t(uid, rid, r, m, w, e, ut, rep, tx, tot, va, note)
         ON CONFLICT (unit_id, billing_month) DO NOTHING
         RETURNING *`,
        [
          billingMonth,
          dueDate,
          toInsert.map((x) => x.unitId),
          toInsert.map((x) => x.residentId),
          toInsert.map((x) => x.rent),
          toInsert.map((x) => x.maintenance),
          toInsert.map((x) => x.water),
          toInsert.map((x) => x.electricity),
          toInsert.map((x) => x.utility),
          toInsert.map((x) => x.repair),
          toInsert.map((x) => x.tax),
          toInsert.map((x) => x.total),
          toInsert.map((x) => x.isVacationAdjusted),
          toInsert.map((x) => x.adminAdjustmentNote),
        ],
      );
      createdInvoices = ins.rows;
      skippedCount += toInsert.length - createdInvoices.length;

      const insertedUnits = new Set(createdInvoices.map((row) => row.unit_id));
      const notifications: BatchNotificationItem[] = toInsert
        .filter((x) => insertedUnits.has(x.unitId))
        .map((x) => ({
          userId: x.residentId,
          email: x.email,
          phone: x.phone,
          subject: `Monthly Bill Generated (${billingMonth}) — Unit ${x.unitNumber}`,
          message: x.isVacationAdjusted
            ? `Your ${billingMonth} bill for ${x.unitNumber} is INR ${x.total.toFixed(2)} (Water & Electricity waived for Vacation Mode).`
            : `Your ${billingMonth} bill for ${x.unitNumber} is INR ${x.total.toFixed(2)} (Water: INR ${x.water.toFixed(2)}, Electricity: INR ${x.electricity.toFixed(2)}).`,
          eventType: 'invoice.generated',
        }));

      await notifyResidentsBatch(notifications);
    }

    res.status(201).json({
      billingMonth,
      createdCount: createdInvoices.length,
      skippedCount,
      invoices: createdInvoices,
    });
  } catch (err) {
    next(err);
  }
});

invoicesRouter.patch('/invoices/:id', async (req, res, next) => {
  try {
    const role = String(req.headers['x-user-role'] ?? 'RESIDENT');
    if (role !== 'ADMIN') {
      securityBlockedTotal.inc({ reason: 'rbac' });
      res.status(403).json({ error: 'Forbidden: admin access required' });
      return;
    }

    const invoiceId = req.params.id;
    if (!isValidUuid(invoiceId)) {
      res.status(400).json({ error: 'Valid invoice UUID is required' });
      return;
    }

    const parsed = UpdateInvoiceSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid invoice update payload', details: parsed.error.flatten() });
      return;
    }

    const data = parsed.data;
    if (Object.keys(data).length === 0) {
      res.status(400).json({ error: 'No updatable invoice fields provided' });
      return;
    }

    const invRes = await pgPool.query<{
      id: string;
      unit_id: string;
      unit_number: string;
      resident_id: string;
      billing_month: string;
      rent_amount: string;
      maintenance_amount: string;
      water_amount: string;
      electricity_amount: string;
      repair_amount: string;
      tax_amount: string;
      status: string;
      is_vacation_adjusted: boolean;
      admin_adjustment_note: string | null;
    }>(
      `SELECT i.*, un.unit_number
       FROM rent_invoices i
       JOIN units un ON un.id = i.unit_id
       WHERE i.id = $1`,
      [invoiceId],
    );

    const inv = invRes.rows[0];
    if (!inv) {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }
    if (inv.status === 'PAID') {
      res.status(409).json({ error: 'Cannot modify an already PAID invoice' });
      return;
    }

    const waterAmount = data.waterAmount ?? Number(inv.water_amount);
    const electricityAmount = data.electricityAmount ?? Number(inv.electricity_amount);
    const maintenanceAmount = data.maintenanceAmount ?? Number(inv.maintenance_amount);
    const rentAmount = data.rentAmount ?? Number(inv.rent_amount);
    const repairAmount = data.repairAmount ?? Number(inv.repair_amount);
    const taxAmount = data.taxAmount ?? Number(inv.tax_amount);
    const isVacationAdjusted = data.isVacationAdjusted ?? Boolean(inv.is_vacation_adjusted);
    const adminAdjustmentNote =
      data.adminAdjustmentNote !== undefined ? data.adminAdjustmentNote : inv.admin_adjustment_note;

    const utilityAmount = Number((waterAmount + electricityAmount).toFixed(2));
    const totalAmount = Number(
      (rentAmount + maintenanceAmount + utilityAmount + repairAmount + taxAmount).toFixed(2),
    );

    const upd = await pgPool.query(
      `UPDATE rent_invoices
       SET water_amount = $1,
           electricity_amount = $2,
           maintenance_amount = $3,
           rent_amount = $4,
           repair_amount = $5,
           tax_amount = $6,
           utility_amount = $7,
           total_amount = $8,
           is_vacation_adjusted = $9,
           admin_adjustment_note = $10
       WHERE id = $11
       RETURNING *`,
      [
        waterAmount,
        electricityAmount,
        maintenanceAmount,
        rentAmount,
        repairAmount,
        taxAmount,
        utilityAmount,
        totalAmount,
        isVacationAdjusted,
        adminAdjustmentNote,
        invoiceId,
      ],
    );

    const updated = upd.rows[0];

    await pgPool.query(
      `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
       VALUES ('rent_invoice', $1, 'invoice.adjusted', $2::jsonb)`,
      [
        invoiceId,
        JSON.stringify({
          invoiceId,
          unitId: inv.unit_id,
          residentId: inv.resident_id,
          billingMonth: inv.billing_month,
          waterAmount,
          electricityAmount,
          utilityAmount,
          totalAmount,
          isVacationAdjusted,
          adminAdjustmentNote,
        }),
      ],
    );

    const noteSuffix = adminAdjustmentNote ? ` Note: ${adminAdjustmentNote}` : '';
    await notifyResident({
      userId: inv.resident_id,
      subject: `Bill Adjusted (${inv.billing_month}) — Unit ${inv.unit_number}`,
      message: `Your ${inv.billing_month} invoice for ${inv.unit_number} has been updated to INR ${totalAmount.toFixed(2)} (Water: INR ${waterAmount.toFixed(2)}, Electricity: INR ${electricityAmount.toFixed(2)}).${noteSuffix}`,
      eventType: 'invoice.adjusted',
    });

    res.json({ invoice: updated });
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

      const breakdown = [
        { category: 'RENT', amount: Number(inv.rent_amount), notes: `Monthly rent ${inv.billing_month}` },
        { category: 'MAINTENANCE', amount: Number(inv.maintenance_amount), notes: `Society maintenance ${inv.billing_month}` },
        { category: 'UTILITY', amount: Number(inv.utility_amount), notes: `Utilities ${inv.billing_month}` },
        { category: 'REPAIR', amount: Number(inv.repair_amount), notes: `Repair charges ${inv.billing_month}` },
      ].filter((item) => item.amount > 0);

      if (breakdown.length > 0) {
        await client.query(
          `INSERT INTO expense_entries (resident_id, unit_id, entry_type, category, amount, expense_date, year, month, reference_id, notes)
           SELECT $1, $2, 'OUTAKE', c, a, CURRENT_DATE, $3, $4, $5, n
           FROM unnest($6::text[], $7::numeric[], $8::text[]) AS t(c, a, n)`,
          [
            inv.resident_id,
            inv.unit_id,
            invYear,
            month,
            receiptNumber,
            breakdown.map((b) => b.category),
            breakdown.map((b) => b.amount),
            breakdown.map((b) => b.notes),
          ],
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

    const [monthlyRes, yearlyRes] = await Promise.all([
      pgPool.query(
        `SELECT month, entry_type, category, SUM(amount)::float AS total
         FROM expense_entries
         WHERE unit_id = $1 AND year = $2
         GROUP BY month, entry_type, category
         ORDER BY month ASC`,
        [unitId, year],
      ),
      pgPool.query(
        `SELECT year, entry_type, SUM(amount)::float AS total
         FROM expense_entries
         WHERE unit_id = $1
         GROUP BY year, entry_type
         ORDER BY year DESC`,
        [unitId],
      ),
    ]);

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

    const [monthRes, baselineRes] = await Promise.all([
      pgPool.query<ExpenseRow>(
        `SELECT id, entry_type, category, amount, to_char(expense_date, 'YYYY-MM-DD') AS expense_date,
                year, month, notes, is_flagged_unnecessary
         FROM expense_entries
         WHERE unit_id = $1 AND year = $2 AND month = $3
         ORDER BY expense_date ASC`,
        [unitId, year, month],
      ),
      pgPool.query<{ category: string; avg_amt: string }>(
        `SELECT category, AVG(amount)::numeric(10,2) AS avg_amt
         FROM expense_entries
         WHERE unit_id = $1 AND entry_type = 'OUTAKE' AND NOT (year = $2 AND month = $3)
         GROUP BY category`,
        [unitId, year, month],
      ),
    ]);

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
