package cube

// Coordenadas usadas pelo solver Two-Phase.
//
// Fase 1 (leva o cubo ao subgrupo G1 = <U, D, R2, L2, F2, B2>):
//   - twist: orientação dos cantos (0..2186)
//   - flip:  orientação das arestas (0..2047)
//   - slice: posições (não ordenadas) das 4 arestas da camada do meio (0..494)
//
// Fase 2 (resolve dentro de G1):
//   - corner:    permutação dos 8 cantos (0..40319)
//   - udEdge:    permutação das 8 arestas das camadas U/D (0..40319)
//   - slicePerm: permutação das 4 arestas do meio (0..23)

const (
	nTwist     = 2187
	nFlip      = 2048
	nSlice     = 495
	nCorner    = 40320
	nUDEdge    = 40320
	nSlicePerm = 24
)

var binom [13][13]int

var factorial = [13]int{1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600}

func init() {
	for n := 0; n <= 12; n++ {
		binom[n][0] = 1
		for k := 1; k <= n; k++ {
			binom[n][k] = binom[n-1][k-1] + binom[n-1][k]
		}
	}
}

func (c *Cubie) twist() int {
	t := 0
	for i := 0; i < 7; i++ {
		t = 3*t + int(c.CO[i])
	}
	return t
}

func (c *Cubie) setTwist(t int) {
	sum := 0
	for i := 6; i >= 0; i-- {
		c.CO[i] = uint8(t % 3)
		sum += int(c.CO[i])
		t /= 3
	}
	c.CO[7] = uint8((3 - sum%3) % 3)
}

func (c *Cubie) flip() int {
	f := 0
	for i := 0; i < 11; i++ {
		f = 2*f + int(c.EO[i])
	}
	return f
}

func (c *Cubie) setFlip(f int) {
	sum := 0
	for i := 10; i >= 0; i-- {
		c.EO[i] = uint8(f % 2)
		sum += int(c.EO[i])
		f /= 2
	}
	c.EO[11] = uint8((2 - sum%2) % 2)
}

// slice: rank colex do conjunto de posições ocupadas pelas arestas FR, FL, BL, BR (valores 8..11).
func (c *Cubie) slice() int {
	r, k := 0, 1
	for pos := 0; pos < 12; pos++ {
		if c.EP[pos] >= 8 {
			r += binom[pos][k]
			k++
		}
	}
	return r
}

func (c *Cubie) setSlice(r int) {
	var occupied [12]bool
	for k := 4; k >= 1; k-- {
		p := k - 1
		for p+1 < 12 && binom[p+1][k] <= r {
			p++
		}
		occupied[p] = true
		r -= binom[p][k]
	}
	nextSlice, nextOther := uint8(8), uint8(0)
	for pos := 0; pos < 12; pos++ {
		if occupied[pos] {
			c.EP[pos] = nextSlice
			nextSlice++
		} else {
			c.EP[pos] = nextOther
			nextOther++
		}
	}
}

// rankPerm calcula o código de Lehmer de uma permutação de 0..n-1.
func rankPerm(p []uint8) int {
	n := len(p)
	r := 0
	for i := 0; i < n; i++ {
		smaller := 0
		for j := i + 1; j < n; j++ {
			if p[j] < p[i] {
				smaller++
			}
		}
		r += smaller * factorial[n-1-i]
	}
	return r
}

// unrankPerm preenche p com a permutação de rank r.
func unrankPerm(r int, p []uint8) {
	n := len(p)
	var used [12]bool
	for i := 0; i < n; i++ {
		f := factorial[n-1-i]
		idx := r / f
		r %= f
		for v := 0; v < n; v++ {
			if used[v] {
				continue
			}
			if idx == 0 {
				p[i] = uint8(v)
				used[v] = true
				break
			}
			idx--
		}
	}
}

func (c *Cubie) corner() int { return rankPerm(c.CP[:]) }

func (c *Cubie) setCorner(r int) { unrankPerm(r, c.CP[:]) }

// udEdge só é válido em G1 (arestas 0..7 nas posições 0..7).
func (c *Cubie) udEdge() int { return rankPerm(c.EP[:8]) }

func (c *Cubie) setUDEdge(r int) {
	unrankPerm(r, c.EP[:8])
	for i := 8; i < 12; i++ {
		c.EP[i] = uint8(i)
	}
}

// slicePerm só é válido em G1 (arestas 8..11 nas posições 8..11).
func (c *Cubie) slicePerm() int {
	var p [4]uint8
	for i := 0; i < 4; i++ {
		p[i] = c.EP[8+i] - 8
	}
	return rankPerm(p[:])
}

func (c *Cubie) setSlicePerm(r int) {
	var p [4]uint8
	unrankPerm(r, p[:])
	for i := 0; i < 8; i++ {
		c.EP[i] = uint8(i)
	}
	for i := 0; i < 4; i++ {
		c.EP[8+i] = p[i] + 8
	}
}
