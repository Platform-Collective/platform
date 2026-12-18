// SPDX-License-Identifier: EPL-2.0

package config

import "testing"

func TestSecureModeRequiresNonBlankSecret(t *testing.T) {
	for _, test := range []struct {
		name   string
		secret string
	}{
		{name: "missing"},
		{name: "empty", secret: ""},
		{name: "whitespace", secret: "   "},
	} {
		t.Run(test.name, func(t *testing.T) {
			t.Setenv("STREAM_SERVER_SECRET", test.secret)
			t.Setenv("STREAM_INSECURE", "false")
			if _, err := FromEnv(); err == nil {
				t.Fatal("expected secure configuration to reject a blank secret")
			}
		})
	}
}
