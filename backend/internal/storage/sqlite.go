// Package storage implementa a persistência em SQLite (driver puro Go, modo WAL).
package storage

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	_ "modernc.org/sqlite"
)

var ErrNotFound = errors.New("registro não encontrado")

type Store struct {
	db *sql.DB
}

type Challenge struct {
	Date     string
	Mode     string
	Scramble string
	Status   string // open | closed
	ClosedAt int64
}

type User struct {
	ID          int64
	Name        string
	Username    string
	TotalPoints int64
	GamesPlayed int
	SolvedCount int
	BestTimeMs  int64
}

type Attempt struct {
	ID             int64
	UserID         int64
	Date           string
	Mode           string
	StartedAt      int64 // unix ms
	FinishedAt     int64 // unix ms (0 se não resolvido)
	LastSyncAt     int64
	ElapsedMs      int64  // tempo ativo acumulado de sessões anteriores
	ResumedAt      int64  // unix ms da sessão ativa (0 quando pausada)
	Moves          string // notação WCA separada por espaço
	MoveCount      int
	UndoCount      int
	Solved         bool
	SolveTimeMs    int64
	StepsRemaining int // -1 se não calculado
	PointsAwarded  int
}

type LeaderboardEntry struct {
	Rank        int    `json:"rank"`
	UserID      int64  `json:"user_id"`
	Name        string `json:"name"`
	Username    string `json:"username,omitempty"`
	SolveTimeMs int64  `json:"solve_time_ms,omitempty"`
	MoveCount   int    `json:"move_count,omitempty"`
	Points      int64  `json:"points,omitempty"`
	Solved      int    `json:"solved_count,omitempty"`
}

// AttemptResult é o resultado consolidado de uma tentativa no fechamento do dia.
type AttemptResult struct {
	AttemptID      int64
	UserID         int64
	Solved         bool
	SolveTimeMs    int64
	StepsRemaining int
	Points         int
}

func Open(ctx context.Context, path string) (*Store, error) {
	if dir := filepath.Dir(path); dir != "" {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return nil, err
		}
	}
	dsn := "file:" + path + "?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(ON)&_pragma=synchronous(NORMAL)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	// Um único escritor serializa transações e evita SQLITE_BUSY.
	db.SetMaxOpenConns(1)
	s := &Store{db: db}
	if err := s.migrate(ctx); err != nil {
		db.Close()
		return nil, fmt.Errorf("migração: %w", err)
	}
	return s, nil
}

func (s *Store) Close() error { return s.db.Close() }

