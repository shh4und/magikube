package cube

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"fmt"
	"math/rand/v2"
	"time"
)

// RandomState gera um estado aleatório uniforme e alcançável do cubo.
func RandomState(rng *rand.Rand) Cubie {
	var c Cubie
	c.setCorner(rng.IntN(nCorner))
	perm := rng.Perm(12)
	for i, v := range perm {
		c.EP[i] = uint8(v)
	}
	// Ajusta paridade: troca duas arestas se as paridades divergirem.
	if permParity(c.CP[:]) != permParity(c.EP[:]) {
		c.EP[0], c.EP[1] = c.EP[1], c.EP[0]
	}
	c.setTwist(rng.IntN(nTwist))
	c.setFlip(rng.IntN(nFlip))
	return c
}

// DailyRNG cria um gerador determinístico a partir de um segredo do servidor
// e da data do desafio, de modo que o embaralhamento não seja previsível.
func DailyRNG(secret []byte, date string) *rand.Rand {
	return DailyRNGForMode(secret, "3x3", date)
}

// DailyRNGForMode cria um gerador determinístico por modalidade e data.
func DailyRNGForMode(secret []byte, mode, date string) *rand.Rand {
	mac := hmac.New(sha256.New, secret)
	if mode == "" || mode == "3x3" {
		mac.Write([]byte("magic-cube-daily:" + date))
	} else {
		mac.Write([]byte("magic-cube-daily:" + mode + ":" + date))
	}
	sum := mac.Sum(nil)
	return rand.New(rand.NewPCG(binary.BigEndian.Uint64(sum[:8]), binary.BigEndian.Uint64(sum[8:16])))
}

// minScrambleLength descarta estados aleatórios muito próximos do resolvido.
const minScrambleLength = 16

// GenerateScramble gera um embaralhamento "random-state" (padrão WCA):
// sorteia um estado uniforme, resolve com o Two-Phase e devolve a solução invertida.
func GenerateScramble(rng *rand.Rand, budget time.Duration) ([]Move, error) {
	for attempt := 0; attempt < 10; attempt++ {
		state := RandomState(rng)
		sol, err := Solve(state, budget)
		if err != nil {
			return nil, err
		}
		if len(sol) < minScrambleLength {
			continue
		}
		scramble := InvertAlg(sol)
		if Solved().ApplyAll(scramble) != state {
			return nil, fmt.Errorf("falha interna: embaralhamento não reproduz o estado sorteado")
		}
		return scramble, nil
	}
	return nil, fmt.Errorf("não foi possível gerar embaralhamento")
}
