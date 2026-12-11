package cube

import (
	"fmt"
	"strings"
)

// Move é um dos 45 movimentos:
//
//	0..17:  faces U R F D L B (índice = face*3 + potência-1)
//	18..26: fatias centrais M E S (índice = 18 + (face-6)*3 + potência-1)
//	27..44: camadas duplas (wide) u r f d l b (índice = 27 + (face-9)*3 + potência-1)
type Move uint8

// NumMoves é a quantidade de movimentos de face usados pelo solver (U..B).
const NumMoves = 18

const faceNames = "URFDLBMESurfdlb"

// Face retorna o índice da face/fatia (0..14).
func (m Move) Face() int { return int(m) / 3 }

// Power retorna 1, 2 ou 3 (quartos de volta no sentido horário).
func (m Move) Power() int { return int(m)%3 + 1 }

// IsSlice informa se o movimento é de uma fatia central (M, E ou S).
func (m Move) IsSlice() bool { return m >= NumMoves && m < 27 }

// IsWide informa se o movimento é de camada dupla (u, r, f, d, l, b).
func (m Move) IsWide() bool { return m >= 27 }

// Inverse retorna o movimento inverso (R <-> R', R2 <-> R2).
func (m Move) Inverse() Move {
	return Move(m.Face()*3 + (3 - m.Power()))
}

// String retorna a notação WCA: "R", "R2" ou "R'".
func (m Move) String() string {
	suffix := [...]string{"", "2", "'"}[m.Power()-1]
	return string(faceNames[m.Face()]) + suffix
}

// ParseMove converte uma notação WCA ("U", "U2", "U'") em Move.
func ParseMove(s string) (Move, error) {
	s = strings.TrimSpace(s)
	if len(s) == 0 || len(s) > 2 {
		return 0, fmt.Errorf("movimento inválido: %q", s)
	}
	f := strings.IndexByte(faceNames, s[0])
	if f < 0 {
		return 0, fmt.Errorf("face inválida: %q", s)
	}
	p := 1
	if len(s) == 2 {
		switch s[1] {
		case '2':
			p = 2
		case '\'':
			p = 3
		default:
			return 0, fmt.Errorf("sufixo inválido: %q", s)
		}
	}
	return Move(f*3 + p - 1), nil
}

// ParseMoves converte uma lista de notações em movimentos.
func ParseMoves(list []string) ([]Move, error) {
	out := make([]Move, 0, len(list))
	for _, s := range list {
		m, err := ParseMove(s)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, nil
}

// ParseAlg converte uma sequência separada por espaços ("R U R' U'").
func ParseAlg(alg string) ([]Move, error) {
	return ParseMoves(strings.Fields(alg))
}

// FormatAlg formata movimentos como sequência separada por espaços.
func FormatAlg(moves []Move) string {
	parts := make([]string, len(moves))
	for i, m := range moves {
		parts[i] = m.String()
	}
	return strings.Join(parts, " ")
}

// MovesToStrings converte movimentos em lista de notações.
func MovesToStrings(moves []Move) []string {
	out := make([]string, len(moves))
	for i, m := range moves {
		out[i] = m.String()
	}
	return out
}

// InvertAlg retorna a sequência inversa (ordem reversa, cada movimento invertido).
func InvertAlg(moves []Move) []Move {
	out := make([]Move, len(moves))
	for i, m := range moves {
		out[len(moves)-1-i] = m.Inverse()
	}
	return out
}

// allowedAfter evita sequências redundantes na busca: mesma face em seguida,
// ou faces opostas em ordem "decrescente" (D depois de U é permitido, U depois de D não).
func allowedAfter(prev, next Move) bool {
	pf, nf := prev.Face(), next.Face()
	if pf == nf {
		return false
	}
	return pf-nf != 3
}