func (s *Store) migrate(ctx context.Context) error {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS users (
			telegram_id   INTEGER PRIMARY KEY,
			name          TEXT NOT NULL,
			username      TEXT NOT NULL DEFAULT '',
			total_points  INTEGER NOT NULL DEFAULT 0,
			games_played  INTEGER NOT NULL DEFAULT 0,
			solved_count  INTEGER NOT NULL DEFAULT 0,
			best_time_ms  INTEGER NOT NULL DEFAULT 0,
			updated_at    INTEGER NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS daily_challenges (
			date       TEXT NOT NULL,
			mode       TEXT NOT NULL DEFAULT '3x3',
			scramble   TEXT NOT NULL,
			status     TEXT NOT NULL DEFAULT 'open',
			closed_at  INTEGER NOT NULL DEFAULT 0,
			PRIMARY KEY (date, mode)
		)`,
		`CREATE TABLE IF NOT EXISTS daily_attempts (
			id               INTEGER PRIMARY KEY AUTOINCREMENT,
			user_id          INTEGER NOT NULL REFERENCES users(telegram_id),
			challenge_date   TEXT NOT NULL,
			mode             TEXT NOT NULL DEFAULT '3x3',
			started_at       INTEGER NOT NULL,
			finished_at      INTEGER NOT NULL DEFAULT 0,
			last_sync_at     INTEGER NOT NULL DEFAULT 0,
			elapsed_ms       INTEGER NOT NULL DEFAULT 0,
			resumed_at       INTEGER NOT NULL DEFAULT 0,
			moves            TEXT NOT NULL DEFAULT '',
			move_count       INTEGER NOT NULL DEFAULT 0,
			undo_count       INTEGER NOT NULL DEFAULT 0,
			is_solved        INTEGER NOT NULL DEFAULT 0,
			solve_time_ms    INTEGER NOT NULL DEFAULT 0,
			steps_remaining  INTEGER NOT NULL DEFAULT -1,
			points_awarded   INTEGER NOT NULL DEFAULT 0,
			UNIQUE (user_id, challenge_date, mode),
			FOREIGN KEY (challenge_date, mode) REFERENCES daily_challenges(date, mode)
		)`,
		`CREATE TABLE IF NOT EXISTS user_stats (
			user_id       INTEGER NOT NULL REFERENCES users(telegram_id),
			mode          TEXT NOT NULL,
			total_points  INTEGER NOT NULL DEFAULT 0,
			games_played  INTEGER NOT NULL DEFAULT 0,
			solved_count  INTEGER NOT NULL DEFAULT 0,
			best_time_ms  INTEGER NOT NULL DEFAULT 0,
			PRIMARY KEY (user_id, mode)
		)`,
		`CREATE INDEX IF NOT EXISTS idx_attempts_board
			ON daily_attempts (challenge_date, mode, is_solved, solve_time_ms, move_count)`,
		`CREATE INDEX IF NOT EXISTS idx_users_points ON users (total_points DESC)`,
		`CREATE INDEX IF NOT EXISTS idx_user_stats_points ON user_stats (mode, total_points DESC)`,
	}
	for _, q := range stmts {
		if _, err := s.db.ExecContext(ctx, q); err != nil {
			return err
		}
	}
	// Migração incremental para bancos existentes antes do suporte a pausa e undo.
	for _, col := range []string{
		`ALTER TABLE daily_attempts ADD COLUMN elapsed_ms INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE daily_attempts ADD COLUMN resumed_at INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE daily_attempts ADD COLUMN undo_count INTEGER NOT NULL DEFAULT 0`,
	} {
		_, _ = s.db.ExecContext(ctx, col)
	}
	// Migração incremental de bancos legados (sem coluna mode em daily_challenges).
	var hasMode int
	if err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM pragma_table_info('daily_challenges') WHERE name = 'mode'`).Scan(&hasMode); err != nil {
		return err
	}
	if hasMode == 0 {
		if err := s.migrateToMultiMode(ctx); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) migrateToMultiMode(ctx context.Context) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	queries := []string{
		`CREATE TABLE daily_challenges_new (
			date       TEXT NOT NULL,
			mode       TEXT NOT NULL DEFAULT '3x3',
			scramble   TEXT NOT NULL,
			status     TEXT NOT NULL DEFAULT 'open',
			closed_at  INTEGER NOT NULL DEFAULT 0,
			PRIMARY KEY (date, mode)
		)`,
		`INSERT INTO daily_challenges_new (date, mode, scramble, status, closed_at)
		 SELECT date, '3x3', scramble, status, closed_at FROM daily_challenges`,
		`CREATE TABLE daily_attempts_new (
			id               INTEGER PRIMARY KEY AUTOINCREMENT,
			user_id          INTEGER NOT NULL REFERENCES users(telegram_id),
			challenge_date   TEXT NOT NULL,
			mode             TEXT NOT NULL DEFAULT '3x3',
			started_at       INTEGER NOT NULL,
			finished_at      INTEGER NOT NULL DEFAULT 0,
			last_sync_at     INTEGER NOT NULL DEFAULT 0,
			elapsed_ms       INTEGER NOT NULL DEFAULT 0,
			resumed_at       INTEGER NOT NULL DEFAULT 0,
			moves            TEXT NOT NULL DEFAULT '',
			move_count       INTEGER NOT NULL DEFAULT 0,
			undo_count       INTEGER NOT NULL DEFAULT 0,
			is_solved        INTEGER NOT NULL DEFAULT 0,
			solve_time_ms    INTEGER NOT NULL DEFAULT 0,
			steps_remaining  INTEGER NOT NULL DEFAULT -1,
			points_awarded   INTEGER NOT NULL DEFAULT 0,
			UNIQUE (user_id, challenge_date, mode),
			FOREIGN KEY (challenge_date, mode) REFERENCES daily_challenges_new(date, mode)
		)`,
		`INSERT INTO daily_attempts_new (id, user_id, challenge_date, mode, started_at, finished_at, last_sync_at, elapsed_ms, resumed_at, moves, move_count, undo_count, is_solved, solve_time_ms, steps_remaining, points_awarded)
		 SELECT id, user_id, challenge_date, '3x3', started_at, finished_at, last_sync_at, elapsed_ms, resumed_at, moves, move_count, undo_count, is_solved, solve_time_ms, steps_remaining, points_awarded FROM daily_attempts`,
		`DROP TABLE daily_attempts`,
		`DROP TABLE daily_challenges`,
		`ALTER TABLE daily_challenges_new RENAME TO daily_challenges`,
		`ALTER TABLE daily_attempts_new RENAME TO daily_attempts`,
		`CREATE INDEX IF NOT EXISTS idx_attempts_board ON daily_attempts (challenge_date, mode, is_solved, solve_time_ms, move_count)`,
		`INSERT OR IGNORE INTO user_stats (user_id, mode, total_points, games_played, solved_count, best_time_ms)
		 SELECT telegram_id, '3x3', total_points, games_played, solved_count, best_time_ms FROM users WHERE games_played > 0`,
	}
	for _, q := range queries {
		if _, err := tx.ExecContext(ctx, q); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// ---------- Usuários ----------

func (s *Store) UpsertUser(ctx context.Context, id int64, name, username string, now int64) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO users (telegram_id, name, username, updated_at) VALUES (?, ?, ?, ?)
		ON CONFLICT(telegram_id) DO UPDATE SET name = excluded.name, username = excluded.username, updated_at = excluded.updated_at`,
		id, name, username, now)
	return err
}

func normMode(mode string) string {
	if mode == "" {
		return "3x3"
	}
	return mode
}

func (s *Store) GetUser(ctx context.Context, id int64) (*User, error) {
	return s.GetUserForMode(ctx, id, "3x3")
}

func (s *Store) GetUserForMode(ctx context.Context, id int64, mode string) (*User, error) {
	mode = normMode(mode)
	u := &User{}
	err := s.db.QueryRowContext(ctx, `
		SELECT u.telegram_id, u.name, u.username,
		       COALESCE(s.total_points, 0), COALESCE(s.games_played, 0), COALESCE(s.solved_count, 0), COALESCE(s.best_time_ms, 0)
		FROM users u
		LEFT JOIN user_stats s ON s.user_id = u.telegram_id AND s.mode = ?
		WHERE u.telegram_id = ?`, mode, id).
		Scan(&u.ID, &u.Name, &u.Username, &u.TotalPoints, &u.GamesPlayed, &u.SolvedCount, &u.BestTimeMs)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return u, err
}

// ---------- Desafios ----------

func (s *Store) GetChallenge(ctx context.Context, date, mode string) (*Challenge, error) {
	mode = normMode(mode)
	c := &Challenge{}
	err := s.db.QueryRowContext(ctx,
		`SELECT date, mode, scramble, status, closed_at FROM daily_challenges WHERE date = ? AND mode = ?`, date, mode).
		Scan(&c.Date, &c.Mode, &c.Scramble, &c.Status, &c.ClosedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return c, err
}

// CreateChallenge insere o desafio se ainda não existir (idempotente).
func (s *Store) CreateChallenge(ctx context.Context, date, mode, scramble string) error {
	mode = normMode(mode)
	_, err := s.db.ExecContext(ctx,
		`INSERT INTO daily_challenges (date, mode, scramble) VALUES (?, ?, ?) ON CONFLICT(date, mode) DO NOTHING`,
		date, mode, scramble)
	return err
}

// OpenChallengesBefore lista desafios ainda abertos anteriores à data (para fechamento).
func (s *Store) OpenChallengesBefore(ctx context.Context, date string) ([]Challenge, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT date, mode, scramble, status, closed_at FROM daily_challenges
		 WHERE status = 'open' AND date < ? ORDER BY date, mode`, date)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Challenge
	for rows.Next() {
		var c Challenge
		if err := rows.Scan(&c.Date, &c.Mode, &c.Scramble, &c.Status, &c.ClosedAt); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// ---------- Tentativas ----------

const attemptCols = `id, user_id, challenge_date, mode, started_at, finished_at, last_sync_at, elapsed_ms, resumed_at, moves,
	move_count, undo_count, is_solved, solve_time_ms, steps_remaining, points_awarded`

func scanAttempt(row interface{ Scan(...any) error }) (*Attempt, error) {
	a := &Attempt{}
	var solved int
	err := row.Scan(&a.ID, &a.UserID, &a.Date, &a.Mode, &a.StartedAt, &a.FinishedAt, &a.LastSyncAt, &a.ElapsedMs, &a.ResumedAt, &a.Moves,
		&a.MoveCount, &a.UndoCount, &solved, &a.SolveTimeMs, &a.StepsRemaining, &a.PointsAwarded)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	a.Solved = solved == 1
	return a, err
}

func (s *Store) GetAttempt(ctx context.Context, userID int64, date, mode string) (*Attempt, error) {
	mode = normMode(mode)
	return scanAttempt(s.db.QueryRowContext(ctx,
		`SELECT `+attemptCols+` FROM daily_attempts WHERE user_id = ? AND challenge_date = ? AND mode = ?`, userID, date, mode))
}

// CreateAttempt cria a tentativa se não existir e retorna a tentativa atual.
func (s *Store) CreateAttempt(ctx context.Context, userID int64, date, mode string, startedAt int64) (*Attempt, error) {
	mode = normMode(mode)
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO daily_attempts (user_id, challenge_date, mode, started_at, last_sync_at, resumed_at)
		VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, challenge_date, mode) DO NOTHING`,
		userID, date, mode, startedAt, startedAt, startedAt)
	if err != nil {
		return nil, err
	}
	return s.GetAttempt(ctx, userID, date, mode)
}

// SaveProgress grava os movimentos de uma tentativa ainda não resolvida.
func (s *Store) SaveProgress(ctx context.Context, attemptID int64, moves string, moveCount, undoCount int, now int64) error {
	_, err := s.db.ExecContext(ctx, `
		UPDATE daily_attempts SET moves = ?, move_count = ?, undo_count = ?, last_sync_at = ?
		WHERE id = ? AND is_solved = 0`, moves, moveCount, undoCount, now, attemptID)
	return err
}

// PauseAttempt acumula o tempo ativo desde resumed_at e pausa o cronômetro (resumed_at = 0).
func (s *Store) PauseAttempt(ctx context.Context, attemptID int64, moves string, moveCount, undoCount int, now int64) error {
	_, err := s.db.ExecContext(ctx, `
		UPDATE daily_attempts
		SET elapsed_ms = elapsed_ms + CASE WHEN resumed_at > 0 AND ? > resumed_at THEN ? - resumed_at ELSE 0 END,
		    resumed_at = 0,
		    moves = ?,
		    move_count = ?,
		    undo_count = ?,
		    last_sync_at = ?
		WHERE id = ? AND is_solved = 0`,
		now, now, moves, moveCount, undoCount, now, attemptID)
	return err
}

// ResumeAttempt retoma o cronômetro a partir do tempo acumulado se estiver pausado.
func (s *Store) ResumeAttempt(ctx context.Context, attemptID int64, now int64) error {
	_, err := s.db.ExecContext(ctx, `
		UPDATE daily_attempts
		SET resumed_at = CASE WHEN resumed_at = 0 THEN ? ELSE resumed_at END,
		    last_sync_at = ?
		WHERE id = ? AND is_solved = 0`, now, now, attemptID)
	return err
}

// ResetAttempt reinicia a tentativa do zero (zera movimentos e tempo acumulado).
func (s *Store) ResetAttempt(ctx context.Context, attemptID int64, now int64) error {
	_, err := s.db.ExecContext(ctx, `
		UPDATE daily_attempts
		SET started_at = ?, resumed_at = ?, elapsed_ms = 0, last_sync_at = ?, moves = '', move_count = 0, undo_count = 0
		WHERE id = ? AND is_solved = 0`, now, now, now, attemptID)
	return err
}

// MarkSolved registra a resolução (somente se ainda não resolvida).
func (s *Store) MarkSolved(ctx context.Context, attemptID int64, moves string, moveCount, undoCount int, finishedAt, solveMs int64) error {
	res, err := s.db.ExecContext(ctx, `
		UPDATE daily_attempts
		SET moves = ?, move_count = ?, undo_count = ?, last_sync_at = ?, finished_at = ?, elapsed_ms = ?, resumed_at = 0, solve_time_ms = ?, is_solved = 1, steps_remaining = 0
		WHERE id = ? AND is_solved = 0`, moves, moveCount, undoCount, finishedAt, finishedAt, solveMs, solveMs, attemptID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) ListAttempts(ctx context.Context, date, mode string) ([]Attempt, error) {
	mode = normMode(mode)
	rows, err := s.db.QueryContext(ctx,
		`SELECT `+attemptCols+` FROM daily_attempts WHERE challenge_date = ? AND mode = ?
		 ORDER BY is_solved DESC, solve_time_ms ASC, move_count ASC, started_at ASC`, date, mode)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Attempt
	for rows.Next() {
		a, err := scanAttempt(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *a)
	}
	return out, rows.Err()
}

// ---------- Leaderboards ----------

func (s *Store) DailyLeaderboard(ctx context.Context, date, mode string, limit int) ([]LeaderboardEntry, error) {
	mode = normMode(mode)
	rows, err := s.db.QueryContext(ctx, `
		SELECT a.user_id, u.name, u.username, a.solve_time_ms, a.move_count
		FROM daily_attempts a JOIN users u ON u.telegram_id = a.user_id
		WHERE a.challenge_date = ? AND a.mode = ? AND a.is_solved = 1
		ORDER BY a.solve_time_ms ASC, a.move_count ASC, a.finished_at ASC
		LIMIT ?`, date, mode, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []LeaderboardEntry
	for rows.Next() {
		var e LeaderboardEntry
		if err := rows.Scan(&e.UserID, &e.Name, &e.Username, &e.SolveTimeMs, &e.MoveCount); err != nil {
			return nil, err
		}
		e.Rank = len(out) + 1
		out = append(out, e)
	}
	return out, rows.Err()
}

// DailyRank retorna a posição do usuário no dia (0 se não resolveu).
func (s *Store) DailyRank(ctx context.Context, userID int64, date, mode string) (int, error) {
	mode = normMode(mode)
	a, err := s.GetAttempt(ctx, userID, date, mode)
	if errors.Is(err, ErrNotFound) || (err == nil && !a.Solved) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	var better int
	err = s.db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM daily_attempts
		WHERE challenge_date = ? AND mode = ? AND is_solved = 1 AND (
			solve_time_ms < ? OR (solve_time_ms = ? AND move_count < ?) OR
			(solve_time_ms = ? AND move_count = ? AND finished_at < ?))`,
		date, mode, a.SolveTimeMs, a.SolveTimeMs, a.MoveCount, a.SolveTimeMs, a.MoveCount, a.FinishedAt).Scan(&better)
	return better + 1, err
}

