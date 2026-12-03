import { check, uniqueIndex, index, integer, primaryKey, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { sql } from 'drizzle-orm';
import type { AdapterAccount } from 'next-auth/adapters';

export const profiles = sqliteTable("kitchen_profiles", {
  userId: text("user_id").primaryKey(),
  favorites: text("favorites").notNull().default("[]"),
  personality: text("personality"),
  updatedAt: text("updated_at").notNull(),
});

export const uploads = sqliteTable("kitchen_uploads", {
  key: text("key").primaryKey(),
  userId: text("user_id").notNull(),
  mime: text("mime").notNull(),
  bytes: integer("bytes").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [index("kitchen_uploads_user_created").on(table.userId, table.createdAt)]);

export const posts = sqliteTable("kitchen_posts", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  authorName: text("author_name").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  imageKey: text("image_key").references(() => uploads.key, { onDelete: "set null" }),
  recipeId: text("recipe_id"),
  kcal: real("kcal"),
  mealEstimate:text("meal_estimate"),
  visibility: text("visibility", { enum: ["private", "community"] }).notNull().default("private"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("kitchen_posts_user_created").on(table.userId, table.createdAt),
  index("kitchen_posts_visibility_created").on(table.visibility, table.createdAt),
  index("kitchen_posts_image_key").on(table.imageKey),
]);

export const likes = sqliteTable("kitchen_likes", {
  postId: text("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull(),
  active: integer("active").notNull().default(1),
  createdAt: text("created_at").notNull(),
}, (table) => [primaryKey({ columns: [table.postId, table.userId] })]);

export const polls = sqliteTable("kitchen_polls", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  title: text("title").notNull(),
  options: text("options").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [index("kitchen_polls_user_created").on(table.userId, table.createdAt)]);

export const votes = sqliteTable("kitchen_votes", {
  pollId: text("poll_id").notNull().references(() => polls.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull(),
  optionId: text("option_id").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [primaryKey({ columns: [table.pollId, table.userId] })]);

export const pitfalls = sqliteTable("kitchen_pitfalls", {
  recipeId: text("recipe_id").notNull(),
  userId: text("user_id").notNull(),
  topic: text("topic").notNull(),
  updatedAt: text("updated_at").notNull(),
}, table => [primaryKey({columns:[table.recipeId,table.userId,table.topic]})]);

export const plannerState = sqliteTable("kitchen_planner_state", {
  userId: text("user_id").notNull(),
  section: text("section").notNull(),
  data: text("data").notNull(),
  revision: integer("revision").notNull(),
  updatedAt: text("updated_at").notNull(),
}, table => [primaryKey({columns:[table.userId,table.section]})]);

export const fridgeEvents = sqliteTable("kitchen_fridge_events", {
  userId:text("user_id").notNull(),
  revision:integer("revision").notNull(),
  operationId:text("operation_id").notNull(),
  day:text("day").notNull(),
  payload:text("payload").notNull(),
}, t=>[primaryKey({columns:[t.userId,t.revision]}),uniqueIndex("fridge_user_operation").on(t.userId,t.operationId)]);

export const identityLinks = sqliteTable('kitchen_identity_links', {
  provider: text('provider', { enum: ['clerk', 'descope'] }).notNull(),
  subject: text('subject').notNull(),
  userId: text('user_id').notNull(),
  createdAt: text('created_at').notNull(),
}, table => [
  primaryKey({ columns: [table.provider, table.subject] }),
  uniqueIndex('identity_provider_user').on(table.provider, table.userId),
  check('identity_provider_supported', sql`${table.provider} IN ('clerk','descope')`),
]);

export const uploadTickets = sqliteTable('kitchen_upload_tickets', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  stagingKey: text('staging_key').notNull().unique(),
  imageKey: text('image_key').notNull().unique(),
  mime: text('mime').notNull(),
  expectedBytes: integer('expected_bytes').notNull(),
  status: text('status', {enum: ['pending', 'processing', 'complete', 'failed']}).notNull().default('pending'),
  leaseId: text('lease_id'),
  leaseExpiresAt: text('lease_expires_at'),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at').notNull(),
}, table => [
  index('kitchen_upload_tickets_user_created').on(table.userId, table.createdAt),
  check('upload_ticket_status', sql`${table.status} IN ('pending','processing','complete','failed')`),
]);

export const authUsers = sqliteTable('auth_users', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text('name'),
  email: text('email').notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'timestamp_ms' }),
  image: text('image'),
});

export const authAccounts = sqliteTable('auth_accounts', {
  userId: text('user_id').notNull().references(() => authUsers.id, { onDelete: 'cascade' }),
  type: text('type').$type<AdapterAccount['type']>().notNull(),
  provider: text('provider').notNull(),
  providerAccountId: text('provider_account_id').notNull(),
  refresh_token: text('refresh_token'),
  access_token: text('access_token'),
  expires_at: integer('expires_at'),
  token_type: text('token_type'),
  scope: text('scope'),
  id_token: text('id_token'),
  session_state: text('session_state'),
}, table => [primaryKey({ columns: [table.provider, table.providerAccountId] })]);

export const authSessions = sqliteTable('auth_sessions', {
  sessionToken: text('session_token').primaryKey(),
  userId: text('user_id').notNull().references(() => authUsers.id, { onDelete: 'cascade' }),
  expires: integer('expires', { mode: 'timestamp_ms' }).notNull(),
});

export const authVerificationTokens = sqliteTable('auth_verification_tokens', {
  identifier: text('identifier').notNull(),
  token: text('token').notNull(),
  expires: integer('expires', { mode: 'timestamp_ms' }).notNull(),
}, table => [primaryKey({ columns: [table.identifier, table.token] })]);
