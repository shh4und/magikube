package cube

import "sync"

// phase2Moves são os movimentos que preservam o subgrupo G1.
var phase2Moves = []Move{0, 1, 2, 4, 7, 9, 10, 11, 13, 16} // U U2 U' R2 F2 D D2 D' L2 B2

var isPhase2Move [NumMoves]bool

func init() {
	for _, m := range phase2Moves {
		isPhase2Move[m] = true
	}
}

type tables struct {
	twistMove     [][NumMoves]uint16
	flipMove      [][NumMoves]uint16
	sliceMove     [][NumMoves]uint16
	cornerMove    [][NumMoves]uint16
	udEdgeMove    [][NumMoves]uint16 // válido apenas para phase2Moves
	slicePermMove [][NumMoves]uint8  // válido apenas para phase2Moves

	pruneSliceTwist []uint8 // slice*nTwist + twist
	pruneSliceFlip  []uint8 // slice*nFlip + flip
	pruneSPCorner   []uint8 // slicePerm*nCorner + corner
	pruneSPUDEdge   []uint8 // slicePerm*nUDEdge + udEdge

	sliceSolved int
}

var (
	tablesOnce sync.Once
	tbl        *tables
)

// Init pré-computa as tabelas de movimento e poda (~5 MB, algumas centenas de ms).
// É chamado automaticamente no primeiro uso; chamar no startup evita latência.
func Init() {
	tablesOnce.Do(func() { tbl = buildTables() })
}

func getTables() *tables {
	Init()
	return tbl
}

func buildTables() *tables {
	t := &tables{}
	solved := Solved()
	t.sliceSolved = solved.slice()

	t.twistMove = make([][NumMoves]uint16, nTwist)
	for i := 0; i < nTwist; i++ {
		c := Solved()
		c.setTwist(i)
		for m := 0; m < NumMoves; m++ {
			d := c.Multiply(&moveCubes[m])
			t.twistMove[i][m] = uint16(d.twist())
		}
	}

	t.flipMove = make([][NumMoves]uint16, nFlip)
	for i := 0; i < nFlip; i++ {
		c := Solved()
		c.setFlip(i)
		for m := 0; m < NumMoves; m++ {
			d := c.Multiply(&moveCubes[m])
			t.flipMove[i][m] = uint16(d.flip())
		}
	}

	t.sliceMove = make([][NumMoves]uint16, nSlice)
	for i := 0; i < nSlice; i++ {
		c := Solved()
		c.setSlice(i)
		for m := 0; m < NumMoves; m++ {
			d := c.Multiply(&moveCubes[m])
			t.sliceMove[i][m] = uint16(d.slice())
		}
	}

	t.cornerMove = make([][NumMoves]uint16, nCorner)
	for i := 0; i < nCorner; i++ {
		c := Solved()
		c.setCorner(i)
		for m := 0; m < NumMoves; m++ {
			d := c.Multiply(&moveCubes[m])
			t.cornerMove[i][m] = uint16(d.corner())
		}
	}

	t.udEdgeMove = make([][NumMoves]uint16, nUDEdge)
	for i := 0; i < nUDEdge; i++ {
		c := Solved()
		c.setUDEdge(i)
		for _, m := range phase2Moves {
			d := c.Multiply(&moveCubes[m])
			t.udEdgeMove[i][m] = uint16(d.udEdge())
		}
	}

	t.slicePermMove = make([][NumMoves]uint8, nSlicePerm)
	for i := 0; i < nSlicePerm; i++ {
		c := Solved()
		c.setSlicePerm(i)
		for _, m := range phase2Moves {
			d := c.Multiply(&moveCubes[m])
			t.slicePermMove[i][m] = uint8(d.slicePerm())
		}
	}

	allMoves := make([]Move, NumMoves)
	for i := range allMoves {
		allMoves[i] = Move(i)
	}

	t.pruneSliceTwist = buildPrune(nSlice, nTwist, t.sliceSolved*nTwist, allMoves,
		func(a, m int) int { return int(t.sliceMove[a][m]) },
		func(b, m int) int { return int(t.twistMove[b][m]) })
	t.pruneSliceFlip = buildPrune(nSlice, nFlip, t.sliceSolved*nFlip, allMoves,
		func(a, m int) int { return int(t.sliceMove[a][m]) },
		func(b, m int) int { return int(t.flipMove[b][m]) })
	t.pruneSPCorner = buildPrune(nSlicePerm, nCorner, 0, phase2Moves,
		func(a, m int) int { return int(t.slicePermMove[a][m]) },
		func(b, m int) int { return int(t.cornerMove[b][m]) })
	t.pruneSPUDEdge = buildPrune(nSlicePerm, nUDEdge, 0, phase2Moves,
		func(a, m int) int { return int(t.slicePermMove[a][m]) },
		func(b, m int) int { return int(t.udEdgeMove[b][m]) })

	return t
}

// buildPrune faz uma BFS a partir do objetivo sobre o espaço (a, b), gravando
// a distância exata (em movimentos) para o objetivo nesse espaço projetado.
func buildPrune(nA, nB, goal int, moves []Move, moveA, moveB func(int, int) int) []uint8 {
	const unknown = 0xFF
	n := nA * nB
	dist := make([]uint8, n)
	for i := range dist {
		dist[i] = unknown
	}
	queue := make([]int32, 0, n)
	dist[goal] = 0
	queue = append(queue, int32(goal))
	for head := 0; head < len(queue); head++ {
		idx := int(queue[head])
		a, b := idx/nB, idx%nB
		d := dist[idx] + 1
		for _, m := range moves {
			next := moveA(a, int(m))*nB + moveB(b, int(m))
			if dist[next] == unknown {
				dist[next] = d
				queue = append(queue, int32(next))
			}
		}
	}
	return dist
}
