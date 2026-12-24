import { PROVIDER_CATALOG } from '../../data/catalog.ts';
import { getUserProviderKeys } from '../../db/queries.ts';
import type { ProviderId, ProviderStatus, ThirdPartyProviderId } from '../../types/ecosystem.ts';
import { decryptSecret } from '../crypto.ts';
import { geminiAdapter, isGeminiConfigured } from './gemini.ts';
import { createThirdPartyAdapter, isThirdPartyProvider } from './openaiCompatible.ts';
import type { ProviderAdapter } from './types.ts';

export interface ActiveProviderMap {
  statuses: ProviderStatus[];
  decryptedKeys: Map<ThirdPartyProviderId, string>;
}

export async function resolveProvidersForUser(userId?: number): Promise<ActiveProviderMap> {
  const decryptedKeys = new Map<ThirdPartyProviderId, string>();
  const savedMap = new Map<
    string,
    { keyHint: string; isEnabled: boolean; encryptedKey: string; lastVerifiedAt: Date | null }
  >();

  if (typeof userId === 'number') {
    try {
      const rows = await getUserProviderKeys(userId);
      for (const row of rows) {
        savedMap.set(row.providerId, {
          keyHint: row.keyHint,
          isEnabled: row.isEnabled,
          encryptedKey: row.encryptedKey,
          lastVerifiedAt: row.lastVerifiedAt,
        });
        if (row.isEnabled && isThirdPartyProvider(row.providerId)) {
          const decrypted = decryptSecret(row.encryptedKey);
          if (decrypted) {
            decryptedKeys.set(row.providerId, decrypted);
          }
        }
      }
    } catch (error) {
      console.error('Could not load user provider keys:', error);
    }
  }

  const geminiReady = isGeminiConfigured();

  const statuses: ProviderStatus[] = PROVIDER_CATALOG.map((meta) => {
    if (meta.id === 'gemini') {
      return {
        id: meta.id,
        name: meta.name,
        description: meta.description,
        freeTierInfo: meta.freeTierInfo,
        docsUrl: meta.docsUrl,
        builtIn: true,
        connected: geminiReady,
        source: geminiReady ? 'server_env' : 'unconfigured',
        isEnabled: geminiReady,
        models: meta.defaultModels,
      };
    }

    const saved = savedMap.get(meta.id);
    const hasUsableKey = Boolean(saved?.isEnabled && decryptedKeys.has(meta.id as ThirdPartyProviderId));
    return {
      id: meta.id,
      name: meta.name,
      description: meta.description,
      freeTierInfo: meta.freeTierInfo,
      docsUrl: meta.docsUrl,
      builtIn: false,
      connected: hasUsableKey,
      source: hasUsableKey ? 'user_key' : 'unconfigured',
      keyHint: saved?.keyHint,
      isEnabled: saved ? saved.isEnabled : false,
      lastVerifiedAt: saved?.lastVerifiedAt ? saved.lastVerifiedAt.toISOString() : null,
      models: meta.defaultModels,
    };
  });

  return { statuses, decryptedKeys };
}

export function getProviderAdapter(providerId: ProviderId): ProviderAdapter {
  if (providerId === 'gemini') return geminiAdapter;
  return createThirdPartyAdapter(providerId);
}
