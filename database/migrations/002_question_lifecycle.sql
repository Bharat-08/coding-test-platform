ALTER TABLE questions
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

ALTER TABLE questions
  ADD COLUMN IF NOT EXISTS archived_by UUID REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS questions_active_created_idx
  ON questions (created_at DESC)
  WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS questions_archived_created_idx
  ON questions (created_at DESC)
  WHERE archived_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS assessment_questions_question_idx
  ON assessment_questions (question_id);
