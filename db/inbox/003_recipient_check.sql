-- Apply once to the isolated synthetic test inbox only. Never upgrade an
-- unobserved historical mapping to a match. No extra address is stored.
ALTER TABLE test_records ADD COLUMN recipient_check TEXT NOT NULL DEFAULT 'unverified'
  CHECK (recipient_check IN ('matched', 'different', 'unverified'));
