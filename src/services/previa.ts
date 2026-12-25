import { draftRound, liveSkips, pendingAfterChange, staleRoundKinds, type DraftState } from '../domain/draft.js';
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
