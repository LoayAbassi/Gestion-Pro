import type { Prisma } from "@prisma/client";

type AuditWriter = Pick<Prisma.TransactionClient["auditEvent"], "create">;

export async function writeAudit(
  writer: AuditWriter,
  actorId: string | null,
  action: string,
  entityType: string,
  entityId: string,
  before?: unknown,
  after?: unknown,
  ipAddress?: string,
) {
  return writer.create({
    data: {
      actorId,
      action,
      entityType,
      entityId,
      ...(before === undefined ? {} : { beforeJson: JSON.stringify(before, bigintReplacer) }),
      ...(after === undefined ? {} : { afterJson: JSON.stringify(after, bigintReplacer) }),
      ...(ipAddress === undefined ? {} : { ipAddress }),
    },
  });
}

function bigintReplacer(_key: string, value: unknown) {
  return typeof value === "bigint" ? value.toString() : value;
}
