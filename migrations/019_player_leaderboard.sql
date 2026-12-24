-- The Dota profile reports the Immortal leaderboard position (leaderboard_rank); keep it next to the reference
-- medal. OpenDota does not expose the MMR itself, so no column for it is added: the registered MMR stays manual.
ALTER TABLE pool_players ADD COLUMN api_leaderboard_rank INTEGER;
