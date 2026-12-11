package cube

import (
	"math/rand/v2"
	"testing"
)

func TestCube2x2SolveAndScramble(t *testing.T) {
	rng := rand.New(rand.NewPCG(42, 99))
	for i := 0; i < 20; i++ {
		scramble, err := GenerateScramble2x2(rng)
		if err != nil {
			t.Fatalf("GenerateScramble2x2: %v", err)
		}
		if len(scramble) < minScramble2x2Length {
			t.Fatalf("scramble too short: %d", len(scramble))
		}
		s := Solved2x2().ApplyAll(scramble)
		if s.IsSolved() {
			t.Fatal("scrambled 2x2 reported solved")
		}
		sol, err := Solve2x2(s)
		if err != nil {
			t.Fatalf("Solve2x2: %v", err)
		}
		if !s.ApplyAll(sol).IsSolved() {
			t.Fatal("Solve2x2 solution did not solve cube")
		}
	}
}

func TestCube2x2WholeRotationIsSolved(t *testing.T) {
	// U followed by D' is a whole-cube y rotation; 2x2 should be considered solved.
	alg, err := ParseAlg("U D'")
	if err != nil {
		t.Fatal(err)
	}
	if !Solved2x2().ApplyAll(alg).IsSolved() {
		t.Fatal("whole-cube rotation on 2x2 should be solved")
	}
	// Distance should also be 0.
	d, err := Distance2x2(Solved2x2().ApplyAll(alg))
	if err != nil || d != 0 {
		t.Fatalf("expected distance 0, got %d (%v)", d, err)
	}
}
