// Package game contém as regras do desafio diário: início, sincronização,
// validação da resolução, pontuação e fechamento do dia.
package game

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"strings"
	"sync"
	"time"

	"magic-cube/internal/cube"
	"magic-cube/internal/storage"
)

var (
	ErrDayClosed    = errors.New("o desafio deste dia já foi encerrado")
	ErrNotStarted   = errors.New("tentativa ainda não iniciada")
	ErrInvalidMoves = errors.New("movimentos inválidos")
	ErrNotSolved    = errors.New("o cubo não está resolvido")
	ErrTooFast      = errors.New("resolução rápida demais para ser válida")
)

// MaxMoves limita o tamanho da lista de movimentos aceita por tentativa.
const MaxMoves = 5000

type Player struct {
	ID       int64
	Name     string
	Username string
}

type Options struct {
	Location      *time.Location
	ResetInterval time.Duration // padrão 24h; ex: 2h para rodadas de 2 em 2 horas
	ScrambleSeed  []byte
	SolverBudget  time.Duration
	MinMsPerMove  int
	Logger        *slog.Logger
}

type Service struct {
	store *storage.Store
	opt   Options
	now   func() time.Time
	genMu sync.Mutex
}

func NewService(store *storage.Store, opt Options) *Service {
	if opt.Logger == nil {
		opt.Logger = slog.Default()
	}
	if opt.ResetInterval <= 0 {
		opt.ResetInterval = 24 * time.Hour
	}
	return &Service{store: store, opt: opt, now: time.Now}
}

// ---------- Datas / Rodadas ----------

// ResetGrace é a tolerância após a virada de rodada em que envios da rodada
// anterior ainda são aceitos (latência de rede); o fechamento espera esse prazo.
const ResetGrace = time.Minute

func (s *Service) formatSlot(t time.Time) string {
	if s.opt.ResetInterval >= 24*time.Hour {
		return t.Format(time.DateOnly)
	}
	return t.Format("2006-01-02T15:04")
}

func (s *Service) slotStart(t time.Time) time.Time {
	n := t.In(s.opt.Location)
	midnight := time.Date(n.Year(), n.Month(), n.Day(), 0, 0, 0, 0, s.opt.Location)
	if s.opt.ResetInterval >= 24*time.Hour {
		return midnight
	}
	elapsed := n.Sub(midnight)
	idx := int(elapsed / s.opt.ResetInterval)
	return midnight.Add(time.Duration(idx) * s.opt.ResetInterval)
}

// Today retorna a chave da rodada corrente (YYYY-MM-DD se >=24h, ou YYYY-MM-DDTHH:MM).
func (s *Service) Today() string {
	return s.formatSlot(s.slotStart(s.now()))
}

// acceptingDates retorna a rodada atual e, se dentro da tolerância, a rodada anterior.
func (s *Service) acceptingDates() (current, graceDate string) {
	n := s.now().In(s.opt.Location)
	start := s.slotStart(n)
	current = s.formatSlot(start)
	if n.Sub(start) < ResetGrace {
		graceDate = s.formatSlot(start.Add(-s.opt.ResetInterval))
	}
	return current, graceDate
}

// NextReset retorna o instante da próxima virada de rodada no fuso do jogo.
func (s *Service) NextReset() time.Time {
	return s.slotStart(s.now()).Add(s.opt.ResetInterval)
}

// ---------- Desafio ----------

// EnsureChallenge garante que o desafio da data exista, gerando o embaralhamento se necessário.
func (s *Service) EnsureChallenge(ctx context.Context, date string) (*storage.Challenge, error) {
	c, err := s.store.GetChallenge(ctx, date)
	if err == nil {
		return c, nil
	}
	if !errors.Is(err, storage.ErrNotFound) {
		return nil, err
	}
	s.genMu.Lock()
	defer s.genMu.Unlock()
	if c, err := s.store.GetChallenge(ctx, date); err == nil {
		return c, nil
	}
	rng := cube.DailyRNG(s.opt.ScrambleSeed, date)
	scramble, err := cube.GenerateScramble(rng, s.opt.SolverBudget)
	if err != nil {
		return nil, fmt.Errorf("gerar embaralhamento: %w", err)
	}
	if err := s.store.CreateChallenge(ctx, date, cube.FormatAlg(scramble)); err != nil {
		return nil, err
	}
	s.opt.Logger.Info("desafio diário criado", "date", date, "moves", len(scramble))
	return s.store.GetChallenge(ctx, date)
}

// ---------- Visões para a API ----------

