package cube

import (
	"errors"
	"time"
)

// ErrInvalidCube indica um estado de cubo inalcançável.
var ErrInvalidCube = errors.New("estado de cubo inválido")

// ErrNoSolution indica que nenhuma solução foi encontrada no tempo disponível.
var ErrNoSolution = errors.New("nenhuma solução encontrada no tempo limite")

// maxSearchDepth é o limite inicial de comprimento da solução; o Two-Phase
// sempre encontra soluções com até ~30 movimentos quase instantaneamente.
const maxSearchDepth = 30

// Solve encontra uma solução para o estado c. A primeira solução encontrada
// é refinada (buscando soluções cada vez mais curtas) até o tempo `budget`
// esgotar ou a busca provar que não existe solução menor dentro do método.
func Solve(c Cubie, budget time.Duration) ([]Move, error) {
	if !c.IsValid() {
		return nil, ErrInvalidCube
	}
	if c.IsSolved() {
		return []Move{}, nil
	}
	t := getTables()

	// A primeira solução não é limitada pelo budget para garantir um resultado.
	best := t.solve(c, maxSearchDepth, time.Now().Add(10*time.Second))
	if best == nil {
		return nil, ErrNoSolution
	}
	deadline := time.Now().Add(budget)
	for len(best) > 0 && time.Now().Before(deadline) {
		sol := t.solve(c, len(best)-1, deadline)
		if sol == nil {
			break
		}
		best = sol
	}
	return best, nil
}

// Distance estima quantos movimentos faltam para resolver o estado c.
// O resultado é um limite superior (próximo do ótimo para budgets maiores).
func Distance(c Cubie, budget time.Duration) (int, error) {
	sol, err := Solve(c, budget)
	if err != nil {
		return 0, err
	}
	return len(sol), nil
}

type search struct {
	t        *tables
	start    Cubie
	moves    [maxSearchDepth + 2]Move
	maxTotal int
	deadline time.Time
	nodes    uint64
	timedOut bool
	solution []Move
}

// solve retorna uma solução com no máximo maxLen movimentos, ou nil.
func (t *tables) solve(c Cubie, maxLen int, deadline time.Time) []Move {
	s := &search{t: t, start: c, maxTotal: maxLen, deadline: deadline}
	twist, flip, slice := c.twist(), c.flip(), c.slice()
	h1 := s.h1(twist, flip, slice)
	for d1 := h1; d1 <= maxLen; d1++ {
		if s.phase1(twist, flip, slice, 0, d1) {
			return s.solution
		}
		if s.timedOut {
			return nil
		}
	}
	return nil
}

func (s *search) h1(twist, flip, slice int) int {
	a := s.t.pruneSliceTwist[slice*nTwist+twist]
	b := s.t.pruneSliceFlip[slice*nFlip+flip]
	return int(max(a, b))
}

func (s *search) h2(corner, udEdge, slicePerm int) int {
	a := s.t.pruneSPCorner[slicePerm*nCorner+corner]
	b := s.t.pruneSPUDEdge[slicePerm*nUDEdge+udEdge]
	return int(max(a, b))
}

func (s *search) checkTime() bool {
	s.nodes++
	if s.nodes&0x3FFF == 0 && time.Now().After(s.deadline) {
		s.timedOut = true
	}
	return s.timedOut
}

func (s *search) phase1(twist, flip, slice, depth, togo int) bool {
	if s.checkTime() {
		return false
	}
	if togo == 0 {
		if twist != 0 || flip != 0 || slice != s.t.sliceSolved {
			return false
		}
		// Se o último movimento já preserva G1, esta mesma solução foi
		// examinada com uma fase 1 mais curta.
		if depth > 0 && isPhase2Move[s.moves[depth-1]] {
			return false
		}
		return s.phase2Start(depth)
	}
	if s.h1(twist, flip, slice) > togo {
		return false
	}
	for m := Move(0); m < NumMoves; m++ {
		if depth > 0 && !allowedAfter(s.moves[depth-1], m) {
			continue
		}
		s.moves[depth] = m
		if s.phase1(
			int(s.t.twistMove[twist][m]),
			int(s.t.flipMove[flip][m]),
			int(s.t.sliceMove[slice][m]),
			depth+1, togo-1,
		) {
			return true
		}
		if s.timedOut {
			return false
		}
	}
	return false
}

func (s *search) phase2Start(n1 int) bool {
	c := s.start.ApplyAll(s.moves[:n1])
	corner, udEdge, slicePerm := c.corner(), c.udEdge(), c.slicePerm()
	maxD2 := s.maxTotal - n1
	for d2 := s.h2(corner, udEdge, slicePerm); d2 <= maxD2; d2++ {
		if s.phase2(corner, udEdge, slicePerm, n1, d2) {
			s.solution = append([]Move(nil), s.moves[:n1+d2]...)
			return true
		}
		if s.timedOut {
			return false
		}
	}
	return false
}

func (s *search) phase2(corner, udEdge, slicePerm, depth, togo int) bool {
	if togo == 0 {
		return corner == 0 && udEdge == 0 && slicePerm == 0
	}
	if s.checkTime() {
		return false
	}
	if s.h2(corner, udEdge, slicePerm) > togo {
		return false
	}
	for _, m := range phase2Moves {
		if depth > 0 && !allowedAfter(s.moves[depth-1], m) {
			continue
		}
		s.moves[depth] = m
		if s.phase2(
			int(s.t.cornerMove[corner][m]),
			int(s.t.udEdgeMove[udEdge][m]),
			int(s.t.slicePermMove[slicePerm][m]),
			depth+1, togo-1,
		) {
			return true
		}
		if s.timedOut {
			return false
		}
	}
	return false
}
