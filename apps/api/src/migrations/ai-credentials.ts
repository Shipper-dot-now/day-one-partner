import { aiCredentials, type Database, organization } from "@dop/db";
import { and, eq } from "drizzle-orm";
import type { AppDeps } from "../context.ts";
import { AiProviderError } from "./ai-errors.ts";
import { verifyAiKey } from "./ai-models.ts";
import type { AiProvider } from "./ai-provider-json.ts";

type Dependencies = Pick<AppDeps, "db" | "credentialCipher">;
export async function aiConnectionStatus(db: Database, workspaceId: string) {
  const rows = await db
    .select({
      provider: aiCredentials.provider,
      isDefault: aiCredentials.isDefault,
      verifiedAt: aiCredentials.verifiedAt,
    })
    .from(aiCredentials)
    .where(eq(aiCredentials.workspaceId, workspaceId));
  return {
    providers: rows.map((row) => ({
      ...row,
      verifiedAt: row.verifiedAt.toISOString(),
    })),
  };
}
export async function resolveAiKey(
  deps: Dependencies,
  input: {
    workspaceId: string;
    provider: AiProvider;
    apiKey?: string | undefined;
    useSavedKey: boolean;
  },
) {
  if (!input.useSavedKey) {
    const apiKey = input.apiKey?.trim();
    if (!apiKey) throw new AiProviderError("key_not_connected");
    return apiKey;
  }
  const [row] = await deps.db
    .select()
    .from(aiCredentials)
    .where(
      and(
        eq(aiCredentials.workspaceId, input.workspaceId),
        eq(aiCredentials.provider, input.provider),
      ),
    );
  if (!row) throw new AiProviderError("key_not_connected");
  return deps.credentialCipher.decrypt(row.apiKeyCiphertext);
}
export async function connectAiKey(
  deps: Dependencies,
  input: {
    workspaceId: string;
    userId: string;
    provider: AiProvider;
    apiKey: string;
  },
) {
  await verifyAiKey(input);
  const apiKeyCiphertext = deps.credentialCipher.encrypt(input.apiKey.trim());
  await deps.db.transaction(async (tx) => {
    await tx
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.id, input.workspaceId))
      .for("update");
    const [active] = await tx
      .select({ id: aiCredentials.id })
      .from(aiCredentials)
      .where(
        and(
          eq(aiCredentials.workspaceId, input.workspaceId),
          eq(aiCredentials.isDefault, true),
        ),
      );
    await tx
      .insert(aiCredentials)
      .values({
        workspaceId: input.workspaceId,
        provider: input.provider,
        apiKeyCiphertext,
        connectedByUserId: input.userId,
        isDefault: !active,
      })
      .onConflictDoUpdate({
        target: [aiCredentials.workspaceId, aiCredentials.provider],
        set: {
          apiKeyCiphertext,
          connectedByUserId: input.userId,
          verifiedAt: new Date(),
        },
      });
  });
  return aiConnectionStatus(deps.db, input.workspaceId);
}
export async function changeAiConnection(
  db: Database,
  input: {
    workspaceId: string;
    provider: AiProvider;
    disconnect: boolean;
  },
) {
  await db.transaction(async (tx) => {
    await tx
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.id, input.workspaceId))
      .for("update");
    const scope = eq(aiCredentials.workspaceId, input.workspaceId);
    const selected = and(scope, eq(aiCredentials.provider, input.provider));
    const [row] = await tx.select().from(aiCredentials).where(selected);
    if (!row) throw new AiProviderError("key_not_connected");
    if (input.disconnect) await tx.delete(aiCredentials).where(selected);
    else await tx.update(aiCredentials).set({ isDefault: false }).where(scope);
    if (!input.disconnect)
      await tx.update(aiCredentials).set({ isDefault: true }).where(selected);
    const remaining = await tx.select().from(aiCredentials).where(scope);
    const next = remaining[0];
    if (next && !remaining.some((item) => item.isDefault))
      await tx
        .update(aiCredentials)
        .set({ isDefault: true })
        .where(and(scope, eq(aiCredentials.id, next.id)));
  });
  return aiConnectionStatus(db, input.workspaceId);
}
