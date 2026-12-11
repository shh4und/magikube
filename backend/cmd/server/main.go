package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
	_ "time/tzdata" // embute a base de fusos (imagens mínimas não têm /usr/share/zoneinfo)

	"magic-cube/internal/auth"
	"magic-cube/internal/config"
	"magic-cube/internal/cube"
	"magic-cube/internal/game"
	"magic-cube/internal/httpapi"
	"magic-cube/internal/storage"
)

func main() {
	if err := run(); err != nil {
		slog.Error("falha fatal", "error", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	level := slog.LevelInfo
	_ = level.UnmarshalText([]byte(cfg.LogLevel))
	log := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: level}))
	slog.SetDefault(log)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	t0 := time.Now()
	cube.Init()
	log.Info("tabelas do solver prontas", "took", time.Since(t0).Round(time.Millisecond))

	store, err := storage.Open(ctx, cfg.DBPath)
	if err != nil {
		return err
	}
	defer store.Close()

	svc := game.NewService(store, game.Options{
		Location:      cfg.Location,
		ResetInterval: cfg.ResetInterval,
		ScrambleSeed:  []byte(cfg.ScrambleSeed),
		SolverBudget:  cfg.SolverBudget,
		MinMsPerMove:  cfg.MinMsPerMove,
		Logger:        log,
	})

	schedDone := make(chan struct{})
	go func() {
		defer close(schedDone)
		svc.RunScheduler(ctx, 30*time.Second)
	}()

	api := httpapi.New(svc, auth.NewValidator(cfg.BotToken, cfg.InitDataTTL), cfg.StaticDir, cfg.DevMode, log)
	srv := &http.Server{
		Addr:         cfg.ListenAddr,
		Handler:      api.Handler(),
		ReadTimeout:  httpapi.ReadTimeout,
		WriteTimeout: httpapi.WriteTimeout,
		IdleTimeout:  httpapi.IdleTimeout,
	}

	errCh := make(chan error, 1)
	go func() {
		tls := cfg.TLSCertFile != "" && cfg.TLSKeyFile != ""
		log.Info("servidor iniciado", "addr", cfg.ListenAddr, "tls", tls, "dev", cfg.DevMode, "tz", cfg.Location.String())
		var err error
		if tls {
			err = srv.ListenAndServeTLS(cfg.TLSCertFile, cfg.TLSKeyFile)
		} else {
			err = srv.ListenAndServe()
		}
		if !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	select {
	case <-ctx.Done():
	case err := <-errCh:
		if err != nil {
			stop()
			<-schedDone
			return err
		}
	}

	log.Info("encerrando...")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
	<-schedDone
	return nil
}