type AttemptView struct {
	StartedAt   int64    `json:"started_at"`
	ElapsedMs   int64    `json:"elapsed_ms"`
	ResumedAt   int64    `json:"resumed_at"`
	Paused      bool     `json:"paused"`
	Moves       []string `json:"moves"`
	Solved      bool     `json:"solved"`
	SolveTimeMs int64    `json:"solve_time_ms,omitempty"`
	MoveCount   int      `json:"move_count"`
}

type DailyView struct {
	Date        string       `json:"date"`
	ServerNow   int64        `json:"server_now"`
	EndsAt      int64        `json:"ends_at"`
	Scramble    []string     `json:"scramble,omitempty"` // só é revelado após iniciar
	Attempt     *AttemptView `json:"attempt"`
	Players     int          `json:"players"`
	SolvedCount int          `json:"solved_count"`
	DailyRank   int          `json:"daily_rank"`
	GlobalRank  int          `json:"global_rank"`
	TotalPoints int64        `json:"total_points"`
}

func (s *Service) buildView(ctx context.Context, p Player, ch *storage.Challenge) (*DailyView, error) {
	v := &DailyView{
		Date:      ch.Date,
		ServerNow: s.now().UnixMilli(),
		EndsAt:    s.NextReset().UnixMilli(),
	}
	a, err := s.store.GetAttempt(ctx, p.ID, ch.Date)
	switch {
	case err == nil:
		v.Scramble = strings.Fields(ch.Scramble)
		v.Attempt = &AttemptView{
			StartedAt:   a.StartedAt,
			ElapsedMs:   a.ElapsedMs,
			ResumedAt:   a.ResumedAt,
			Paused:      !a.Solved && a.ResumedAt == 0,
			Moves:       strings.Fields(a.Moves),
			Solved:      a.Solved,
			SolveTimeMs: a.SolveTimeMs,
			MoveCount:   a.MoveCount,
		}
		if v.Attempt.Moves == nil {
			v.Attempt.Moves = []string{}
		}
	case !errors.Is(err, storage.ErrNotFound):
		return nil, err
	}
	if v.Players, v.SolvedCount, err = s.store.DailyStats(ctx, ch.Date); err != nil {
		return nil, err
	}
	if v.DailyRank, err = s.store.DailyRank(ctx, p.ID, ch.Date); err != nil {
		return nil, err
	}
	if v.GlobalRank, err = s.store.GlobalRank(ctx, p.ID); err != nil {
		return nil, err
	}
	if u, err := s.store.GetUser(ctx, p.ID); err == nil {
		v.TotalPoints = u.TotalPoints
	}
	return v, nil
}

func (s *Service) touchPlayer(ctx context.Context, p Player) error {
	return s.store.UpsertUser(ctx, p.ID, p.Name, p.Username, s.now().UnixMilli())
}

// GetDaily retorna o estado do desafio de hoje para o jogador.
func (s *Service) GetDaily(ctx context.Context, p Player) (*DailyView, error) {
	if err := s.touchPlayer(ctx, p); err != nil {
		return nil, err
	}
	ch, err := s.EnsureChallenge(ctx, s.Today())
	if err != nil {
		return nil, err
	}
	return s.buildView(ctx, p, ch)
}

// Start inicia (ou retoma) a tentativa do dia; o cronômetro conta a partir daqui.
func (s *Service) Start(ctx context.Context, p Player) (*DailyView, error) {
	if err := s.touchPlayer(ctx, p); err != nil {
		return nil, err
	}
	ch, err := s.EnsureChallenge(ctx, s.Today())
	if err != nil {
		return nil, err
	}
	if _, err := s.store.CreateAttempt(ctx, p.ID, ch.Date, s.now().UnixMilli()); err != nil {
		return nil, err
	}
	return s.buildView(ctx, p, ch)
}

// openAttempt valida que o dia ainda está aberto e retorna desafio + tentativa.
func (s *Service) openAttempt(ctx context.Context, p Player, date string) (*storage.Challenge, *storage.Attempt, error) {
	ch, err := s.store.GetChallenge(ctx, date)
	if errors.Is(err, storage.ErrNotFound) {
		return nil, nil, ErrDayClosed
	}
	if err != nil {
		return nil, nil, err
	}
	today, graceDate := s.acceptingDates()
	if ch.Status != "open" || (date != today && date != graceDate) {
		return nil, nil, ErrDayClosed
	}
	a, err := s.store.GetAttempt(ctx, p.ID, date)
	if errors.Is(err, storage.ErrNotFound) {
		return nil, nil, ErrNotStarted
	}
	return ch, a, err
}

