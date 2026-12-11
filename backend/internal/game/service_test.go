package game

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"magic-cube/internal/cube"
	"magic-cube/internal/storage"
)

func newTestService(t *testing.T) (*Service, *time.Time) {
	t.Helper()
	ctx := context.Background()
	store, err := storage.Open(ctx, filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	loc, _ := time.LoadLocation("America/Sao_Paulo")
	svc := NewService(store, Options{
		Location:     loc,
		ScrambleSeed: []byte("test"),
		SolverBudget: 200 * time.Millisecond,
		MinMsPerMove: 80,
	})
	clock := time.Date(2026, 12, 11, 15, 0, 0, 0, loc)
	svc.now = func() time.Time { return clock }
	return svc, &clock
}

func TestDailyFlow(t *testing.T) {
	ctx := context.Background()
	svc, clock := newTestService(t)
	alice := Player{ID: 1, Name: "Alice"}
	bob := Player{ID: 2, Name: "Bob"}
	carol := Player{ID: 3, Name: "Carol"}

	v, err := svc.GetDaily(ctx, alice)
	if err != nil {
		t.Fatal(err)
	}
	if v.Scramble != nil || v.Attempt != nil {
		t.Fatal("embaralhamento não deve ser revelado antes de iniciar")
	}
	date := v.Date

	// Enviar sem iniciar.
	if _, err := svc.Submit(ctx, alice, date, nil); !errors.Is(err, ErrNotStarted) {
		t.Fatalf("esperava ErrNotStarted, got %v", err)
	}

	for _, p := range []Player{alice, bob, carol} {
		if _, err := svc.Start(ctx, p); err != nil {
			t.Fatal(err)
		}
	}
	v, _ = svc.GetDaily(ctx, alice)
	scramble, err := cube.ParseMoves(v.Scramble)
	if err != nil || len(scramble) < 16 {
		t.Fatalf("scramble inválido: %v %v", v.Scramble, err)
	}
	solution := cube.MovesToStrings(cube.InvertAlg(scramble))

	// Resolução instantânea demais é rejeitada.
	*clock = clock.Add(100 * time.Millisecond)
	if _, err := svc.Submit(ctx, alice, date, solution); !errors.Is(err, ErrTooFast) {
		t.Fatalf("esperava ErrTooFast, got %v", err)
	}

	// Movimentos que não resolvem.
	*clock = clock.Add(30 * time.Second)
	if _, err := svc.Submit(ctx, alice, date, []string{"R", "U"}); !errors.Is(err, ErrNotSolved) {
		t.Fatalf("esperava ErrNotSolved, got %v", err)
	}
	if _, err := svc.Submit(ctx, alice, date, []string{"X"}); !errors.Is(err, ErrInvalidMoves) {
		t.Fatalf("esperava ErrInvalidMoves, got %v", err)
	}

	// Bob resolve primeiro (adicionando um R R' redundante), Alice depois.
	bobMoves := append([]string{"R", "R'"}, solution...)
	res, err := svc.Submit(ctx, bob, date, bobMoves)
	if err != nil || res.DailyRank != 1 {
		t.Fatalf("bob: %+v %v", res, err)
	}
	*clock = clock.Add(10 * time.Second)
	res, err = svc.Submit(ctx, alice, date, solution)
	if err != nil || res.DailyRank != 2 {
		t.Fatalf("alice: %+v %v", res, err)
	}

	// Carol só desfaz metade do embaralhamento.
	half := solution[:len(solution)/2]
	if err := svc.Sync(ctx, carol, date, half); err != nil {
		t.Fatal(err)
	}

	board, err := svc.DailyLeaderboard(ctx, carol, 10)
	if err != nil || len(board.Entries) != 2 || board.Entries[0].UserID != bob.ID || board.MyRank != 0 {
		t.Fatalf("leaderboard diário inesperado: %+v %v", board, err)
	}

	// Vira o dia: dentro da tolerância, ainda não fecha.
	*clock = time.Date(2026, 12, 12, 0, 0, 10, 0, clock.Location())
	if err := svc.Tick(ctx); err != nil {
		t.Fatal(err)
	}
	if ch, _ := svc.store.GetChallenge(ctx, date); ch.Status != "open" {
		t.Fatal("dia anterior não deveria fechar dentro da tolerância")
	}
	*clock = clock.Add(2 * time.Minute)
	if err := svc.Tick(ctx); err != nil {
		t.Fatal(err)
	}
	if ch, _ := svc.store.GetChallenge(ctx, date); ch.Status != "closed" {
		t.Fatal("dia anterior deveria estar fechado")
	}
	if err := svc.Sync(ctx, carol, date, solution); !errors.Is(err, ErrDayClosed) {
		t.Fatalf("esperava ErrDayClosed, got %v", err)
	}

	global, err := svc.GlobalLeaderboard(ctx, carol, 10)
	if err != nil || len(global.Entries) != 3 {
		t.Fatalf("rank global: %+v %v", global, err)
	}
	if global.Entries[0].UserID != bob.ID || global.Entries[0].Points != int64(SolvedPoints(1)) {
		t.Fatalf("bob deveria liderar: %+v", global.Entries)
	}
	if global.Entries[1].UserID != alice.ID || global.Entries[1].Points != int64(SolvedPoints(2)) {
		t.Fatalf("alice deveria ser 2ª: %+v", global.Entries)
	}
	carolEntry := global.Entries[2]
	if carolEntry.UserID != carol.ID || carolEntry.Points <= 0 || carolEntry.Points >= 500 {
		t.Fatalf("carol deveria ter pontos parciais: %+v", carolEntry)
	}
	a, _ := svc.store.GetAttempt(ctx, carol.ID, date)
	t.Logf("carol: faltavam %d passos (de %d) => %d pontos", a.StepsRemaining, len(scramble), a.PointsAwarded)

	// Fechar de novo é idempotente.
	if err := svc.Tick(ctx); err != nil {
		t.Fatal(err)
	}
	u, _ := svc.store.GetUser(ctx, bob.ID)
	if u.TotalPoints != int64(SolvedPoints(1)) || u.GamesPlayed != 1 {
		t.Fatalf("pontos duplicados: %+v", u)
	}

	// Novo dia com novo embaralhamento.
	v2, _ := svc.Start(ctx, alice)
	if v2.Date == date || strings.Join(v2.Scramble, " ") == strings.Join(v.Scramble, " ") {
		t.Fatal("novo dia deveria ter novo desafio")
	}
}

func TestTwoHourReset(t *testing.T) {
	ctx := context.Background()
	store, err := storage.Open(ctx, filepath.Join(t.TempDir(), "2h.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	loc, _ := time.LoadLocation("America/Sao_Paulo")
	svc := NewService(store, Options{
		Location:      loc,
		ResetInterval: 2 * time.Hour,
		ScrambleSeed:  []byte("test-2h"),
		SolverBudget:  200 * time.Millisecond,
	})
	clock := time.Date(2026, 12, 11, 15, 30, 0, 0, loc)
	svc.now = func() time.Time { return clock }

	if got := svc.Today(); got != "2026-12-11T14:00" {
		t.Fatalf("esperava 2026-12-11T14:00, got %s", got)
	}
	if nr := svc.NextReset(); nr.Hour() != 16 || nr.Minute() != 0 {
		t.Fatalf("próximo reset deveria ser 16:00, got %v", nr)
	}
	if err := svc.Tick(ctx); err != nil {
		t.Fatal(err)
	}

	// Passa para a rodada das 16:00 (após tolerância de 1 min).
	clock = time.Date(2026, 12, 11, 16, 2, 0, 0, loc)
	if err := svc.Tick(ctx); err != nil {
		t.Fatal(err)
	}
	if ch, _ := svc.store.GetChallenge(ctx, "2026-12-11T14:00"); ch.Status != "closed" {
		t.Fatal("rodada 14:00 deveria estar fechada")
	}
	if got := svc.Today(); got != "2026-12-11T16:00" {
		t.Fatalf("esperava 2026-12-11T16:00, got %s", got)
	}
}

func TestPoints(t *testing.T) {
	if SolvedPoints(1) != 1500 || SolvedPoints(10) != 1050 || SolvedPoints(50) != 1000 {
		t.Fatal("SolvedPoints")
	}
	if PartialPoints(20, 20) != 0 || PartialPoints(20, 0) != 500 || PartialPoints(20, 10) != 250 || PartialPoints(20, 25) != 0 {
		t.Fatal("PartialPoints")
	}
}

func TestPauseResumeReset(t *testing.T) {
	ctx := context.Background()
	svc, clock := newTestService(t)
	alice := Player{ID: 10, Name: "Alice"}

	v, err := svc.Start(ctx, alice)
	if err != nil {
		t.Fatal(err)
	}
	date := v.Date
	scramble, _ := cube.ParseMoves(v.Scramble)
	solution := cube.MovesToStrings(cube.InvertAlg(scramble))

	// Joga 10 segundos com metade dos movimentos e pausa.
	*clock = clock.Add(10 * time.Second)
	half := solution[:len(solution)/2]
	if err := svc.Pause(ctx, alice, date, half); err != nil {
		t.Fatal(err)
	}

	// Passam 5 minutos fora do app: o tempo não pode correr enquanto pausado.
	*clock = clock.Add(5 * time.Minute)
	v, err = svc.GetDaily(ctx, alice)
	if err != nil {
		t.Fatal(err)
	}
	if !v.Attempt.Paused || v.Attempt.ElapsedMs != 10_000 || len(v.Attempt.Moves) != len(half) {
		t.Fatalf("estado pausado inesperado: %+v", v.Attempt)
	}

	// Retoma e resolve em +5 segundos: tempo total deve ser 15s (não 5m15s).
	v, err = svc.Resume(ctx, alice, date)
	if err != nil || v.Attempt.Paused {
		t.Fatalf("esperava retomada ativa: %+v %v", v.Attempt, err)
	}
	*clock = clock.Add(5 * time.Second)
	res, err := svc.Submit(ctx, alice, date, solution)
	if err != nil {
		t.Fatal(err)
	}
	if res.SolveTimeMs != 15_000 {
		t.Fatalf("esperava 15000ms, got %d", res.SolveTimeMs)
	}

	// Testa reset total com outro jogador.
	bob := Player{ID: 11, Name: "Bob"}
	if _, err := svc.Start(ctx, bob); err != nil {
		t.Fatal(err)
	}
	*clock = clock.Add(20 * time.Second)
	if err := svc.Pause(ctx, bob, date, half); err != nil {
		t.Fatal(err)
	}
	v, err = svc.Reset(ctx, bob, date)
	if err != nil {
		t.Fatal(err)
	}
	if v.Attempt.Paused || v.Attempt.ElapsedMs != 0 || len(v.Attempt.Moves) != 0 {
		t.Fatalf("reset não zerou tentativa: %+v", v.Attempt)
	}
}
