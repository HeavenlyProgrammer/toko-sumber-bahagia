import { db, withTransaction, type DbClient } from '../db';
import { DomainError } from '../errors';
import { writeAudit } from '../audit';
import { monthRangeWIB } from '../../shared/time';
import { syncOverdueReceivables } from './notifications';

export type FinanceAccount = 'KAS' | 'BANK' | 'QRIS';
export type FinanceType = 'PEMASUKAN' | 'PENGELUARAN';

export async function postFinanceEntry(
  input: {
    entryDate?: string;
    type: FinanceType;
    category: string;
    account: FinanceAccount;
    amount: number;
    description: string;
    refType?: string;
    refId?: string;
    actorId?: number | null;
    actorName?: string;
  },
  client: DbClient = db,
): Promise<number> {
  const nowIso = new Date().toISOString();
  const entryDate = input.entryDate ? new Date(input.entryDate).toISOString() : nowIso;
  const row = await client.queryOne<{ id: number }>(
    `
      INSERT INTO finance_entries (entry_date, type, category, account, amount, description, ref_type, ref_id, created_by, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      RETURNING id
    `,
    [
      entryDate,
      input.type,
      input.category,
      input.account,
      Math.round(input.amount),
      input.description,
      input.refType ?? null,
      input.refId ?? null,
      input.actorId ?? null,
      nowIso,
    ],
  );
  const entryId = row!.id;

  await writeAudit(
    {
      userId: input.actorId ?? null,
      userName: input.actorName ?? 'Sistem',
      action: 'FINANCE_ENTRY_CREATED',
      entity: 'FinanceEntry',
      entityId: entryId,
      after: {
        type: input.type,
        category: input.category,
        account: input.account,
        amount: input.amount,
        description: input.description,
      },
    },
    client,
  );

  return entryId;
}

export async function reverseFinanceEntry(
  entryId: number,
  reason: string,
  actor: { id: number; name: string },
): Promise<number> {
  return withTransaction(async (tx) => {
    const original = await tx.queryOne<{
      id: number;
      type: FinanceType;
      category: string;
      account: FinanceAccount;
      amount: number;
      description: string;
    }>(
      `SELECT id, type, category, account, amount, description FROM finance_entries WHERE id = $1`,
      [entryId],
    );

    if (!original) {
      throw new DomainError('NOT_FOUND', 'Entri keuangan tidak ditemukan.');
    }

    const alreadyReversed = await tx.queryOne<{ id: number }>(
      `SELECT id FROM finance_entries WHERE ref_type = 'FinanceCorrection' AND ref_id = $1`,
      [String(entryId)],
    );

    if (alreadyReversed) {
      throw new DomainError('CONFLICT', 'Entri ini sudah pernah dikoreksi sebelumnya.');
    }

    const reversedType: FinanceType =
      original.type === 'PEMASUKAN' ? 'PENGELUARAN' : 'PEMASUKAN';
    return postFinanceEntry(
      {
        type: reversedType,
        category: original.category,
        account: original.account,
        amount: original.amount,
        description: `[Koreksi #${original.id}] ${reason || original.description}`,
        refType: 'FinanceCorrection',
        refId: String(original.id),
        actorId: actor.id,
        actorName: actor.name,
      },
      tx,
    );
  });
}

export async function settleDebt(
  input: {
    kind: 'PIUTANG' | 'HUTANG';
    id: number;
    amount: number;
    account: FinanceAccount;
    note?: string;
  },
  actor: { id: number; name: string },
): Promise<void> {
  await withTransaction(async (tx) => {
    const nowIso = new Date().toISOString();
    if (input.kind === 'PIUTANG') {
      const rec = await tx.queryOne<{
        id: number;
        invoice_no: string;
        total_amount: number;
        paid_amount: number;
        status: string;
        party_name: string;
      }>(
        `
          SELECT r.id, r.invoice_no, r.total_amount, r.paid_amount, r.status, c.name AS party_name
          FROM receivables r
          JOIN customers c ON c.id = r.customer_id
          WHERE r.id = $1
        `,
        [input.id],
      );

      if (!rec) throw new DomainError('NOT_FOUND', 'Data piutang tidak ditemukan.');
      const remaining = rec.total_amount - rec.paid_amount;
      if (remaining <= 0) throw new DomainError('CONFLICT', 'Piutang ini sudah lunas.');
      if (input.amount > remaining) {
        throw new DomainError('VALIDATION', `Nominal melebihi sisa piutang (${remaining}).`);
      }

      const nextPaid = rec.paid_amount + input.amount;
      const nextStatus = nextPaid >= rec.total_amount ? 'LUNAS' : rec.status;
      await tx.execute(
        `UPDATE receivables SET paid_amount = $1, status = $2 WHERE id = $3`,
        [nextPaid, nextStatus, rec.id],
      );

      await tx.execute(
        `
          INSERT INTO settlement_payments (kind, target_id, amount, account, note, created_by, created_at)
          VALUES ('PIUTANG', $1, $2, $3, $4, $5, $6)
        `,
        [rec.id, input.amount, input.account, input.note ?? null, actor.id, nowIso],
      );

      await postFinanceEntry(
        {
          type: 'PEMASUKAN',
          category: 'Pelunasan Piutang',
          account: input.account,
          amount: input.amount,
          description: `Pelunasan Piutang ${rec.invoice_no} — ${rec.party_name}`,
          refType: 'Receivable',
          refId: String(rec.id),
          actorId: actor.id,
          actorName: actor.name,
        },
        tx,
      );
    } else {
      const pay = await tx.queryOne<{
        id: number;
        po_number: string;
        total_amount: number;
        paid_amount: number;
        status: string;
        party_name: string;
      }>(
        `
          SELECT p.id, p.po_number, p.total_amount, p.paid_amount, p.status, s.name AS party_name
          FROM payables p
          JOIN suppliers s ON s.id = p.supplier_id
          WHERE p.id = $1
        `,
        [input.id],
      );

      if (!pay) throw new DomainError('NOT_FOUND', 'Data hutang supplier tidak ditemukan.');
      const remaining = pay.total_amount - pay.paid_amount;
      if (remaining <= 0) throw new DomainError('CONFLICT', 'Hutang ini sudah lunas.');
      if (input.amount > remaining) {
        throw new DomainError('VALIDATION', `Nominal melebihi sisa hutang (${remaining}).`);
      }

      const nextPaid = pay.paid_amount + input.amount;
      const nextStatus = nextPaid >= pay.total_amount ? 'LUNAS' : pay.status;
      await tx.execute(
        `UPDATE payables SET paid_amount = $1, status = $2 WHERE id = $3`,
        [nextPaid, nextStatus, pay.id],
      );

      await tx.execute(
        `
          INSERT INTO settlement_payments (kind, target_id, amount, account, note, created_by, created_at)
          VALUES ('HUTANG', $1, $2, $3, $4, $5, $6)
        `,
        [pay.id, input.amount, input.account, input.note ?? null, actor.id, nowIso],
      );

      await postFinanceEntry(
        {
          type: 'PENGELUARAN',
          category: 'Pembelian Supplier',
          account: input.account,
          amount: input.amount,
          description: `Pembayaran Hutang ${pay.po_number} — ${pay.party_name}`,
          refType: 'Payable',
          refId: String(pay.id),
          actorId: actor.id,
          actorName: actor.name,
        },
        tx,
      );
    }
  });
}

