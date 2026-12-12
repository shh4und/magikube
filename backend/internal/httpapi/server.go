// Package httpapi expõe a API REST do jogo e serve o frontend estático.
package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"magic-cube/internal/auth"
	"magic-cube/internal/game"
)

type ctxKey struct{}

type Server struct {
	game      *game.Service
	validator *auth.Validator
	devMode   bool
	staticDir string
	log       *slog.Logger
}

func New(g *game.Service, v *auth.Validator, staticDir string, devMode bool, log *slog.Logger) *Server {
	return &Server{game: g, validator: v, devMode: devMode, staticDir: staticDir, log: log}
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Write([]byte("ok"))
	})

	api := http.NewServeMux()
	api.HandleFunc("GET /api/daily", s.handleDaily)
	api.HandleFunc("POST /api/daily/start", s.handleStart)
	api.HandleFunc("POST /api/daily/sync", s.handleSync)
	api.HandleFunc("POST /api/daily/pause", s.handlePause)
	api.HandleFunc("POST /api/daily/resume", s.handleResume)
	api.HandleFunc("POST /api/daily/reset", s.handleReset)
	api.HandleFunc("POST /api/daily/submit", s.handleSubmit)
	api.HandleFunc("GET /api/leaderboard/daily", s.handleDailyBoard)
	api.HandleFunc("GET /api/leaderboard/global", s.handleGlobalBoard)
	mux.Handle("/api/", s.withAuth(api))

	mux.Handle("/", s.staticHandler())
	return s.recoverer(securityHeaders(mux))
}

// ---------- Middlewares ----------

func (s *Server) withAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var p game.Player
		authz := r.Header.Get("Authorization")
		switch {
		case strings.HasPrefix(authz, "tma "):
			u, err := s.validator.Validate(strings.TrimPrefix(authz, "tma "))
			if err != nil {
				writeError(w, http.StatusUnauthorized, err.Error())
				return
			}
			p = game.Player{ID: u.ID, Name: u.DisplayName(), Username: u.Username}
		case s.devMode && r.Header.Get("X-Dev-User") != "":
			id, err := strconv.ParseInt(r.Header.Get("X-Dev-User"), 10, 64)
			if err != nil || id == 0 {
				writeError(w, http.StatusUnauthorized, "X-Dev-User inválido")
				return
			}
			p = game.Player{ID: id, Name: "Dev " + strconv.FormatInt(id, 10)}
		default:
			writeError(w, http.StatusUnauthorized, "autenticação do Telegram ausente")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 128<<10)
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, p)))
	})
}

func player(r *http.Request) game.Player {
	return r.Context().Value(ctxKey{}).(game.Player)
}

func (s *Server) recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				s.log.Error("panic no handler", "panic", rec, "path", r.URL.Path)
				writeError(w, http.StatusInternalServerError, "erro interno")
			}
		}()
		next.ServeHTTP(w, r)
	})
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		next.ServeHTTP(w, r)
	})
}

// ---------- Handlers ----------

type movesRequest struct {
	Date      string   `json:"date"`
	Mode      string   `json:"mode"`
	Moves     []string `json:"moves"`
	UndoCount int      `json:"undo_count"`
}

func modeParam(r *http.Request) string {
	return r.URL.Query().Get("mode")
}

func firstNonEmpty(a, b string) string {
	if a != "" {
		return a
	}
	return b
}

func (s *Server) handleDaily(w http.ResponseWriter, r *http.Request) {
	v, err := s.game.GetDaily(r.Context(), player(r), modeParam(r))
	s.respond(w, v, err)
}

func (s *Server) handleStart(w http.ResponseWriter, r *http.Request) {
	v, err := s.game.Start(r.Context(), player(r), modeParam(r))
	s.respond(w, v, err)
}

