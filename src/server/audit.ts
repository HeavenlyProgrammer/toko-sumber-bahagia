import { db, type DbClient } from './db';

export interface AuditInput {
  userId?: number | null;
  userName: string;
  action: string;
  entity: string;
  entityId: string | number;
  before?: unknown;
  after?: unknown;
}

export async function writeAudit(input: AuditInput, client: DbClient = db): Promise<void> {
  await client.execute(
    `
      INSERT INTO audit_logs (user_id, user_name, action, entity, entity_id, before_json, after_json, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    `,
    [
      input.userId ?? null,
      input.userName,
      input.action,
      input.entity,
      String(input.entityId),
      input.before !== undefined ? JSON.stringify(input.before) : null,
      input.after !== undefined ? JSON.stringify(input.after) : null,
      new Date().toISOString(),
    ],
  );
}
