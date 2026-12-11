package cube

import (
	"fmt"
	"math/rand/v2"
	"slices"
	"sync"
)

// Cube2x2 representa o estado de um cubo mágico 2x2x2 (apenas 8 cantos).
type Cube2x2 struct {
	CP [8]uint8
	CO [8]uint8
}

// Solved2x2 retorna o cubo 2x2 resolvido na orientação canônica.
func Solved2x2() Cube2x2 {
	var c Cube2x2
	for i := range c.CP {
		c.CP[i] = uint8(i)
	}
	return c
}

// Multiply2x2 compõe c com a parte de cantos de b.
func (c Cube2x2) multiplyCubie(b *Cubie) Cube2x2 {
	var r Cube2x2
	for i := 0; i < 8; i++ {
		r.CP[i] = c.CP[b.CP[i]]
		r.CO[i] = (c.CO[b.CP[i]] + b.CO[i]) % 3
	}
	return r
}

// Apply aplica um movimento de face (U, R, F, D, L, B) ao 2x2.
// Movimentos de fatia central (M, E, S) são ignorados se passados.
func (c Cube2x2) Apply(m Move) Cube2x2 {
	if m.IsSlice() {
		return c
	}
	return c.multiplyCubie(&moveCubes[m])
}

// ApplyAll aplica uma sequência de movimentos ao 2x2.
func (c Cube2x2) ApplyAll(moves []Move) Cube2x2 {
	for _, m := range moves {
		c = c.Apply(m)
	}
	return c
}

// IsSolved informa se o cubo 2x2 está resolvido em qualquer uma das 24 orientações.
func (c Cube2x2) IsSolved() bool {
	ensure2x2Tables()
	return slices.Contains(solved2x2States[:], c)
}

var (
	once2x2 sync.Once

	// 24 orientações possíveis do cubo 2x2 resolvido.
	solved2x2States [24]Cube2x2
	// 24 rotações inteiras do cubo (x, y, z) representadas como Cube2x2.
	wholeCubeRots [24]Cube2x2

	// Tabelas de poda para IDA* em {U, R, F} com o canto DBL (índice 6) fixo.
	// Os 7 cantos móveis são índices 0,1,2,3,4,5,7.
	co2x2Dist [729]uint8
	cp2x2Dist [5040]uint8
)

var movable2x2 = [7]int{0, 1, 2, 3, 4, 5, 7}

// urfMoves são os 9 movimentos que deixam DBL (índice 6) fixo: U, U2, U', R, R2, R', F, F2, F'.
var urfMoves = [9]Move{0, 1, 2, 3, 4, 5, 6, 7, 8}

func ensure2x2Tables() {
	once2x2.Do(init2x2Tables)
}

func (c Cube2x2) multiply2x2(b Cube2x2) Cube2x2 {
	var r Cube2x2
	for i := 0; i < 8; i++ {
		r.CP[i] = c.CP[b.CP[i]]
		r.CO[i] = (c.CO[b.CP[i]] + b.CO[i]) % 3
	}
	return r
}

func init2x2Tables() {
	// Rotações elementares x = R L', y = U D', z = F B'
	rotX := Solved2x2().Apply(Move(3)).Apply(Move(14))  // R + L'
	rotY := Solved2x2().Apply(Move(0)).Apply(Move(11))  // U + D'
	rotZ := Solved2x2().Apply(Move(6)).Apply(Move(17))  // F + B'
	gens := [3]Cube2x2{rotX, rotY, rotZ}

	seen := make(map[Cube2x2]bool, 24)
	queue := []Cube2x2{Solved2x2()}
	seen[Solved2x2()] = true
	for i := 0; i < len(queue); i++ {
		cur := queue[i]
		for _, g := range gens {
			nxt := cur.multiply2x2(g)
			if !seen[nxt] {
				seen[nxt] = true
				queue = append(queue, nxt)
			}
		}
	}
	copy(wholeCubeRots[:], queue)
	copy(solved2x2States[:], queue)

	// BFS para distância de orientação dos 7 cantos móveis (0..728).
	for i := range co2x2Dist {
		co2x2Dist[i] = 255
	}
	co2x2Dist[0] = 0
	type coNode struct {
		co   [8]uint8
		dist uint8
	}
	coQ := []coNode{{dist: 0}}
	for len(coQ) > 0 {
		cur := coQ[0]
		coQ = coQ[1:]
		for _, m := range urfMoves {
			var nxt [8]uint8
			mc := &moveCubes[m]
			for i := 0; i < 8; i++ {
				nxt[i] = (cur.co[mc.CP[i]] + mc.CO[i]) % 3
			}
			idx := encode2x2CO(nxt)
			if co2x2Dist[idx] == 255 {
				co2x2Dist[idx] = cur.dist + 1
				coQ = append(coQ, coNode{co: nxt, dist: cur.dist + 1})
			}
		}
	}

	// BFS para distância de permutação dos 7 cantos móveis (0..5039).
	for i := range cp2x2Dist {
		cp2x2Dist[i] = 255
	}
	cp2x2Dist[0] = 0
	type cpNode struct {
		cp   [8]uint8
		dist uint8
	}
	cpQ := []cpNode{{cp: Solved2x2().CP, dist: 0}}
	for len(cpQ) > 0 {
		cur := cpQ[0]
		cpQ = cpQ[1:]
		for _, m := range urfMoves {
			var nxt [8]uint8
			mc := &moveCubes[m]
			for i := 0; i < 8; i++ {
				nxt[i] = cur.cp[mc.CP[i]]
			}
			idx := encode2x2CP(nxt)
			if cp2x2Dist[idx] == 255 {
				cp2x2Dist[idx] = cur.dist + 1
				cpQ = append(cpQ, cpNode{cp: nxt, dist: cur.dist + 1})
			}
		}
	}
}

