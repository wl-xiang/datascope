package cryptox

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"strings"
	"unicode"

	"golang.org/x/crypto/bcrypt"
)

// BcryptCost is the work factor for user password hashes (NFR-SEC-01).
const BcryptCost = 12

func HashPassword(pw string) (string, error) {
	b, err := bcrypt.GenerateFromPassword([]byte(pw), BcryptCost)
	if err != nil {
		return "", err
	}
	return string(b), nil
}

func CheckPassword(hash, pw string) bool {
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(pw)) == nil
}

// dummyHash is compared against when a username does not exist so login timing
// stays roughly constant.
var dummyHash, _ = bcrypt.GenerateFromPassword([]byte("datascope-dummy-password"), BcryptCost)

// DummyCheck burns the same bcrypt work as a real password check.
func DummyCheck(pw string) {
	_ = bcrypt.CompareHashAndPassword(dummyHash, []byte(pw))
}

// ValidatePassword checks FR-USER-07: >= 8 chars, at least one letter and one digit.
func ValidatePassword(pw string) error {
	if len([]rune(pw)) < 8 {
		return errors.New("密码至少需要 8 位")
	}
	var hasLetter, hasDigit bool
	for _, r := range pw {
		if unicode.IsLetter(r) {
			hasLetter = true
		}
		if unicode.IsDigit(r) {
			hasDigit = true
		}
	}
	if !hasLetter || !hasDigit {
		return errors.New("密码必须同时包含字母和数字")
	}
	return nil
}

func deriveKey(secret string) []byte {
	sum := sha256.Sum256([]byte(secret))
	return sum[:]
}

// Encrypt encrypts plaintext with AES-256-GCM, returning nonce||ciphertext.
func Encrypt(secret, plaintext string) ([]byte, error) {
	block, err := aes.NewCipher(deriveKey(secret))
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, err
	}
	out := gcm.Seal(nonce, nonce, []byte(plaintext), nil)
	return out, nil
}

// Decrypt reverses Encrypt.
func Decrypt(secret string, blob []byte) (string, error) {
	block, err := aes.NewCipher(deriveKey(secret))
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	ns := gcm.NonceSize()
	if len(blob) < ns {
		return "", errors.New("密文格式无效")
	}
	plain, err := gcm.Open(nil, blob[:ns], blob[ns:], nil)
	if err != nil {
		return "", errors.New("连接密码解密失败，secret_key 可能已更换")
	}
	return string(plain), nil
}

// RandomToken returns n random bytes hex encoded (2n chars).
func RandomToken(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

// ValidateSecretKey checks the secret_key looks sane (hex, >= 32 chars).
func ValidateSecretKey(k string) bool {
	if len(strings.TrimSpace(k)) < 32 {
		return false
	}
	_, err := hex.DecodeString(strings.TrimSpace(k))
	return err == nil
}
