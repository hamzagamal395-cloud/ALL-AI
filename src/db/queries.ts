import { and, desc, eq, gte } from 'drizzle-orm';
import { db } from './index.ts';
import { conversations, messages, providerKeys, usageLogs, users } from './schema.ts';
import type {
  ModelOutputItem,
  OrchestrationMode,
  OrchestrationPlan,
  ThirdPartyProviderId,
  UsageStatsResponse,
} from '../types/ecosystem.ts';

function dbError(label: string, error: unknown): Error {
  console.error(`${label}:`, error);
  return new Error('Database operation failed. Please try again later.', { cause: error });
}

export async function getOrCreateUser(params: {
  uid: string;
  email: string;
  displayName?: string | null;
  photoUrl?: string | null;
}) {
  try {
    const result = await db
      .insert(users)
      .values({
        uid: params.uid,
        email: params.email,
        displayName: params.displayName ?? null,
        photoUrl: params.photoUrl ?? null,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: params.email,
          displayName: params.displayName ?? null,
          photoUrl: params.photoUrl ?? null,
          updatedAt: new Date(),
        },
      })
      .returning();
    return result[0];
  } catch (error) {
    throw dbError('User upsert failed', error);
  }
}

export async function updateUserTheme(userId: number, theme: 'dark' | 'light') {
  try {
    const [updated] = await db
      .update(users)
      .set({ theme, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning({
        id: users.id,
        uid: users.uid,
        email: users.email,
        displayName: users.displayName,
        photoUrl: users.photoUrl,
        theme: users.theme,
      });
    return updated;
  } catch (error) {
    throw dbError('Theme update failed', error);
  }
}

export async function listConversationsForUser(userId: number) {
  try {
    const rows = await db
      .select({
        id: conversations.id,
        title: conversations.title,
        mode: conversations.mode,
        selectedModels: conversations.selectedModels,
        createdAt: conversations.createdAt,
        updatedAt: conversations.updatedAt,
      })
      .from(conversations)
      .where(eq(conversations.userId, userId))
      .orderBy(desc(conversations.updatedAt))
      .limit(100);
    return rows.map((r) => ({
      ...r,
      mode: r.mode as OrchestrationMode,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  } catch (error) {
    throw dbError('List conversations failed', error);
  }
}

export async function createConversationForUser(params: {
  userId: number;
  title: string;
  mode: OrchestrationMode;
  selectedModels: string[];
}) {
  try {
    const [created] = await db
      .insert(conversations)
      .values({
        userId: params.userId,
        title: params.title.slice(0, 120),
        mode: params.mode,
        selectedModels: params.selectedModels,
      })
      .returning();
    return created;
  } catch (error) {
    throw dbError('Create conversation failed', error);
  }
}

export async function getConversationWithMessages(userId: number, conversationId: string) {
  try {
    const [conv] = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)))
      .limit(1);

    if (!conv) return null;

    const msgs = await db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conv.id))
      .orderBy(messages.createdAt);

    return {
      id: conv.id,
      title: conv.title,
      mode: conv.mode as OrchestrationMode,
      selectedModels: conv.selectedModels,
      createdAt: conv.createdAt.toISOString(),
      updatedAt: conv.updatedAt.toISOString(),
      messages: msgs.map((m) => ({
        id: m.id,
        role: m.role as 'user' | 'assistant',
        content: m.content,
        mode: (m.mode as OrchestrationMode) ?? undefined,
        orchestrationPlan: m.orchestrationPlan,
        modelOutputs: m.modelOutputs,
        createdAt: m.createdAt.toISOString(),
      })),
    };
  } catch (error) {
    throw dbError('Get conversation failed', error);
  }
}

export async function deleteConversationForUser(userId: number, conversationId: string) {
  try {
    const deleted = await db
      .delete(conversations)
      .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)))
      .returning({ id: conversations.id });
    return deleted.length > 0;
  } catch (error) {
    throw dbError('Delete conversation failed', error);
  }
}

export async function appendMessage(params: {
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  mode?: OrchestrationMode;
  orchestrationPlan?: OrchestrationPlan | null;
  modelOutputs?: ModelOutputItem[] | null;
}) {
  try {
    const [inserted] = await db
      .insert(messages)
      .values({
        conversationId: params.conversationId,
        role: params.role,
        content: params.content,
        mode: params.mode ?? null,
        orchestrationPlan: params.orchestrationPlan ?? null,
        modelOutputs: params.modelOutputs ?? null,
      })
      .returning();

    await db
      .update(conversations)
      .set({ updatedAt: new Date() })
      .where(eq(conversations.id, params.conversationId));

    return {
      id: inserted.id,
      role: inserted.role as 'user' | 'assistant',
      content: inserted.content,
      mode: (inserted.mode as OrchestrationMode) ?? undefined,
      orchestrationPlan: inserted.orchestrationPlan,
      modelOutputs: inserted.modelOutputs,
      createdAt: inserted.createdAt.toISOString(),
    };
  } catch (error) {
    throw dbError('Append message failed', error);
  }
}

export async function getUserProviderKeys(userId: number) {
  try {
    return await db
      .select()
      .from(providerKeys)
      .where(eq(providerKeys.userId, userId));
  } catch (error) {
    throw dbError('Fetch provider keys failed', error);
  }
}

