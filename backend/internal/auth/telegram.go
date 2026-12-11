// Package auth valida o initData enviado pelos Telegram Mini Apps.
// Referência: https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"
)

var (
	ErrMissingHash = errors.New("initData sem hash")
	ErrBadHash     = errors.New("assinatura do initData inválida")
	ErrExpired     = errors.New("initData expirado")
	ErrNoUser      = errors.New("initData sem usuário")
)

// User é o usuário do Telegram extraído do initData.
type User struct {
	ID           int64  `json:"id"`
	FirstName    string `json:"first_name"`
	LastName     string `json:"last_name,omitempty"`
	Username     string `json:"username,omitempty"`
	LanguageCode string `json:"language_code,omitempty"`
	PhotoURL     string `json:"photo_url,omitempty"`
}

// DisplayName retorna o nome a ser exibido no ranking.
func (u User) DisplayName() string {
	name := strings.TrimSpace(u.FirstName + " " + u.LastName)
	if name == "" && u.Username != "" {
		return "@" + u.Username
	}
	if name == "" {
		return "Jogador " + strconv.FormatInt(u.ID, 10)
	}
	return name
}

// Validator valida initData com o token do bot.
type Validator struct {
	secretKey []byte
	maxAge    time.Duration
	now       func() time.Time
}

// NewValidator cria o validador. maxAge <= 0 desativa a checagem de expiração.
func NewValidator(botToken string, maxAge time.Duration) *Validator {
	mac := hmac.New(sha256.New, []byte("WebAppData"))
	mac.Write([]byte(botToken))
	return &Validator{secretKey: mac.Sum(nil), maxAge: maxAge, now: time.Now}
}

// Validate verifica a assinatura HMAC-SHA256 do initData e retorna o usuário.
func (v *Validator) Validate(initData string) (User, error) {
	values, err := url.ParseQuery(initData)
	if err != nil {
		return User{}, err
	}
	hash := values.Get("hash")
	if hash == "" {
		return User{}, ErrMissingHash
	}

	keys := make([]string, 0, len(values))
	for k := range values {
		if k == "hash" {
			continue
		}
		keys = append(keys, k)
	}
	sort.Strings(keys)
	pairs := make([]string, 0, len(keys))
	for _, k := range keys {
		pairs = append(pairs, k+"="+values.Get(k))
	}
	dataCheck := strings.Join(pairs, "\n")

	mac := hmac.New(sha256.New, v.secretKey)
	mac.Write([]byte(dataCheck))
	expected := mac.Sum(nil)
	got, err := hex.DecodeString(hash)
	if err != nil || !hmac.Equal(expected, got) {
		return User{}, ErrBadHash
	}

	if v.maxAge > 0 {
		ts, err := strconv.ParseInt(values.Get("auth_date"), 10, 64)
		if err != nil || v.now().Sub(time.Unix(ts, 0)) > v.maxAge {
			return User{}, ErrExpired
		}
	}

	raw := values.Get("user")
	if raw == "" {
		return User{}, ErrNoUser
	}
	var u User
	if err := json.Unmarshal([]byte(raw), &u); err != nil || u.ID == 0 {
		return User{}, ErrNoUser
	}
	return u, nil
}
