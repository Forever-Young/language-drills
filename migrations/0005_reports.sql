-- Mistakes in exercises reported by visitors. Sent to the owner once a day.
-- The IP address only limits how many reports come from one place; the daily
-- job clears it after a day.
CREATE TABLE reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lang TEXT NOT NULL,
  item_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  answer TEXT NOT NULL DEFAULT '',
  comment TEXT NOT NULL DEFAULT '',
  ip TEXT,
  created_at INTEGER NOT NULL,
  sent_at INTEGER
);
CREATE INDEX reports_ip ON reports(ip, created_at);
CREATE INDEX reports_sent ON reports(sent_at, created_at);
