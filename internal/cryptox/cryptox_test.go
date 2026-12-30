package cryptox

import (
	"strings"
	"testing"
)

func TestPasswordHashAndCheck(t *testing.T) {
	hash, err := HashPassword("Abcd1234")
	if err != nil {
		t.Fatalf("hash: %v", err)
	}
	if hash == "Abcd1234" || strings.Contains(hash, "Abcd1234") {
		t.Fatal("hash must not contain plaintext")
	}
	if !CheckPassword(hash, "Abcd1234") {
		t.Fatal("correct password rejected")
	}
	if CheckPassword(hash, "Abcd12345") {
		t.Fatal("wrong password accepted")
	}
	if CheckPassword("not-a-bcrypt-hash", "Abcd1234") {
		t.Fatal("malformed hash accepted")
	}
}

func TestValidatePassword(t *testing.T) {
	cases := []struct {
		pw string
		ok bool
	}{
		{"Abcd1234", true},
		{"12345678a", true},
		{"短密码1", false},
		{"abcdefgh", false},
		{"12345678", false},
		{"", false},
		{"中文密码测试123", true},
	}
	for _, c := range cases {
		err := ValidatePassword(c.pw)
		if c.ok && err != nil {
			t.Errorf("ValidatePassword(%q) unexpected error: %v", c.pw, err)
		}
		if !c.ok && err == nil {
			t.Errorf("ValidatePassword(%q) expected error", c.pw)
		}
	}
}

func TestEncryptDecryptRoundTrip(t *testing.T) {
	secret := "0123456789abcdef0123456789abcdef"
	plain := "p@ssw0rd-中文-🔒"
	blob1, err := Encrypt(secret, plain)
	if err != nil {
		t.Fatalf("encrypt: %v", err)
	}
	if strings.Contains(string(blob1), plain) {
		t.Fatal("ciphertext contains plaintext")
	}
	blob2, err := Encrypt(secret, plain)
	if err != nil {
		t.Fatalf("encrypt 2: %v", err)
	}
	if string(blob1) == string(blob2) {
		t.Fatal("random nonce expected, ciphertexts should differ")
	}
	got, err := Decrypt(secret, blob1)
	if err != nil {
		t.Fatalf("decrypt: %v", err)
	}
	if got != plain {
		t.Fatalf("got %q want %q", got, plain)
	}
	if _, err := Decrypt("another-secret-key", blob1); err == nil {
		t.Fatal("decrypt with wrong key should fail")
	}
	if _, err := Decrypt(secret, []byte("short")); err == nil {
		t.Fatal("decrypt short blob should fail")
	}
	tampered := append([]byte(nil), blob1...)
	tampered[len(tampered)-1] ^= 0xff
	if _, err := Decrypt(secret, tampered); err == nil {
		t.Fatal("tampered ciphertext should fail authentication")
	}
}

func TestRandomTokenAndSecretKey(t *testing.T) {
	tok, err := RandomToken(16)
	if err != nil {
		t.Fatalf("token: %v", err)
	}
	if len(tok) != 32 {
		t.Fatalf("token len = %d, want 32", len(tok))
	}
	if !ValidateSecretKey(tok) {
		t.Fatal("random token should be a valid secret key")
	}
	for _, bad := range []string{"", "short", strings.Repeat("z", 40), "not-hex-" + strings.Repeat("0", 30)} {
		if ValidateSecretKey(bad) {
			t.Errorf("secret key %q should be invalid", bad)
		}
	}
}
