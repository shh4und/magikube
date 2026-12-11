// Package config carrega a configuração do servidor a partir de variáveis de ambiente.
package config

import (
	"errors"
	"os"
	"strconv"
	"time"
)

type Config struct {
	BotToken      string         // BOT_TK (mesmo token do bot principal)
	ListenAddr    string         // LISTEN_ADDR (padrão :8080)
	TLSCertFile   string         // TLS_CERT_FILE (opcional: serve HTTPS direto)
	TLSKeyFile    string         // TLS_KEY_FILE
	DBPath        string         // DB_PATH
	StaticDir     string         // STATIC_DIR (build do frontend)
	Location      *time.Location // GAME_TZ (padrão America/Sao_Paulo)
	ResetInterval time.Duration  // RESET_INTERVAL (padrão 2h; use 24h para diário)
	ScrambleSeed  string         // SCRAMBLE_SECRET (segredo para seed do embaralhamento)
	InitDataTTL   time.Duration  // INITDATA_MAX_AGE (padrão 24h)
	SolverBudget  time.Duration  // SOLVER_BUDGET (tempo por estimativa no fechamento)
	MinMsPerMove  int            // MIN_MS_PER_MOVE (anti-bot, padrão 80)
	DevMode       bool           // DEV_MODE (aceita header X-Dev-User sem Telegram)
	LogLevel      string         // LOG_LEVEL
}

func Load() (*Config, error) {
	tzName := env("GAME_TZ", "America/Sao_Paulo")
	loc, err := time.LoadLocation(tzName)
	if err != nil {
		return nil, err
	}
	cfg := &Config{
		BotToken:      os.Getenv("BOT_TK"),
		ListenAddr:    env("LISTEN_ADDR", ":8080"),
		TLSCertFile:   os.Getenv("TLS_CERT_FILE"),
		TLSKeyFile:    os.Getenv("TLS_KEY_FILE"),
		DBPath:        env("DB_PATH", "data/magic-cube.db"),
		StaticDir:     env("STATIC_DIR", "../frontend/dist"),
		Location:      loc,
		ResetInterval: envDuration("RESET_INTERVAL", 2*time.Hour),
		ScrambleSeed:  os.Getenv("SCRAMBLE_SECRET"),
		InitDataTTL:   envDuration("INITDATA_MAX_AGE", 24*time.Hour),
		SolverBudget:  envDuration("SOLVER_BUDGET", 500*time.Millisecond),
		MinMsPerMove:  envInt("MIN_MS_PER_MOVE", 80),
		DevMode:       os.Getenv("DEV_MODE") == "true",
		LogLevel:      env("LOG_LEVEL", "info"),
	}
	if cfg.BotToken == "" && !cfg.DevMode {
		return nil, errors.New("BOT_TK é obrigatório (ou DEV_MODE=true para desenvolvimento)")
	}
	if cfg.ScrambleSeed == "" {
		// Sem segredo explícito, deriva do token: continua imprevisível para clientes.
		cfg.ScrambleSeed = "seed:" + cfg.BotToken
	}
	return cfg, nil
}

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func envDuration(key string, def time.Duration) time.Duration {
	if d, err := time.ParseDuration(os.Getenv(key)); err == nil {
		return d
	}
	return def
}

func envInt(key string, def int) int {
	if n, err := strconv.Atoi(os.Getenv(key)); err == nil {
		return n
	}
	return def
}
