// Package cube implementa o modelo de um Cubo Mágico 3x3 em nível de "cubies"
// (peças), os movimentos na notação WCA (U, R, F, D, L, B) e um solver
// Two-Phase de Kociemba usado para gerar embaralhamentos e estimar quantos
// movimentos faltam para resolver um estado qualquer.
//
// Convenção de peças (Kociemba):
//
//	Cantos: URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB
//	Arestas: UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR
//
// Cada movimento é representado no modelo "is replaced by": após aplicar o
// movimento, a posição i passa a conter a peça que estava em CP[i].
package cube

// Cubie é o estado do cubo: permutação e orientação de cantos e arestas.
type Cubie struct {
	CP [8]uint8  // permutação dos cantos
	CO [8]uint8  // orientação dos cantos (0..2)
	EP [12]uint8 // permutação das arestas
	EO [12]uint8 // orientação das arestas (0..1)
}

// Solved retorna o cubo resolvido.
func Solved() Cubie {
	var c Cubie
	for i := range c.CP {
		c.CP[i] = uint8(i)
	}
	for i := range c.EP {
		c.EP[i] = uint8(i)
	}
	return c
}

// Multiply retorna a composição c * b (aplica b depois de c).
func (c Cubie) Multiply(b *Cubie) Cubie {
	var r Cubie
	for i := 0; i < 8; i++ {
		r.CP[i] = c.CP[b.CP[i]]
		r.CO[i] = (c.CO[b.CP[i]] + b.CO[i]) % 3
	}
	for i := 0; i < 12; i++ {
		r.EP[i] = c.EP[b.EP[i]]
		r.EO[i] = (c.EO[b.EP[i]] + b.EO[i]) % 2
	}
	return r
}

// Apply aplica um movimento e retorna o novo estado.
func (c Cubie) Apply(m Move) Cubie {
	return c.Multiply(&moveCubes[m])
}

// ApplyAll aplica uma sequência de movimentos (incluindo fatias centrais M, E, S e wide u..b).
// Como M, E, S e wide deslocam os centros, mantemos a orientação do cubo para mapear
// cada movimento subsequente à face correspondente no sistema canônico.
func (c Cubie) ApplyAll(moves []Move) Cubie {
	// faces[i] = qual face canônica (0..5: U R F D L B) está atualmente na posição i.
	faces := [6]int{0, 1, 2, 3, 4, 5}
	applySlice := func(sliceFace, p int) {
		switch sliceFace {
		case 6: // M: R^p, L^(-p), centros rotacionam x'^p
			for k := 0; k < p; k++ {
				c = c.Multiply(&moveCubes[faces[1]*3+0]) // R
				c = c.Multiply(&moveCubes[faces[4]*3+2]) // L'
				faces[0], faces[2], faces[3], faces[5] = faces[5], faces[0], faces[2], faces[3]
			}
		case 7: // E: U^p, D^(-p), centros rotacionam y'^p
			for k := 0; k < p; k++ {
				c = c.Multiply(&moveCubes[faces[0]*3+0]) // U
				c = c.Multiply(&moveCubes[faces[3]*3+2]) // D'
				faces[2], faces[1], faces[5], faces[4] = faces[4], faces[2], faces[1], faces[5]
			}
		case 8: // S: F^(-p), B^p, centros rotacionam z^p
			for k := 0; k < p; k++ {
				c = c.Multiply(&moveCubes[faces[2]*3+2]) // F'
				c = c.Multiply(&moveCubes[faces[5]*3+0]) // B
				faces[0], faces[1], faces[3], faces[4] = faces[4], faces[0], faces[1], faces[3]
			}
		}
	}
	// Mapeia cada wide (0..5: u,r,f,d,l,b) para a fatia central correspondente e se o sentido é invertido.
	wideSlice := [6]struct {
		slice int
		inv   bool
	}{
		{7, true},  // u = U + E'
		{6, true},  // r = R + M'
		{8, false}, // f = F + S
		{7, false}, // d = D + E
		{6, false}, // l = L + M
		{8, true},  // b = B + S'
	}

	for _, m := range moves {
		if !m.IsSlice() && !m.IsWide() {
			canon := Move(faces[m.Face()]*3 + m.Power() - 1)
			c = c.Multiply(&moveCubes[canon])
			continue
		}
		if m.IsSlice() {
			applySlice(m.Face(), m.Power())
			continue
		}
		// Wide move: aplica a face externa + a fatia central correspondente.
		base := m.Face() - 9
		p := m.Power()
		canon := Move(faces[base]*3 + p - 1)
		c = c.Multiply(&moveCubes[canon])
		ws := wideSlice[base]
		sp := p
		if ws.inv {
			sp = (4 - p) % 4
		}
		applySlice(ws.slice, sp)
	}
	return c
}

