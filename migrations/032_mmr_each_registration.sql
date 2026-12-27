-- Every registration asks for the MMR again, and an admin has to corroborate it again: being corroborated in an earlier
-- tournament does not hold for the next one. `checked_at` stays as it is, because it also keeps the Dota ID locked.

-- Since when the MMR waits to be corroborated again; NULL: it was corroborated after the last registration. Annulling that
-- registration does not undo it: the player already said another number.
ALTER TABLE pool_players ADD COLUMN mmr_recheck_at TEXT;
-- What the player said then. `mmr` stays in force until an admin decides. NULL: an admin registered them by hand.
ALTER TABLE pool_players ADD COLUMN mmr_stated INTEGER CHECK (mmr_stated BETWEEN 0 AND 20000);
