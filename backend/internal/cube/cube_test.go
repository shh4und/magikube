package cube

import (
	"math/rand/v2"
	"testing"
	"time"
)

func TestMoveOrderAndInverse(t *testing.T) {
	for m := Move(0); m < NumMoves; m++ {
		c := Solved()
		for i := 0; i < 4; i++ {
			c = c.Apply(Move(m.Face() * 3)) // quarto de volta
		}
		if !c.IsSolved() {
			t.Fatalf("face %d: 4 quartos de volta não retornaram ao resolvido", m.Face())
		}
		if !Solved().Apply(m).Apply(m.Inverse()).IsSolved() {
			t.Fatalf("%s seguido do inverso não resolveu", m)
		}
	}
}

func TestSexyMoveOrder(t *testing.T) {
	alg, _ := ParseAlg("R U R' U'")
	c := Solved()
	for i := 0; i < 6; i++ {
		c = c.ApplyAll(alg)
		if i < 5 && c.IsSolved() {
			t.Fatalf("resolvido cedo demais na iteração %d", i)
		}
	}
	if !c.IsSolved() {
		t.Fatal("(R U R' U') x6 deveria resolver")
	}
}

// Verifica a direção dos movimentos (convenção do frontend Three.js):
// R horário leva o canto DFR para URF; U horário leva UBR para URF;
// F horário leva UFL para URF.
func TestMoveDirections(t *testing.T) {
	cases := []struct {
		move string
		from uint8
	}{
		{"R", 4}, // DFR
		{"U", 3}, // UBR
		{"F", 1}, // UFL
	}
	for _, tc := range cases {
		m, _ := ParseMove(tc.move)
		c := Solved().Apply(m)
		if c.CP[0] != tc.from {
			t.Errorf("%s: posição URF contém %d, esperado %d", tc.move, c.CP[0], tc.from)
		}
	}
}

func TestParseFormat(t *testing.T) {
	alg := "R U2 F' D L2 B"
	moves, err := ParseAlg(alg)
	if err != nil {
		t.Fatal(err)
	}
	if FormatAlg(moves) != alg {
		t.Fatalf("got %q", FormatAlg(moves))
	}
	for _, bad := range []string{"X", "R3", "Rw", ""} {
		if _, err := ParseMove(bad); err == nil {
			t.Errorf("esperava erro para %q", bad)
		}
	}
}

func TestCoordRoundTrips(t *testing.T) {
	for i := 0; i < nTwist; i++ {
		c := Solved()
		c.setTwist(i)
		if c.twist() != i {
			t.Fatalf("twist %d", i)
		}
	}
	for i := 0; i < nFlip; i++ {
		c := Solved()
		c.setFlip(i)
		if c.flip() != i {
			t.Fatalf("flip %d", i)
		}
	}
	for i := 0; i < nSlice; i++ {
		c := Solved()
		c.setSlice(i)
		if c.slice() != i {
			t.Fatalf("slice %d", i)
		}
	}
	for i := 0; i < nCorner; i += 7 {
		c := Solved()
		c.setCorner(i)
		if c.corner() != i {
			t.Fatalf("corner %d", i)
		}
	}
	for i := 0; i < nSlicePerm; i++ {
		c := Solved()
		c.setSlicePerm(i)
		if c.slicePerm() != i {
			t.Fatalf("slicePerm %d", i)
		}
	}
}

func TestSolveShortScrambles(t *testing.T) {
	cases := map[string]int{
		"R":           1,
		"R U":         2,
		"R U R' U'":   4,
		"F2 B2 U D'":  4,
		"R2 L2 U2 D2": 4,
		"R U F D L B": 6,
	}
	for alg, want := range cases {
		moves, _ := ParseAlg(alg)
		c := Solved().ApplyAll(moves)
		sol, err := Solve(c, 2*time.Second)
		if err != nil {
			t.Fatalf("%s: %v", alg, err)
		}
		if !c.ApplyAll(sol).IsSolved() {
			t.Fatalf("%s: solução %s não resolve", alg, FormatAlg(sol))
		}
		if len(sol) > want {
			t.Errorf("%s: solução com %d movimentos (esperado <= %d): %s", alg, len(sol), want, FormatAlg(sol))
		}
	}
}

func TestSolveRandomStates(t *testing.T) {
	Init()
	rng := rand.New(rand.NewPCG(1, 2))
	for i := 0; i < 20; i++ {
		c := RandomState(rng)
		if !c.IsValid() {
			t.Fatal("estado aleatório inválido")
		}
		start := time.Now()
		sol, err := Solve(c, 300*time.Millisecond)
		if err != nil {
			t.Fatal(err)
		}
		if !c.ApplyAll(sol).IsSolved() {
			t.Fatalf("solução não resolve: %s", FormatAlg(sol))
		}
		if len(sol) > 24 {
			t.Errorf("solução longa demais: %d", len(sol))
		}
		t.Logf("estado %2d: %2d movimentos em %v", i, len(sol), time.Since(start).Round(time.Millisecond))
	}
}

func TestGenerateScramble(t *testing.T) {
	rng := DailyRNG([]byte("segredo"), "2026-12-11")
	scr, err := GenerateScramble(rng, 300*time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	if len(scr) < minScrambleLength {
		t.Fatalf("embaralhamento curto: %s", FormatAlg(scr))
	}
	t.Logf("scramble (%d): %s", len(scr), FormatAlg(scr))
}

func TestSliceMoves(t *testing.T) {
	// M seguido de M' resolve; M seguido de R' L também resolve (equivale a girar o cubo inteiro).
	for _, pair := range []string{"M M'", "E E'", "S S'", "M R' L", "E U' D", "S F B'", "M M M M", "E2 E2", "S2 S2"} {
		alg, err := ParseAlg(pair)
		if err != nil {
			t.Fatalf("%s: %v", pair, err)
		}
		if !Solved().ApplyAll(alg).IsSolved() {
			t.Fatalf("%s deveria resolver", pair)
		}
	}
	// M sozinho não deixa o cubo resolvido.
	m, _ := ParseAlg("M")
	if Solved().ApplyAll(m).IsSolved() {
		t.Fatal("M sozinho não pode manter o cubo resolvido")
	}
	// M seguido de U deve equivaler a R L' B (já que U passou para a face B após M).
	mu, _ := ParseAlg("M U")
	eq, _ := ParseAlg("R L' B")
	if Solved().ApplyAll(mu) != Solved().ApplyAll(eq) {
		t.Fatal("M U deveria equivaler a R L' B")
	}
}

func TestWideMoves(t *testing.T) {
	for _, pair := range []string{"u u'", "r r'", "f f'", "d d'", "l l'", "b b'", "u2 u2", "r r r r", "d E' D'", "r M R'", "u E U'"} {
		alg, err := ParseAlg(pair)
		if err != nil {
			t.Fatalf("%s: %v", pair, err)
		}
		if !Solved().ApplyAll(alg).IsSolved() {
			t.Fatalf("%s deveria resolver", pair)
		}
	}
	// d seguido de E' D' deve resolver; e d seguido de F deve equivaler a D E F.
	a1, _ := ParseAlg("d F")
	a2, _ := ParseAlg("D E F")
	if Solved().ApplyAll(a1) != Solved().ApplyAll(a2) {
		t.Fatal("d F deveria equivaler a D E F")
	}
}

func BenchmarkInit(b *testing.B) {
	for i := 0; i < b.N; i++ {
		buildTables()
	}
}