// IsSolved informa se todas as peças estão no lugar e orientadas.
func (c Cubie) IsSolved() bool {
	return c == Solved()
}

// IsValid verifica se o estado é alcançável (permutações válidas, somas de
// orientação corretas e paridades compatíveis).
func (c Cubie) IsValid() bool {
	var seenC [8]bool
	var seenE [12]bool
	coSum, eoSum := 0, 0
	for i := 0; i < 8; i++ {
		if c.CP[i] > 7 || seenC[c.CP[i]] || c.CO[i] > 2 {
			return false
		}
		seenC[c.CP[i]] = true
		coSum += int(c.CO[i])
	}
	for i := 0; i < 12; i++ {
		if c.EP[i] > 11 || seenE[c.EP[i]] || c.EO[i] > 1 {
			return false
		}
		seenE[c.EP[i]] = true
		eoSum += int(c.EO[i])
	}
	if coSum%3 != 0 || eoSum%2 != 0 {
		return false
	}
	return permParity(c.CP[:]) == permParity(c.EP[:])
}

// permParity retorna 0 para permutação par e 1 para ímpar.
func permParity(p []uint8) int {
	inv := 0
	for i := 0; i < len(p); i++ {
		for j := i + 1; j < len(p); j++ {
			if p[i] > p[j] {
				inv++
			}
		}
	}
	return inv & 1
}

// basicMoves são as rotações horárias de 90° das 6 faces, na ordem U R F D L B.
var basicMoves = [6]Cubie{
	{ // U
		CP: [8]uint8{3, 0, 1, 2, 4, 5, 6, 7},
		EP: [12]uint8{3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11},
	},
	{ // R
		CP: [8]uint8{4, 1, 2, 0, 7, 5, 6, 3},
		CO: [8]uint8{2, 0, 0, 1, 1, 0, 0, 2},
		EP: [12]uint8{8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0},
	},
	{ // F
		CP: [8]uint8{1, 5, 2, 3, 0, 4, 6, 7},
		CO: [8]uint8{1, 2, 0, 0, 2, 1, 0, 0},
		EP: [12]uint8{0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11},
		EO: [12]uint8{0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0},
	},
	{ // D
		CP: [8]uint8{0, 1, 2, 3, 5, 6, 7, 4},
		EP: [12]uint8{0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11},
	},
	{ // L
		CP: [8]uint8{0, 2, 6, 3, 4, 1, 5, 7},
		CO: [8]uint8{0, 1, 2, 0, 0, 2, 1, 0},
		EP: [12]uint8{0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11},
	},
	{ // B
		CP: [8]uint8{0, 1, 3, 7, 4, 5, 2, 6},
		CO: [8]uint8{0, 0, 1, 2, 0, 0, 2, 1},
		EP: [12]uint8{0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7},
		EO: [12]uint8{0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1},
	},
}

// moveCubes contém os 18 movimentos (face*3 + potência-1).
var moveCubes [NumMoves]Cubie

func init() {
	for f := 0; f < 6; f++ {
		c := Solved()
		for p := 0; p < 3; p++ {
			c = c.Multiply(&basicMoves[f])
			moveCubes[f*3+p] = c
		}
	}
}