func (s *Server) handleSync(w http.ResponseWriter, r *http.Request) {
	var req movesRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "JSON inválido")
		return
	}
	err := s.game.Sync(r.Context(), player(r), req.Date, firstNonEmpty(req.Mode, modeParam(r)), req.Moves, req.UndoCount)
	s.respond(w, map[string]bool{"ok": err == nil}, err)
}

func (s *Server) handlePause(w http.ResponseWriter, r *http.Request) {
	var req movesRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "JSON inválido")
		return
	}
	err := s.game.Pause(r.Context(), player(r), req.Date, firstNonEmpty(req.Mode, modeParam(r)), req.Moves, req.UndoCount)
	s.respond(w, map[string]bool{"ok": err == nil}, err)
}

func (s *Server) handleResume(w http.ResponseWriter, r *http.Request) {
	var req movesRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "JSON inválido")
		return
	}
	v, err := s.game.Resume(r.Context(), player(r), req.Date, firstNonEmpty(req.Mode, modeParam(r)))
	s.respond(w, v, err)
}

func (s *Server) handleReset(w http.ResponseWriter, r *http.Request) {
	var req movesRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "JSON inválido")
		return
	}
	v, err := s.game.Reset(r.Context(), player(r), req.Date, firstNonEmpty(req.Mode, modeParam(r)))
	s.respond(w, v, err)
}

func (s *Server) handleSubmit(w http.ResponseWriter, r *http.Request) {
	var req movesRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "JSON inválido")
		return
	}
	res, err := s.game.Submit(r.Context(), player(r), req.Date, firstNonEmpty(req.Mode, modeParam(r)), req.Moves, req.UndoCount)
	s.respond(w, res, err)
}

func limitParam(r *http.Request) int {
	n, err := strconv.Atoi(r.URL.Query().Get("limit"))
	if err != nil || n <= 0 || n > 100 {
		return 50
	}
	return n
}

func (s *Server) handleDailyBoard(w http.ResponseWriter, r *http.Request) {
	b, err := s.game.DailyLeaderboard(r.Context(), player(r), modeParam(r), limitParam(r))
	s.respond(w, b, err)
}

func (s *Server) handleGlobalBoard(w http.ResponseWriter, r *http.Request) {
	b, err := s.game.GlobalLeaderboard(r.Context(), player(r), modeParam(r), limitParam(r))
	s.respond(w, b, err)
}

func (s *Server) respond(w http.ResponseWriter, v any, err error) {
	if err != nil {
		status := http.StatusInternalServerError
		switch {
		case errors.Is(err, game.ErrInvalidMoves), errors.Is(err, game.ErrInvalidMode):
			status = http.StatusBadRequest
		case errors.Is(err, game.ErrDayClosed), errors.Is(err, game.ErrNotStarted):
			status = http.StatusConflict
		case errors.Is(err, game.ErrNotSolved), errors.Is(err, game.ErrTooFast):
			status = http.StatusUnprocessableEntity
		}
		if status == http.StatusInternalServerError {
			s.log.Error("erro na API", "error", err)
			writeError(w, status, "erro interno")
			return
		}
		writeError(w, status, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

// ---------- Estáticos ----------

// staticHandler serve o build do Vite: assets com hash ficam em cache longo,
// index.html nunca é cacheado (para novas versões chegarem na hora).
func (s *Server) staticHandler() http.Handler {
	fs := http.FileServer(http.Dir(s.staticDir))
	index := filepath.Join(s.staticDir, "index.html")
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := filepath.Join(s.staticDir, filepath.Clean("/"+r.URL.Path))
		if st, err := os.Stat(path); err != nil || st.IsDir() {
			w.Header().Set("Cache-Control", "no-cache")
			http.ServeFile(w, r, index)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
		}
		fs.ServeHTTP(w, r)
	})
}

// Timeouts recomendados para o http.Server.
const (
	ReadTimeout  = 10 * time.Second
	WriteTimeout = 15 * time.Second
	IdleTimeout  = 60 * time.Second
)