func parseMoves(list []string) ([]cube.Move, error) {
	if len(list) > MaxMoves {
		return nil, ErrInvalidMoves
	}
	moves, err := cube.ParseMoves(list)
	if err != nil {
		return nil, ErrInvalidMoves
	}
	return moves, nil
}

// Sync salva o progresso parcial (usado para a pontuação estimada do fim do dia).
func (s *Service) Sync(ctx context.Context, p Player, date string, list []string) error {
	_, a, err := s.openAttempt(ctx, p, date)
	if err != nil {
		return err
	}
	if a.Solved {
		return nil
	}
	moves, err := parseMoves(list)
	if err != nil {
		return err
	}
	return s.store.SaveProgress(ctx, a.ID, cube.FormatAlg(moves), len(moves), s.now().UnixMilli())
}

// Pause salva o progresso atual e congela o cronômetro ao sair da sessão.
func (s *Service) Pause(ctx context.Context, p Player, date string, list []string) error {
	_, a, err := s.openAttempt(ctx, p, date)
	if err != nil {
		return err
	}
	if a.Solved {
		return nil
	}
	moves, err := parseMoves(list)
	if err != nil {
		return err
	}
	return s.store.PauseAttempt(ctx, a.ID, cube.FormatAlg(moves), len(moves), s.now().UnixMilli())
}

// Resume retoma uma tentativa pausada a partir de onde o jogador parou.
func (s *Service) Resume(ctx context.Context, p Player, date string) (*DailyView, error) {
	ch, a, err := s.openAttempt(ctx, p, date)
	if err != nil {
		return nil, err
	}
	if !a.Solved {
		if err := s.store.ResumeAttempt(ctx, a.ID, s.now().UnixMilli()); err != nil {
			return nil, err
		}
	}
	return s.buildView(ctx, p, ch)
}

// Reset reinicia do zero a tentativa do dia (apaga movimentos e zera o cronômetro).
func (s *Service) Reset(ctx context.Context, p Player, date string) (*DailyView, error) {
	ch, a, err := s.openAttempt(ctx, p, date)
	if err != nil {
		return nil, err
	}
	if !a.Solved {
		if err := s.store.ResetAttempt(ctx, a.ID, s.now().UnixMilli()); err != nil {
			return nil, err
		}
	}
	return s.buildView(ctx, p, ch)
}

type SubmitResult struct {
	SolveTimeMs int64 `json:"solve_time_ms"`
	MoveCount   int   `json:"move_count"`
	DailyRank   int   `json:"daily_rank"`
}

// Submit valida no servidor que scramble + movimentos resolvem o cubo e registra o tempo.
func (s *Service) Submit(ctx context.Context, p Player, date string, list []string) (*SubmitResult, error) {
	ch, a, err := s.openAttempt(ctx, p, date)
	if err != nil {
		return nil, err
	}
	if a.Solved {
		rank, err := s.store.DailyRank(ctx, p.ID, date)
		return &SubmitResult{SolveTimeMs: a.SolveTimeMs, MoveCount: a.MoveCount, DailyRank: rank}, err
	}
	moves, err := parseMoves(list)
	if err != nil {
		return nil, err
	}
	scramble, err := cube.ParseAlg(ch.Scramble)
	if err != nil {
		return nil, err
	}
	now := s.now().UnixMilli()
	alg := cube.FormatAlg(moves)

	if !cube.Solved().ApplyAll(scramble).ApplyAll(moves).IsSolved() {
		_ = s.store.SaveProgress(ctx, a.ID, alg, len(moves), now)
		return nil, ErrNotSolved
	}
	solveMs := a.ElapsedMs
	if a.ResumedAt > 0 && now > a.ResumedAt {
		solveMs += now - a.ResumedAt
	}
	if solveMs < int64(len(moves)*s.opt.MinMsPerMove) {
		s.opt.Logger.Warn("resolução suspeita rejeitada", "user", p.ID, "ms", solveMs, "moves", len(moves))
		return nil, ErrTooFast
	}
	if err := s.store.MarkSolved(ctx, a.ID, alg, len(moves), now, solveMs); err != nil {
		return nil, err
	}
	rank, err := s.store.DailyRank(ctx, p.ID, date)
	if err != nil {
		return nil, err
	}
	s.opt.Logger.Info("cubo resolvido", "user", p.ID, "date", date, "ms", solveMs, "moves", len(moves), "rank", rank)
	return &SubmitResult{SolveTimeMs: solveMs, MoveCount: len(moves), DailyRank: rank}, nil
}

// ---------- Leaderboards ----------

type Leaderboard struct {
	Date    string                     `json:"date,omitempty"`
	Entries []storage.LeaderboardEntry `json:"entries"`
	MyRank  int                        `json:"my_rank"`
}

