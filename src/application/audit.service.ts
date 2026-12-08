import type { AppDatabase, DbTx } from '../adapters/db/index.js';
import { auditLogs } from '../adapters/db/schema/index.js';
import { getRequestContext } from '../config/request-context.js';

export interface AuditInput {
  actorUserId?: string;
  actorRole?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  metadata?: Record<string, unknown>;
}

export class AuditService {
  constructor(private readonly db: AppDatabase) {}

  public async logInTx(tx: DbTx, input: AuditInput): Promise<void> {
    const ctx = getRequestContext();
    await tx.insert(auditLogs).values({
      actorUserId: input.actorUserId ?? ctx?.userId ?? null,
      actorRole: input.actorRole ?? null,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId ?? null,
      requestId: ctx?.requestId ?? null,
      ipAddress: ctx?.ipAddress ?? null,
      metadata: input.metadata ?? null,
    });
  }

  public async log(input: AuditInput): Promise<void> {
    const ctx = getRequestContext();
    await this.db.insert(auditLogs).values({
      actorUserId: input.actorUserId ?? ctx?.userId ?? null,
      actorRole: input.actorRole ?? null,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId ?? null,
      requestId: ctx?.requestId ?? null,
      ipAddress: ctx?.ipAddress ?? null,
      metadata: input.metadata ?? null,
    });
  }
}