// DailyStats retorna quantos jogadores iniciaram e resolveram no dia.
func (s *Store) DailyStats(ctx context.Context, date, mode string) (players, solved int, err error) {
	mode = normMode(mode)
	err = s.db.QueryRowContext(ctx, `
		SELECT COUNT(*), COALESCE(SUM(is_solved), 0) FROM daily_attempts WHERE challenge_date = ? AND mode = ?`, date, mode).
		Scan(&players, &solved)
	return
}

func (s *Store) GlobalLeaderboard(ctx context.Context, mode string, limit int) ([]LeaderboardEntry, error) {
	mode = normMode(mode)
	rows, err := s.db.QueryContext(ctx, `
		SELECT u.telegram_id, u.name, u.username, s.total_points, s.solved_count
		FROM user_stats s JOIN users u ON u.telegram_id = s.user_id
		WHERE s.mode = ? AND s.games_played > 0
		ORDER BY s.total_points DESC, s.solved_count DESC, s.best_time_ms ASC
		LIMIT ?`, mode, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []LeaderboardEntry
	for rows.Next() {
		var e LeaderboardEntry
		if err := rows.Scan(&e.UserID, &e.Name, &e.Username, &e.Points, &e.Solved); err != nil {
			return nil, err
		}
		e.Rank = len(out) + 1
		out = append(out, e)
	}
	return out, rows.Err()
}

// GlobalRank retorna a posição do usuário no rank geral (0 se ainda não pontuou).
func (s *Store) GlobalRank(ctx context.Context, userID int64, mode string) (int, error) {
	mode = normMode(mode)
	u, err := s.GetUserForMode(ctx, userID, mode)
	if errors.Is(err, ErrNotFound) || (err == nil && u.GamesPlayed == 0) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	var better int
	err = s.db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM user_stats WHERE mode = ? AND games_played > 0 AND total_points > ?`, mode, u.TotalPoints).Scan(&better)
	return better + 1, err
}

// CloseDay grava os resultados, acumula pontos no rank geral e fecha o desafio,
// tudo em uma transação. É idempotente: não faz nada se o dia já estiver fechado.
func (s *Store) CloseDay(ctx context.Context, date, mode string, results []AttemptResult, now int64) error {
	mode = normMode(mode)
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	res, err := tx.ExecContext(ctx,
		`UPDATE daily_challenges SET status = 'closed', closed_at = ? WHERE date = ? AND mode = ? AND status = 'open'`, now, date, mode)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil // já fechado por outra execução
	}

	for _, r := range results {
		if _, err := tx.ExecContext(ctx,
			`UPDATE daily_attempts SET steps_remaining = ?, points_awarded = ? WHERE id = ?`,
			r.StepsRemaining, r.Points, r.AttemptID); err != nil {
			return err
		}
		solvedInc := 0
		bestTime := int64(0)
		if r.Solved {
			solvedInc = 1
			bestTime = r.SolveTimeMs
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO user_stats (user_id, mode, total_points, games_played, solved_count, best_time_ms)
			VALUES (?, ?, ?, 1, ?, ?)
			ON CONFLICT(user_id, mode) DO UPDATE SET
				total_points = user_stats.total_points + excluded.total_points,
				games_played = user_stats.games_played + 1,
				solved_count = user_stats.solved_count + excluded.solved_count,
				best_time_ms = CASE
					WHEN excluded.best_time_ms = 0 THEN user_stats.best_time_ms
					WHEN user_stats.best_time_ms = 0 OR excluded.best_time_ms < user_stats.best_time_ms THEN excluded.best_time_ms
					ELSE user_stats.best_time_ms
				END`,
			r.UserID, mode, r.Points, solvedInc, bestTime); err != nil {
			return err
		}
		if mode == "3x3" {
			bestExpr := "best_time_ms"
			args := []any{r.Points}
			if r.Solved {
				bestExpr = "CASE WHEN best_time_ms = 0 OR ? < best_time_ms THEN ? ELSE best_time_ms END"
			}
			q := strings.Replace(`UPDATE users SET total_points = total_points + ?, games_played = games_played + 1,
				solved_count = solved_count + ?, best_time_ms = BEST WHERE telegram_id = ?`, "BEST", bestExpr, 1)
			args = append(args, solvedInc)
			if r.Solved {
				args = append(args, r.SolveTimeMs, r.SolveTimeMs)
			}
			args = append(args, r.UserID)
			if _, err := tx.ExecContext(ctx, q, args...); err != nil {
				return err
			}
		}
	}
	return tx.Commit()
}
