import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { ModelOutputItem, OrchestrationPlan } from '../types/ecosystem.ts';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  photoUrl: text('photo_url'),
  theme: text('theme').notNull().default('dark'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const conversations = pgTable('conversations', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull(),
  mode: text('mode').notNull().default('auto'),
  selectedModels: jsonb('selected_models').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const messages = pgTable('messages', {
  id: uuid('id').defaultRandom().primaryKey(),
  conversationId: uuid('conversation_id')
    .references(() => conversations.id, { onDelete: 'cascade' })
    .notNull(),
  role: text('role').notNull(),
  content: text('content').notNull(),
  mode: text('mode'),
  orchestrationPlan: jsonb('orchestration_plan').$type<OrchestrationPlan | null>(),
  modelOutputs: jsonb('model_outputs').$type<ModelOutputItem[] | null>(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const providerKeys = pgTable(
  'provider_keys',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    providerId: text('provider_id').notNull(),
    encryptedKey: text('encrypted_key').notNull(),
    keyHint: text('key_hint').notNull(),
    isEnabled: boolean('is_enabled').notNull().default(true),
    lastVerifiedAt: timestamp('last_verified_at'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('provider_keys_user_provider_idx').on(table.userId, table.providerId)],
);

export const usageLogs = pgTable('usage_logs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  providerId: text('provider_id').notNull(),
  modelId: text('model_id').notNull(),
  category: text('category').notNull(),
  taskType: text('task_type').notNull(),
  inputTokensEst: integer('input_tokens_est').notNull().default(0),
  outputTokensEst: integer('output_tokens_est').notNull().default(0),
  latencyMs: integer('latency_ms').notNull().default(0),
  status: text('status').notNull().default('ok'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const videoJobs = pgTable('video_jobs', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  providerId: text('provider_id').notNull(),
  modelId: text('model_id').notNull(),
  modelName: text('model_name').notNull(),
  mode: text('mode').notNull().default('text_to_video'),
  prompt: text('prompt').notNull(),
  enhancedPrompt: text('enhanced_prompt'),
  style: text('style'),
  aspectRatio: text('aspect_ratio').notNull().default('16:9'),
  durationSec: integer('duration_sec').notNull().default(5),
  resolution: text('resolution').notNull().default('720p'),
  status: text('status').notNull().default('queued'),
  externalJobId: text('external_job_id'),
  pollUrl: text('poll_url'),
  outputVideoUrl: text('output_video_url'),
  localFilename: text('local_filename'),
  errorMessage: text('error_message'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const chatAttachments = pgTable('chat_attachments', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  conversationId: uuid('conversation_id').references(() => conversations.id, {
    onDelete: 'cascade',
  }),
  messageId: uuid('message_id').references(() => messages.id, { onDelete: 'cascade' }),
  originalName: text('original_name').notNull(),
  storageFilename: text('storage_filename').notNull(),
  mimeType: text('mime_type').notNull(),
  fileKind: text('file_kind').notNull(),
  extension: text('extension').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  status: text('status').notNull().default('processing'),
  extractedText: text('extracted_text'),
  extractionSummary: text('extraction_summary'),
  processorModel: text('processor_model'),
  errorMessage: text('error_message'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  conversations: many(conversations),
  providerKeys: many(providerKeys),
  usageLogs: many(usageLogs),
  videoJobs: many(videoJobs),
  chatAttachments: many(chatAttachments),
}));

export const conversationsRelations = relations(conversations, ({ one, many }) => ({
  user: one(users, {
    fields: [conversations.userId],
    references: [users.id],
  }),
  messages: many(messages),
}));

export const messagesRelations = relations(messages, ({ one }) => ({
  conversation: one(conversations, {
    fields: [messages.conversationId],
    references: [conversations.id],
  }),
}));

export const providerKeysRelations = relations(providerKeys, ({ one }) => ({
  user: one(users, {
    fields: [providerKeys.userId],
    references: [users.id],
  }),
}));

export const usageLogsRelations = relations(usageLogs, ({ one }) => ({
  user: one(users, {
    fields: [usageLogs.userId],
    references: [users.id],
  }),
}));

export const videoJobsRelations = relations(videoJobs, ({ one }) => ({
  user: one(users, {
    fields: [videoJobs.userId],
    references: [users.id],
  }),
}));

export const chatAttachmentsRelations = relations(chatAttachments, ({ one }) => ({
  user: one(users, {
    fields: [chatAttachments.userId],
    references: [users.id],
  }),
  conversation: one(conversations, {
    fields: [chatAttachments.conversationId],
    references: [conversations.id],
  }),
  message: one(messages, {
    fields: [chatAttachments.messageId],
    references: [messages.id],
  }),
}));
