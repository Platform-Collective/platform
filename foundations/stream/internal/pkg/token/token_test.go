// Copyright © 2025 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.

package token_test

import (
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"github.com/hcengineering/stream/internal/pkg/token"
	"github.com/stretchr/testify/require"
)

func Test_GenerateSimpleServiceToken(t *testing.T) {
	var _, err = token.NewToken("secret", "ws", "stream")
	require.NoError(t, err)
}

func Test_ParseSimpleServiceToken(t *testing.T) {
	const secret = "secret"
	tokenString, err := token.NewToken(secret, "ws", "stream")
	require.NoError(t, err)
	tok, err := token.Decode(secret, tokenString)
	require.NoError(t, err)
	require.Equal(t, "ws", tok.Workspace)
	require.Equal(t, "stream", tok.Extra["service"])
}

func Test_DecodeLegacyServiceToken(t *testing.T) {
	const secret = "test-key"
	// Older Stream releases serialized the embedded, nil claims map as a named field.
	raw, err := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"MapClaims": nil,
		"account":   "legacy-account",
		"workspace": "legacy-workspace",
		"extra":     map[string]string{"service": "stream"},
	}).SignedString([]byte(secret))
	require.NoError(t, err)

	tok, err := token.Decode(secret, raw)
	require.NoError(t, err)
	require.Equal(t, "legacy-account", tok.Account)
	require.Equal(t, "legacy-workspace", tok.Workspace)
	require.Equal(t, "stream", tok.Extra["service"])
}

func Test_DecodeTokenTimeClaims(t *testing.T) {
	const secret = "test-key"
	now := time.Now()

	for _, tc := range []struct {
		name  string
		exp   time.Time
		nbf   time.Time
		error error
	}{
		{"expired", now.Add(-time.Minute), now.Add(-time.Hour), jwt.ErrTokenExpired},
		{"not yet valid", now.Add(time.Hour), now.Add(time.Minute), jwt.ErrTokenNotValidYet},
		{"valid", now.Add(time.Hour), now.Add(-time.Minute), nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw, err := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
				"exp": tc.exp.Unix(),
				"nbf": tc.nbf.Unix(),
			}).SignedString([]byte(secret))
			require.NoError(t, err)

			_, err = token.Decode(secret, raw)
			require.ErrorIs(t, err, tc.error)
		})
	}
}