func (s *Service) DailyLeaderboard(ctx context.Context, p Player, limit int) (*Leaderboard, error) {
	date := s.Today()
	entries, err := s.store.DailyLeaderboard(ctx, date, limit)
	if err != nil {
		return nil, err
	}
	rank, err := s.store.DailyRank(ctx, p.ID, date)
	return &Leaderboard{Date: date, Entries: nonNil(entries), MyRank: rank}, err
}

func (s *Service) GlobalLeaderboard(ctx context.Context, p Player, limit int) (*Leaderboard, error) {
	entries, err := s.store.GlobalLeaderboard(ctx, limit)
	if err != nil {
		return nil, err
	}
	rank, err := s.store.GlobalRank(ctx, p.ID)
	return &Leaderboard{Entries: nonNil(entries), MyRank: rank}, err
}

func nonNil(e []storage.LeaderboardEntry) []storage.LeaderboardEntry {
	if e == nil {
		return []storage.LeaderboardEntry{}
	}
	return e
}

// ---------- Pontuação ----------

// SolvedPoints: 1000 pontos por resolver + bônus decrescente para o top 10.
func SolvedPoints(rank int) int {
	bonus := 500 - (rank-1)*50
	if bonus < 0 {
		bonus = 0
	}
	return 1000 + bonus
}

// PartialPoints: até 500 pontos proporcionais ao quanto o jogador se aproximou
// da solução, comparando a distância estimada final com a distância inicial.
func PartialPoints(initialDist, remaining int) int {
	if initialDist <= 0 {
		return 0
	}
	progress := float64(initialDist-remaining) / float64(initialDist)
	progress = math.Max(0, math.Min(1, progress))
	return int(math.Round(500 * progress))
}

// ---------- Fechamento ----------

// CloseDay consolida o dia: calcula passos restantes de quem não terminou,
// distribui pontos e acumula no rank geral.
func (s *Service) CloseDay(ctx context.Context, ch storage.Challenge) error {
	attempts, err := s.store.ListAttempts(ctx, ch.Date)
	if err != nil {
		return err
	}
	scramble, err := cube.ParseAlg(ch.Scramble)
	if err != nil {
		return err
	}
	initialDist := len(scramble)
	start := cube.Solved().ApplyAll(scramble)

	results := make([]storage.AttemptResult, 0, len(attempts))
	solvedRank := 0
	for _, a := range attempts {
		r := storage.AttemptResult{AttemptID: a.ID, UserID: a.UserID}
		if a.Solved {
			solvedRank++
			r.Solved = true
			r.SolveTimeMs = a.SolveTimeMs
			r.Points = SolvedPoints(solvedRank)
		} else {
			moves, err := cube.ParseAlg(a.Moves)
			if err != nil {
				moves = nil
			}
			state := start.ApplyAll(moves)
			if state.IsSolved() {
				// Resolveu mas não chegou a enviar (ex.: fechou o app): conta como progresso total.
				r.StepsRemaining = 0
			} else if d, err := cube.Distance(state, s.opt.SolverBudget); err == nil {
				r.StepsRemaining = d
			} else {
				r.StepsRemaining = initialDist
			}
			r.Points = PartialPoints(initialDist, r.StepsRemaining)
		}
		results = append(results, r)
	}
	if err := s.store.CloseDay(ctx, ch.Date, results, s.now().UnixMilli()); err != nil {
		return err
	}
	s.opt.Logger.Info("dia encerrado", "date", ch.Date, "attempts", len(attempts), "solved", solvedRank)
	return nil
}

// Tick fecha dias pendentes e garante o desafio de hoje. Seguro para repetir.
func (s *Service) Tick(ctx context.Context) error {
	today, graceDate := s.acceptingDates()
	closeBefore := today
	if graceDate != "" {
		closeBefore = graceDate // ainda dentro da tolerância: não fecha ontem
	}
	pending, err := s.store.OpenChallengesBefore(ctx, closeBefore)
	if err != nil {
		return err
	}
	for _, ch := range pending {
		if err := s.CloseDay(ctx, ch); err != nil {
			return fmt.Errorf("fechar %s: %w", ch.Date, err)
		}
	}
	_, err = s.EnsureChallenge(ctx, today)
	return err
}

// RunScheduler executa Tick periodicamente até o contexto ser cancelado.
func (s *Service) RunScheduler(ctx context.Context, interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		if err := s.Tick(ctx); err != nil && ctx.Err() == nil {
			s.opt.Logger.Error("falha no agendador diário", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
