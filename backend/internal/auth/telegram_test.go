package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"
)

func sign(token string, values url.Values) string {
	secret := hmac.New(sha256.New, []byte("WebAppData"))
	secret.Write([]byte(token))
	keys := make([]string, 0, len(values))
	for k := range values {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	pairs := make([]string, 0, len(keys))
	for _, k := range keys {
		pairs = append(pairs, k+"="+values.Get(k))
	}
	mac := hmac.New(sha256.New, secret.Sum(nil))
	mac.Write([]byte(strings.Join(pairs, "\n")))
	values.Set("hash", hex.EncodeToString(mac.Sum(nil)))
	return values.Encode()
}

func TestValidate(t *testing.T) {
	const token = "123:ABC"
	now := time.Now()
	vals := url.Values{}
	vals.Set("auth_date", strconv.FormatInt(now.Unix(), 10))
	vals.Set("query_id", "AAA")
	vals.Set("user", `{"id":42,"first_name":"Ana","username":"ana"}`)
	initData := sign(token, vals)

	v := NewValidator(token, time.Hour)
	u, err := v.Validate(initData)
	if err != nil {
		t.Fatal(err)
	}
	if u.ID != 42 || u.DisplayName() != "Ana" {
		t.Fatalf("usuário inesperado: %+v", u)
	}

	if _, err := NewValidator("outro:token", time.Hour).Validate(initData); err != ErrBadHash {
		t.Fatalf("esperava ErrBadHash, got %v", err)
	}

	v.now = func() time.Time { return now.Add(2 * time.Hour) }
	if _, err := v.Validate(initData); err != ErrExpired {
		t.Fatalf("esperava ErrExpired, got %v", err)
	}
}
