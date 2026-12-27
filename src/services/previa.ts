import { canJoinDraft, draftRound, liveSkips, pendingAfterChange, staleRoundKinds, type DraftState } from '../domain/draft.js';
import type { Repository } from '../db/repository.js';

/**
 * Drops the stored kinds of rounds left without picks (undo, removal, invalidated round) and returns the state
 * without them. The SALTAR moves of those rounds go too: they only ordered a round that now starts over.
 */
export function dropStaleKinds(repo: Repository, tournamentId: number, state: DraftState): DraftState {
  const stale = staleRoundKinds(state);
  if (stale.length === 0) return state;
  for (const round of stale) repo.deleteDraftRoundKind(tournamentId, round);
  // Rounds without picks are the current one and the ones after it, so «from the first stale round on» is exact.
  const from = Math.min(...stale);
  repo.deleteDraftSkipsAfter(tournamentId, from - 1);
  return {
    ...state,
    roundKinds: state.roundKinds.filter((entry) => !stale.includes(entry.round)),
    skips: state.skips.filter((skip) => skip.round < from),
  };
}

/** Takes a participant out of an open previa with everything that hung from them: captaincy, pick, turn and rounds. */
export function removeFromPrevia(repo: Repository, tournamentId: number, state: DraftState, playerId: number): void {
  const picked = state.picks.some((pick) => pick.playerId === playerId);
  // Removing the pending team's captain leaves nobody to make that pick: the turn is dropped. A removed pick
  // can also step the draft back a round, so moves of later rounds are forgotten and the turn recomputed.
  const removedState: DraftState = {
    ...state,
    captains: state.captains.filter((captain) => captain.playerId !== playerId),
    picks: state.picks.filter((pick) => pick.playerId !== playerId),
  };
  const skips = liveSkips(removedState);
  repo.transaction(() => {
    repo.removeDraftParticipant(tournamentId, playerId);
    repo.deleteDraftSkipsAfter(tournamentId, draftRound(removedState).number);
    // A removed pick can empty a round: its chosen kind goes too, so that round is asked again (L42).
    const kept = picked ? dropStaleKinds(repo, tournamentId, removedState) : removedState;
    const pendingSlot = pendingAfterChange(state, {
      teams: state.settings.teams,
      captains: removedState.captains,
      picks: removedState.picks,
      skips,
      roundKinds: kept.roundKinds,
    });
    if (pendingSlot !== state.settings.pendingSlot) repo.updateDraftSettings(tournamentId, { pendingSlot });
  });
}

/**
 * Opens a confirmed previa again and brings its participants up to date: nobody could enter or leave while it was
 * closed. Whoever lost their registration goes out with their captaincy or pick; whoever was confirmed after the
 * previa closed comes in. Who was left out by hand was confirmed before, so they stay out.
 */
export function reopenPrevia(repo: Repository, tournamentId: number): { left: string[]; entered: string[] } {
  return repo.transaction(() => {
    const closedAt = repo.getDraftSettings(tournamentId)?.confirmedAt ?? null;
    repo.updateDraftSettings(tournamentId, { status: 'open', confirmedAt: null });
    const registrations = repo.listRegistrations({ tournamentId });
    const confirmed = registrations.filter((registration) => registration.state === 'confirmado');
    const inside = new Set(confirmed.map((registration) => registration.playerId));
    const known = new Set(registrations.map((registration) => registration.playerId));
    const participants = repo.getDraftState(tournamentId)!.participants;

    // A participant from before registrations existed has none at all, and is left alone.
    const leaving = participants.filter((player) => known.has(player.id) && !inside.has(player.id));
    // Each removal can change the turn, so the next one starts from the state it left.
    for (const player of leaving) removeFromPrevia(repo, tournamentId, repo.getDraftState(tournamentId)!, player.id);

    const present = new Set(participants.map((player) => player.id));
    const entering = confirmed.filter(
      ({ playerId, decidedAt }) => closedAt !== null && decidedAt !== null && decidedAt >= closedAt && !present.has(playerId) && canJoinDraft(repo.getPoolPlayer(playerId)!).ok,
    );
    for (const { playerId } of entering) repo.addDraftParticipant(tournamentId, playerId);
    return { left: leaving.map((player) => player.name), entered: entering.map((registration) => registration.playerName) };
  });
}
