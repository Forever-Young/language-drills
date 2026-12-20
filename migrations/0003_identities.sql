-- One account can have several sign-in methods (Google, e-mail link).
-- Accounts are joined by the verified e-mail address.
CREATE TABLE identities (
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (provider, subject)
);
CREATE INDEX identities_user ON identities(user_id);
INSERT INTO identities (provider, subject, user_id, created_at)
  SELECT provider, subject, id, created_at FROM users;
CREATE INDEX users_email ON users(email);