func encode2x2CO(co [8]uint8) int {
	v := 0
	for i := 0; i < 6; i++ {
		v = v*3 + int(co[movable2x2[i]])
	}
	return v
}

func encode2x2CP(cp [8]uint8) int {
	var p [7]uint8
	for i, pos := range movable2x2 {
		v := cp[pos]
		if v == 7 {
			v = 6
		}
		p[i] = v
	}
	return rankPerm(p[:])
}

// normalizeDBL aplica uma das 24 rotações inteiras para colocar o canto 6 (DBL) em sua casa com orientação 0.
func (c Cube2x2) normalizeDBL() (Cube2x2, bool) {
	for _, r := range wholeCubeRots {
		n := c.multiply2x2(r)
		if n.CP[6] == 6 && n.CO[6] == 0 {
			return n, true
		}
	}
	return c, false
}

func heuristic2x2(c Cube2x2) int {
	d1 := int(co2x2Dist[encode2x2CO(c.CO)])
	d2 := int(cp2x2Dist[encode2x2CP(c.CP)])
	if d1 > d2 {
		return d1
	}
	return d2
}

// Solve2x2 encontra uma solução ótima em {U, R, F} para o cubo 2x2.
func Solve2x2(c Cube2x2) ([]Move, error) {
	ensure2x2Tables()
	if c.IsSolved() {
		return nil, nil
	}
	norm, ok := c.normalizeDBL()
	if !ok {
		return nil, fmt.Errorf("estado 2x2 inválido")
	}
	var path []Move
	for bound := heuristic2x2(norm); bound <= 11; bound++ {
		if ida2x2(norm, 0, bound, -1, &path) {
			return path, nil
		}
	}
	return nil, fmt.Errorf("solução 2x2 não encontrada")
}

func ida2x2(c Cube2x2, g, bound, lastFace int, path *[]Move) bool {
	h := heuristic2x2(c)
	if g+h > bound {
		return false
	}
	if h == 0 {
		return true
	}
	for _, m := range urfMoves {
		if m.Face() == lastFace {
			continue
		}
		nxt := c.Apply(m)
		*path = append(*path, m)
		if ida2x2(nxt, g+1, bound, m.Face(), path) {
			return true
		}
		*path = (*path)[:len(*path)-1]
	}
	return false
}

// Distance2x2 retorna a distância ótima (em movimentos HTM) até o estado resolvido.
func Distance2x2(c Cube2x2) (int, error) {
	sol, err := Solve2x2(c)
	if err != nil {
		return 0, err
	}
	return len(sol), nil
}

// RandomState2x2 gera um estado aleatório uniforme e alcançável do cubo 2x2.
func RandomState2x2(rng *rand.Rand) Cube2x2 {
	c := Solved2x2()
	perm := rng.Perm(7)
	for i, v := range perm {
		val := uint8(v)
		if val == 6 {
			val = 7
		}
		c.CP[movable2x2[i]] = val
	}
	sum := 0
	for i := 0; i < 6; i++ {
		o := rng.IntN(3)
		c.CO[movable2x2[i]] = uint8(o)
		sum += o
	}
	c.CO[movable2x2[6]] = uint8((3 - sum%3) % 3)
	return c
}

const minScramble2x2Length = 8

// GenerateScramble2x2 gera um embaralhamento random-state (padrão WCA, usando U, R, F) para 2x2.
func GenerateScramble2x2(rng *rand.Rand) ([]Move, error) {
	for attempt := 0; attempt < 20; attempt++ {
		state := RandomState2x2(rng)
		sol, err := Solve2x2(state)
		if err != nil {
			return nil, err
		}
		if len(sol) < minScramble2x2Length {
			continue
		}
		scramble := InvertAlg(sol)
		if !Solved2x2().ApplyAll(scramble).IsSolved() && Solved2x2().ApplyAll(scramble) == state {
			return scramble, nil
		}
	}
	return nil, fmt.Errorf("não foi possível gerar embaralhamento 2x2")
}