export async function upsertUserProviderKey(params: {
  userId: number;
  providerId: ThirdPartyProviderId;
  encryptedKey: string;
  keyHint: string;
  isEnabled: boolean;
  lastVerifiedAt?: Date | null;
}) {
  try {
    const [saved] = await db
      .insert(providerKeys)
      .values({
        userId: params.userId,
        providerId: params.providerId,
        encryptedKey: params.encryptedKey,
        keyHint: params.keyHint,
        isEnabled: params.isEnabled,
        lastVerifiedAt: params.lastVerifiedAt ?? null,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [providerKeys.userId, providerKeys.providerId],
        set: {
          encryptedKey: params.encryptedKey,
          keyHint: params.keyHint,
          isEnabled: params.isEnabled,
          lastVerifiedAt: params.lastVerifiedAt ?? null,
          updatedAt: new Date(),
        },
      })
      .returning({
        providerId: providerKeys.providerId,
        keyHint: providerKeys.keyHint,
        isEnabled: providerKeys.isEnabled,
        lastVerifiedAt: providerKeys.lastVerifiedAt,
      });
    return saved;
  } catch (error) {
    throw dbError('Save provider key failed', error);
  }
}

export async function toggleUserProviderKey(
  userId: number,
  providerId: ThirdPartyProviderId,
  isEnabled: boolean,
) {
  try {
    const [updated] = await db
      .update(providerKeys)
      .set({ isEnabled, updatedAt: new Date() })
      .where(and(eq(providerKeys.userId, userId), eq(providerKeys.providerId, providerId)))
      .returning({
        providerId: providerKeys.providerId,
        keyHint: providerKeys.keyHint,
        isEnabled: providerKeys.isEnabled,
        lastVerifiedAt: providerKeys.lastVerifiedAt,
      });
    return updated ?? null;
  } catch (error) {
    throw dbError('Toggle provider key failed', error);
  }
}

export async function deleteUserProviderKey(userId: number, providerId: ThirdPartyProviderId) {
  try {
    const deleted = await db
      .delete(providerKeys)
      .where(and(eq(providerKeys.userId, userId), eq(providerKeys.providerId, providerId)))
      .returning({ id: providerKeys.id });
    return deleted.length > 0;
  } catch (error) {
    throw dbError('Delete provider key failed', error);
  }
}

export async function recordUsageLog(params: {
  userId: number;
  providerId: string;
  modelId: string;
  category: string;
  taskType: string;
  inputTokensEst: number;
  outputTokensEst: number;
  latencyMs: number;
  status: 'ok' | 'error' | 'unconfigured';
}) {
  try {
    await db.insert(usageLogs).values(params);
  } catch (error) {
    console.error('Failed to record usage log:', error);
  }
}

export async function getUsageStatsForUser(userId: number): Promise<UsageStatsResponse> {
  try {
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const rows = await db
      .select()
      .from(usageLogs)
      .where(and(eq(usageLogs.userId, userId), gte(usageLogs.createdAt, since)))
      .orderBy(desc(usageLogs.createdAt))
      .limit(500);

    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let latencySum = 0;
    let latencyCount = 0;
    let errorCount = 0;

    const providerMap = new Map<string, { requests: number; tokens: number }>();
    const categoryMap = new Map<string, number>();
    const dailyMap = new Map<string, { requests: number; tokens: number }>();

    for (const row of rows) {
      totalInputTokens += row.inputTokensEst;
      totalOutputTokens += row.outputTokensEst;
      if (row.latencyMs > 0) {
        latencySum += row.latencyMs;
        latencyCount += 1;
      }
      if (row.status === 'error') errorCount += 1;

      const tokens = row.inputTokensEst + row.outputTokensEst;
      const pEntry = providerMap.get(row.providerId) ?? { requests: 0, tokens: 0 };
      pEntry.requests += 1;
      pEntry.tokens += tokens;
      providerMap.set(row.providerId, pEntry);

      categoryMap.set(row.category, (categoryMap.get(row.category) ?? 0) + 1);

      const dayKey = row.createdAt.toISOString().slice(0, 10);
      const dEntry = dailyMap.get(dayKey) ?? { requests: 0, tokens: 0 };
      dEntry.requests += 1;
      dEntry.tokens += tokens;
      dailyMap.set(dayKey, dEntry);
    }

    return {
      totalRequests: rows.length,
      totalInputTokens,
      totalOutputTokens,
      avgLatencyMs: latencyCount > 0 ? Math.round(latencySum / latencyCount) : 0,
      errorCount,
      byProvider: Array.from(providerMap.entries()).map(([providerId, v]) => ({
        providerId,
        requests: v.requests,
        tokens: v.tokens,
      })),
      byCategory: Array.from(categoryMap.entries())
        .map(([category, requests]) => ({ category, requests }))
        .sort((a, b) => b.requests - a.requests),
      daily: Array.from(dailyMap.entries())
        .map(([date, v]) => ({ date, requests: v.requests, tokens: v.tokens }))
        .sort((a, b) => a.date.localeCompare(b.date)),
      recent: rows.slice(0, 25).map((r) => ({
        id: r.id,
        providerId: r.providerId,
        modelId: r.modelId,
        category: r.category,
        taskType: r.taskType,
        inputTokensEst: r.inputTokensEst,
        outputTokensEst: r.outputTokensEst,
        latencyMs: r.latencyMs,
        status: r.status,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  } catch (error) {
    throw dbError('Usage stats query failed', error);
  }
}
