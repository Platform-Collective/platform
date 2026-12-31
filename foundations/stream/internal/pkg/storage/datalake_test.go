// SPDX-License-Identifier: EPL-2.0

package storage

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/hcengineering/stream/internal/pkg/log"
)

// The Datalake client ignores context deadlines unless a caller opted its storage in. Uploads
// without recording recovery keep the behavior of the client's own timeouts.
func TestDatalakeContextDeadlineRequiresOptIn(t *testing.T) {
	for _, optIn := range []bool{false, true} {
		name := "client timeouts"
		if optIn {
			name = "context deadline"
		}
		t.Run(name, func(t *testing.T) {
			// The server answers only when the test releases it.
			released := make(chan struct{})
			var releaseOnce sync.Once
			release := func() { releaseOnce.Do(func() { close(released) }) }
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				<-released
				_, _ = w.Write([]byte(`{"uploadId":"upload"}`))
			}))
			defer server.Close()
			defer release()

			const deadline = 50 * time.Millisecond
			ctx, cancel := context.WithTimeout(log.WithFields(context.Background()), deadline)
			defer cancel()
			stg := NewDatalakeStorage(ctx, server.URL, "workspace", "token").(MultipartStorage)
			if optIn {
				deadlines, ok := stg.(interface{ HonorContextDeadline() })
				if !ok {
					t.Fatal("Datalake storage does not support context deadlines")
				}
				deadlines.HonorContextDeadline()
			}

			type result struct {
				uploadID string
				err      error
			}
			done := make(chan result, 1)
			go func() {
				uploadID, err := stg.MultipartUploadStart(ctx, "object", "video/webm")
				done <- result{uploadID, err}
			}()

			if optIn {
				select {
				case r := <-done:
					if r.err == nil {
						t.Fatal("request ignored the context deadline")
					}
				case <-time.After(5 * time.Second):
					t.Fatal("request waited for the server instead of the context deadline")
				}
				return
			}
			<-ctx.Done()
			// The server answers only after the context deadline passed.
			time.Sleep(deadline)
			release()
			select {
			case r := <-done:
				if r.err != nil || r.uploadID != "upload" {
					t.Fatalf("request was limited by its context without opting in: %q, %v", r.uploadID, r.err)
				}
			case <-time.After(5 * time.Second):
				t.Fatal("request did not return after the server answered")
			}
		})
	}
}
