CREATE TABLE IF NOT EXISTS plays (
  id TEXT PRIMARY KEY,       -- random number of this play
  visit TEXT NOT NULL,       -- random number of the visit, forgotten by the listener's device afterwards
  started TEXT NOT NULL,     -- UTC
  tape TEXT NOT NULL,
  song TEXT NOT NULL,
  length INTEGER NOT NULL,   -- seconds
  seconds INTEGER NOT NULL,  -- really heard
  finished INTEGER NOT NULL,
  device TEXT NOT NULL,      -- iPhone, iPad, Android, Computer or Other
  app INTEGER NOT NULL       -- 1 when opened from the home screen
);
CREATE INDEX IF NOT EXISTS plays_visit ON plays (visit);
CREATE INDEX IF NOT EXISTS plays_started ON plays (started);
