import type Database from 'better-sqlite3';
import type { MmrStanding } from '../domain/pool.js';
import type { Currency, Refund, RegistrationMethod, RegistrationState } from '../domain/registrations.js';

// SQL of the registrations: their payments, screenshots, history, and the players of a team.

export interface Registration {
  id: number;
  tournamentId: number;
  playerId: number;
  state: RegistrationState;
  /** Only when `anulado`: the payment was never accepted, or an accepted one was cancelled. */
  outcome: 'rechazado' | 'anulado' | null;
  source: 'web' | 'manual';
  method: RegistrationMethod;
  currency: Currency;
  /** Cents paid, and cents the tournament cost when it was sent. */
  amount: number;
  fee: number;
  operation: string | null;
  /** Day of a payment made outside the web (YYYY-MM-DD). */
  paidOn: string | null;
  /** The admin's own note, or why the player is exempt. */
  note: string | null;
  /** Last message for the player. */
  message: string | null;
  refund: Refund;
  sentAt: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A registration with what every list shows of its player and tournament. */
export interface RegistrationRow extends Registration, MmrStanding {
  playerName: string;
  region: string | null;
  accountId: number | null;
  /** An admin corroborated the Dota ID, and the MMR since the player's latest registration. */
  checked: boolean;
  /** An admin corroborated the Dota ID, now or for an earlier tournament. */
  dotaChecked: boolean;
  /** An admin blocked the account: it cannot sign in. */
  blocked: boolean;
  email: string;
  tournamentName: string;
  tournamentSlug: string;
  /** The latest screenshot, or null. */
  proofId: number | null;
}

export type RegistrationEventKind =
  | 'enviado' | 'reenviado' | 'observado' | 'recordatorio' | 'confirmado' | 'reabierto' | 'rechazado' | 'anulado' | 'devuelto' | 'por_devolver';

export interface RegistrationEvent {
  kind: RegistrationEventKind;
  message: string | null;
  /** Admin username; null when it was the player. */
  author: string | null;
  createdAt: string;
}

export interface RegistrationCounts {
  revision: number;
  observado: number;
  confirmado: number;
  anulado: number;
  exonerados: number;
  /** Cents of the confirmed payments, per currency. */
  collectedPen: number;
  collectedEur: number;
}

export interface RegistrationFilter {
  tournamentId?: number;
  playerId?: number;
  state?: RegistrationState;
}

export type NewRegistration = Pick<Registration, 'tournamentId' | 'playerId' | 'source' | 'method' | 'currency' | 'amount' | 'fee'> &
  Partial<Pick<Registration, 'operation' | 'paidOn' | 'note'>> & { state: 'revision' | 'confirmado'; admin?: string };

type RegistrationPatch = Partial<
  Pick<Registration, 'state' | 'outcome' | 'method' | 'currency' | 'amount' | 'fee' | 'operation' | 'message' | 'refund' | 'sentAt' | 'decidedAt' | 'decidedBy'>
>;

export interface TeamPlayer extends MmrStanding {
  teamId: number;
  playerId: number;
  name: string;
  region: string | null;
  captain: boolean;
  roles: number[];
}

const ROW_SELECT = `SELECT r.id, r.tournament_id AS tournamentId, r.player_id AS playerId, r.state, r.outcome, r.source, r.method,
  r.currency, r.amount, r.fee, r.operation, r.paid_on AS paidOn, r.note, r.message, r.refund, r.sent_at AS sentAt,
  r.decided_at AS decidedAt, r.decided_by AS decidedBy, r.created_at AS createdAt, r.updated_at AS updatedAt,
  p.name AS playerName, p.region, p.mmr, p.mmr_declared AS mmrDeclared, p.mmr_recheck_at AS recheckAt, p.mmr_stated AS mmrStated,
  p.account_id AS accountId, p.checked_at IS NOT NULL AS dotaChecked, p.checked_at IS NOT NULL AND p.mmr_recheck_at IS NULL AS checked,
  a.blocked_at IS NOT NULL AS blocked, a.email, t.name AS tournamentName, t.slug AS tournamentSlug,
  (SELECT MAX(f.id) FROM registration_proofs f WHERE f.registration_id = r.id) AS proofId
  FROM registrations r
  JOIN pool_players p ON p.id = r.player_id
  JOIN tournaments t ON t.id = r.tournament_id
  JOIN player_accounts a ON a.player_id = r.player_id`;

type RowFlag = 'mmrDeclared' | 'checked' | 'dotaChecked' | 'blocked';
type RawRow = Omit<RegistrationRow, RowFlag> & Record<RowFlag, 0 | 1>;
const toRow = (row: RawRow): RegistrationRow => ({
  ...row,
  mmrDeclared: row.mmrDeclared === 1,
  checked: row.checked === 1,
  dotaChecked: row.dotaChecked === 1,
  blocked: row.blocked === 1,
});

export function createRegistrationStore(db: Database.Database, now: () => Date) {
  const q = {
    insert: db.prepare(
      `INSERT INTO registrations (tournament_id, player_id, state, source, method, currency, amount, fee, operation, paid_on, note,
         sent_at, decided_at, decided_by, created_at, updated_at)
       VALUES (@tournamentId, @playerId, @state, @source, @method, @currency, @amount, @fee, @operation, @paidOn, @note,
         @sentAt, @decidedAt, @decidedBy, @stamp, @stamp)`,
    ),
    byId: db.prepare(`${ROW_SELECT} WHERE r.id = ?`),
    live: db.prepare(`${ROW_SELECT} WHERE r.tournament_id = ? AND r.player_id = ? AND r.state <> 'anulado'`),
    // The oldest waiting first: that is the order they are reviewed in. Everything else, newest first.
    list: db.prepare(
      `${ROW_SELECT} WHERE (@tournamentId IS NULL OR r.tournament_id = @tournamentId)
         AND (@playerId IS NULL OR r.player_id = @playerId) AND (@state IS NULL OR r.state = @state)
       ORDER BY CASE WHEN r.state = 'revision' THEN 0 ELSE 1 END, CASE WHEN r.state = 'revision' THEN r.sent_at END,
         COALESCE(r.decided_at, r.sent_at) DESC, r.id DESC`,
    ),
    update: db.prepare(
      `UPDATE registrations SET state = @state, outcome = @outcome, method = @method, currency = @currency, amount = @amount, fee = @fee,
         operation = @operation, message = @message, refund = @refund, sent_at = @sentAt, decided_at = @decidedAt,
         decided_by = @decidedBy, updated_at = @stamp
       WHERE id = @id`,
    ),
    sameOperation: db.prepare(
      `${ROW_SELECT} WHERE r.state = 'confirmado' AND r.id <> @id AND r.operation IS NOT NULL
         AND upper(replace(r.operation, ' ', '')) = upper(replace(@operation, ' ', '')) ORDER BY r.id LIMIT 1`,
    ),
    counts: db.prepare(
      `SELECT COALESCE(SUM(state = 'revision'), 0) AS revision, COALESCE(SUM(state = 'observado'), 0) AS observado,
         COALESCE(SUM(state = 'confirmado'), 0) AS confirmado, COALESCE(SUM(state = 'anulado'), 0) AS anulado,
         COALESCE(SUM(state = 'confirmado' AND method = 'exonerado'), 0) AS exonerados,
         COALESCE(SUM(CASE WHEN state = 'confirmado' AND currency = 'PEN' THEN amount END), 0) AS collectedPen,
         COALESCE(SUM(CASE WHEN state = 'confirmado' AND currency = 'EUR' THEN amount END), 0) AS collectedEur
       FROM registrations WHERE @tournamentId IS NULL OR tournament_id = @tournamentId`,
    ),
    insertProof: db.prepare('INSERT INTO registration_proofs (registration_id, image, created_at) VALUES (?, ?, ?)'),
    proofs: db.prepare('SELECT id, created_at AS createdAt FROM registration_proofs WHERE registration_id = ? ORDER BY id'),
    proof: db.prepare('SELECT image FROM registration_proofs WHERE id = ? AND registration_id = ?').pluck(),
    insertEvent: db.prepare('INSERT INTO registration_events (registration_id, kind, message, author, created_at) VALUES (?, ?, ?, ?, ?)'),
    lastEvent: db.prepare('SELECT COALESCE(MAX(id), 0) FROM registration_events').pluck(),
    lastEventOf: db.prepare('SELECT COALESCE(MAX(id), 0) FROM registration_events WHERE registration_id = ?').pluck(),
    listEvents: db.prepare('SELECT kind, message, author, created_at AS createdAt FROM registration_events WHERE registration_id = ? ORDER BY id'),

    listTeamPlayers: db.prepare(
      `SELECT tp.team_id AS teamId, tp.player_id AS playerId, p.name, p.region, p.mmr, p.mmr_declared AS mmrDeclared, p.mmr_recheck_at AS recheckAt,
         p.mmr_stated AS mmrStated, tp.captain,
         (SELECT group_concat(position) FROM (SELECT position FROM pool_roles WHERE player_id = p.id ORDER BY position)) AS roles
       FROM team_players tp JOIN pool_players p ON p.id = tp.player_id
       WHERE tp.tournament_id = ? ORDER BY tp.team_id, tp.captain DESC, tp.created_at, p.name COLLATE NOCASE`,
    ),
    teamsOfPlayer: db
      .prepare('SELECT t.name FROM team_players tp JOIN tournaments t ON t.id = tp.tournament_id WHERE tp.player_id = ? ORDER BY t.id')
      .pluck(),
    clearTeamPlayers: db.prepare('DELETE FROM team_players WHERE team_id = ?'),
    removeTeamPlayer: db.prepare('DELETE FROM team_players WHERE tournament_id = ? AND player_id = ?'),
    insertTeamPlayer: db.prepare(
      'INSERT INTO team_players (tournament_id, team_id, player_id, captain, created_at) SELECT tournament_id, id, @playerId, @captain, @stamp FROM teams WHERE id = @teamId',
    ),
  };

  const byId = (id: number): RegistrationRow | undefined => {
    const row = q.byId.get(id) as RawRow | undefined;
    return row && toRow(row);
  };

  return {
    createRegistration(input: NewRegistration): RegistrationRow {
      const stamp = now().toISOString();
      const confirmed = input.state === 'confirmado';
      const info = q.insert.run({
        operation: null,
        paidOn: null,
        note: null,
        ...input,
        sentAt: input.source === 'web' ? stamp : null,
        decidedAt: confirmed ? stamp : null,
        decidedBy: confirmed ? (input.admin ?? null) : null,
        stamp,
      });
      return byId(Number(info.lastInsertRowid))!;
    },
    getRegistration: byId,
    /** The player's registration in the tournament that is not cancelled, or undefined. */
    getLiveRegistration(tournamentId: number, playerId: number): RegistrationRow | undefined {
      const row = q.live.get(tournamentId, playerId) as RawRow | undefined;
      return row && toRow(row);
    },
    /** Waiting payments first and oldest first; then the rest, the last decided first. */
    listRegistrations: (filter: RegistrationFilter = {}): RegistrationRow[] =>
      (q.list.all({ tournamentId: null, playerId: null, state: null, ...filter }) as RawRow[]).map(toRow),
    updateRegistration(id: number, patch: RegistrationPatch): RegistrationRow {
      const current = byId(id);
      if (!current) throw new Error('Registration not found');
      const { state, outcome, method, currency, amount, fee, operation, message, refund, sentAt, decidedAt, decidedBy } = { ...current, ...patch };
      q.update.run({ id, state, outcome, method, currency, amount, fee, operation, message, refund, sentAt, decidedAt, decidedBy, stamp: now().toISOString() });
      return byId(id)!;
    },
    /** Another confirmed payment with the same operation number, or undefined. */
    findConfirmedOperation(operation: string, exceptId: number): RegistrationRow | undefined {
      const row = q.sameOperation.get({ operation, id: exceptId }) as RawRow | undefined;
      return row && toRow(row);
    },
    /** Of one tournament, or of all of them together. */
    countRegistrations: (tournamentId: number | null = null): RegistrationCounts => q.counts.get({ tournamentId }) as RegistrationCounts,

    addRegistrationProof(registrationId: number, image: Uint8Array): number {
      return Number(q.insertProof.run(registrationId, image, now().toISOString()).lastInsertRowid);
    },
    /** Every screenshot sent for it, the oldest first. */
    listRegistrationProofs: (registrationId: number) => q.proofs.all(registrationId) as { id: number; createdAt: string }[],
    /** The bytes (WebP) of a screenshot, only when it belongs to that registration. */
    getRegistrationProof: (registrationId: number, proofId: number) => q.proof.get(proofId, registrationId) as Buffer | undefined,

    logRegistrationEvent(registrationId: number, kind: RegistrationEventKind, by: { author?: string; message?: string | null } = {}): void {
      q.insertEvent.run(registrationId, kind, by.message ?? null, by.author ?? null, now().toISOString());
    },
    /** Oldest first. */
    /** Grows with everything that happens, to one registration or to any: tells whether something changed since a page was opened. */
    lastRegistrationEvent: (registrationId?: number) => (registrationId === undefined ? q.lastEvent.get() : q.lastEventOf.get(registrationId)) as number,
    listRegistrationEvents: (registrationId: number) => q.listEvents.all(registrationId) as RegistrationEvent[],

    /** Every player with a team in the tournament, captains first within each team. */
    listTeamPlayers: (tournamentId: number): TeamPlayer[] =>
      (q.listTeamPlayers.all(tournamentId) as (Omit<TeamPlayer, 'roles' | 'captain' | 'mmrDeclared'> & { roles: string | null; captain: 0 | 1; mmrDeclared: 0 | 1 })[]).map((row) => ({
        ...row,
        captain: row.captain === 1,
        mmrDeclared: row.mmrDeclared === 1,
        roles: row.roles ? row.roles.split(',').map(Number) : [],
      })),
    /** Names of the tournaments where the player has a team made by hand. */
    listTeamTournamentsOfPlayer: (playerId: number) => q.teamsOfPlayer.all(playerId) as string[],
    /** Replaces the players of a team; one who was in another team of the same tournament moves. */
    setTeamPlayers(teamId: number, tournamentId: number, playerIds: readonly number[], captainId: number | null): void {
      db.transaction(() => {
        const stamp = now().toISOString();
        q.clearTeamPlayers.run(teamId);
        for (const playerId of playerIds) {
          q.removeTeamPlayer.run(tournamentId, playerId);
          q.insertTeamPlayer.run({ teamId, playerId, captain: playerId === captainId ? 1 : 0, stamp });
        }
      })();
    },
    removeTeamPlayer(tournamentId: number, playerId: number): void {
      q.removeTeamPlayer.run(tournamentId, playerId);
    },
  };
}
