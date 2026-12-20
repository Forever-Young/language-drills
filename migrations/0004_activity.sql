-- Answers per day, for the statistics page (days of practice, accuracy over time).
CREATE TABLE activity (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lang TEXT NOT NULL,
  day TEXT NOT NULL,          -- the learner's local date, YYYY-MM-DD
  answers INTEGER NOT NULL DEFAULT 0,
  correct INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, lang, day)
);
