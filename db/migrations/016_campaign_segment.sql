-- Keep the existing subscriber-only default when upgrading older drafts.
-- The migration runner checks table_info before running additive DDL.
ALTER TABLE email_campaigns ADD COLUMN segment TEXT NOT NULL DEFAULT 'subscribed';