export async function getAccountBalances(client: DbClient = db) {
  const rows = await client.query<{ account: FinanceAccount; balance: number }>(
    `
      SELECT
        account,
        SUM(CASE WHEN type = 'PEMASUKAN' THEN amount ELSE -amount END) AS balance
      FROM finance_entries
      GROUP BY account
    `,
  );

  const map: Record<FinanceAccount, number> = { KAS: 0, BANK: 0, QRIS: 0 };
  for (const r of rows) {
    map[r.account] = r.balance ?? 0;
  }
  return map;
}

export async function getFinanceOverview(now: Date = new Date()) {
  await syncOverdueReceivables();
  const { start, end } = monthRangeWIB(now);

  const monthTotals = (await db.queryOne<{
    income: number;
    expense: number;
    income_count: number;
  }>(
    `
      SELECT
        COALESCE(SUM(CASE WHEN type = 'PEMASUKAN' THEN amount ELSE 0 END), 0) AS income,
        COALESCE(SUM(CASE WHEN type = 'PENGELUARAN' THEN amount ELSE 0 END), 0) AS expense,
        COALESCE(SUM(CASE WHEN type = 'PEMASUKAN' THEN 1 ELSE 0 END), 0) AS income_count
      FROM finance_entries
      WHERE entry_date >= $1 AND entry_date <= $2
    `,
    [start.toISOString(), end.toISOString()],
  )) ?? { income: 0, expense: 0, income_count: 0 };

  const cogsRow = (await db.queryOne<{ cogs: number }>(
    `
      SELECT COALESCE(SUM((sl.qty - sl.returned_qty) * sl.cogs_unit), 0) AS cogs
      FROM sale_lines sl
      JOIN sales s ON s.id = sl.sale_id
      WHERE s.status IN ('SELESAI', 'RETUR') AND s.created_at >= $1 AND s.created_at <= $2
    `,
    [start.toISOString(), end.toISOString()],
  )) ?? { cogs: 0 };

  const openReceivables = (await db.queryOne<{
    remaining: number;
    active_count: number;
  }>(
    `
      SELECT
        COALESCE(SUM(total_amount - paid_amount), 0) AS remaining,
        COUNT(*) AS active_count
      FROM receivables
      WHERE status != 'LUNAS'
    `,
  )) ?? { remaining: 0, active_count: 0 };

  // Trailing 6 months cash flow (WIB)
  const WIB_MS = 7 * 60 * 60 * 1000;
  const wibNow = new Date(now.getTime() + WIB_MS);
  const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const cashFlow: { label: string; income: number; expense: number }[] = [];

  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(wibNow.getUTCFullYear(), wibNow.getUTCMonth() - i, 1));
    const mStart = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 0, 0, 0, 0) - WIB_MS);
    const mEnd = new Date(
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0, 0) - WIB_MS - 1,
    );
    const row = (await db.queryOne<{ income: number; expense: number }>(
      `
        SELECT
          COALESCE(SUM(CASE WHEN type = 'PEMASUKAN' THEN amount ELSE 0 END), 0) AS income,
          COALESCE(SUM(CASE WHEN type = 'PENGELUARAN' THEN amount ELSE 0 END), 0) AS expense
        FROM finance_entries
        WHERE entry_date >= $1 AND entry_date <= $2
      `,
      [mStart.toISOString(), mEnd.toISOString()],
    )) ?? { income: 0, expense: 0 };
    cashFlow.push({
      label: BULAN[d.getUTCMonth()],
      income: row.income,
      expense: row.expense,
    });
  }

  return {
    netProfit: monthTotals.income - monthTotals.expense,
    totalIncome: monthTotals.income,
    incomeCount: monthTotals.income_count,
    totalExpense: monthTotals.expense,
    cogs: cogsRow.cogs,
    openReceivableAmount: openReceivables.remaining,
    openReceivableCount: openReceivables.active_count,
    accountBalances: await getAccountBalances(),
    cashFlow,
  };
}
