// SPDX-License-Identifier: EPL-2.0

package mediaconvert

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/hcengineering/stream/internal/pkg/config"
	"github.com/tus/tusd/v2/pkg/handler"
	"github.com/tus/tusd/v2/pkg/memorylocker"
)

// newRecoveryRecordingService creates an upload through the coordinator with the recovery protocol enabled
// and returns the tus handler in front of it.
func newRecoveryRecordingService(t *testing.T) (*StreamCoordinator, http.Handler, context.Context, handler.Upload, *fakeDatalake) {
	t.Helper()
	ctx := recordingContext(t)
	backend := newFakeDatalake(t)
	coordinator := NewStreamCoordinator(ctx, &config.Config{
		Timeout: time.Minute, Insecure: true, RecordingRecoveryEnabled: true, RecordingRecoveryAcknowledged: true, EndpointURL: backend.url,
	})
	composer := handler.NewStoreComposer()
	composer.UseCore(coordinator)
	composer.UseTerminater(coordinator)
	composer.UseLengthDeferrer(coordinator)
	memorylocker.New().UseIn(composer)
	h, err := handler.NewHandler(handler.Config{BasePath: "/recording/", StoreComposer: composer, DisableDownload: true})
	if err != nil {
		t.Fatal(err)
	}
	upload, err := coordinator.NewUpload(ctx, recordingInfo())
	if err != nil {
		t.Fatal(err)
	}
	return coordinator, http.StripPrefix("/recording/", h), ctx, upload, backend
}

// recorded is the content of the recordings in the tests below.
var recorded = []byte("recording")

func recordingID(t *testing.T, ctx context.Context, upload handler.Upload) string {
	t.Helper()
	info, err := upload.GetInfo(ctx)
	if err != nil {
		t.Fatal(err)
	}
	return info.ID
}

// HEAD reports the in-memory state only: neither a HEAD request nor an upload lookup reaches
// the backend. A recording is completed by its final PATCH, not by HEAD.
func TestHeadDoesNotCompleteUpload(t *testing.T) {
	coordinator, h, ctx, upload, backend := newRecoveryRecordingService(t)
	id := recordingID(t, ctx, upload)
	if _, err := upload.WriteChunk(ctx, 0, bytes.NewReader(recorded)); err != nil {
		t.Fatal(err)
	}
	if err := upload.(handler.LengthDeclarableUpload).DeclareLength(ctx, int64(len(recorded))); err != nil {
		t.Fatal(err)
	}

	response := serveRecording(h, id, http.MethodHead, nil, nil)
	offset := strconv.Itoa(len(recorded))
	if response.Code != http.StatusOK || response.Header().Get("Upload-Offset") != offset || response.Header().Get("Upload-Length") != offset {
		t.Fatalf("HEAD: %d: %s", response.Code, response.Body)
	}
	if _, err := coordinator.GetUpload(ctx, id); err != nil {
		t.Fatal(err)
	}
	if completes, stats := backend.count("complete"), backend.count("stat"); completes != 0 || stats != 0 {
		t.Fatalf("HEAD or lookup reached the backend: complete=%d stat=%d", completes, stats)
	}
}

func TestFinalPatchCompletesUpload(t *testing.T) {
	_, h, ctx, upload, backend := newRecoveryRecordingService(t)
	id := recordingID(t, ctx, upload)

	body := []byte("full recording including final bytes")
	patch := serveRecording(h, id, http.MethodPatch, map[string]string{
		"Upload-Offset": "0", "Upload-Length": strconv.Itoa(len(body)),
	}, body)
	if patch.Code != http.StatusNoContent {
		t.Fatalf("final PATCH: %d: %s", patch.Code, patch.Body)
	}
	head := serveRecording(h, id, http.MethodHead, nil, nil)
	if head.Code != http.StatusOK || head.Header().Get("Upload-Offset") != strconv.Itoa(len(body)) {
		t.Fatalf("HEAD after the final PATCH: %d: %s", head.Code, head.Body)
	}
	if object := backend.object(id); !bytes.Equal(object, body) {
		t.Fatalf("backend object has %d of %d bytes", len(object), len(body))
	}
	if completes, stats := backend.count("complete"), backend.count("stat"); completes != 1 || stats != 0 {
		t.Fatalf("final PATCH completion: complete=%d stat=%d", completes, stats)
	}
}

type blockedCompletion struct {
	coordinator *StreamCoordinator
	handler     http.Handler
	ctx         context.Context
	upload      handler.Upload
	backend     *fakeDatalake
	id          string
	release     func()
	finished    chan error
}

// startBlockedCompletion runs a completion that waits in the backend until release is called.
func startBlockedCompletion(t *testing.T, fail bool) blockedCompletion {
	t.Helper()
	coordinator, h, ctx, upload, backend := newRecoveryRecordingService(t)
	b := blockedCompletion{
		coordinator: coordinator, handler: h, ctx: ctx, upload: upload, backend: backend,
		id: recordingID(t, ctx, upload), finished: make(chan error, 1),
	}
	if _, err := upload.WriteChunk(ctx, 0, bytes.NewReader(recorded)); err != nil {
		t.Fatal(err)
	}
	if err := upload.(handler.LengthDeclarableUpload).DeclareLength(ctx, int64(len(recorded))); err != nil {
		t.Fatal(err)
	}
	backend.setFailure(false, fail, false)
	b.release = backend.blockCompletions(t)
	go func() { b.finished <- upload.FinishUpload(ctx) }()
	waitFor(t, func() bool { return backend.count("complete") == 1 }, "completion did not reach the backend")
	return b
}

// A running completion never delays the lookup or a HEAD request for the same upload. DELETE waits
// for the completion instead of racing it, and concurrent requests never complete twice.
func TestBlockedCompletionDoesNotBlockHead(t *testing.T) {
	for _, fail := range []bool{false, true} {
		name := "completed"
		if fail {
			name = "failed"
		}
		t.Run(name, func(t *testing.T) {
			b := startBlockedCompletion(t, fail)

			var (
				lookupErr error
				headData  *httptest.ResponseRecorder
			)
			lookup, head := make(chan struct{}), make(chan struct{})
			go func() {
				defer close(lookup)
				_, lookupErr = b.coordinator.GetUpload(b.ctx, b.id)
			}()
			go func() {
				defer close(head)
				headData = serveRecording(b.handler, b.id, http.MethodHead, nil, nil)
			}()
			terminated := make(chan error, 1)
			go func() { terminated <- b.upload.(handler.TerminatableUpload).Terminate(b.ctx) }()

			select {
			case err := <-terminated:
				b.release()
				t.Fatalf("DELETE did not wait for the running completion: %v", err)
			case <-time.After(100 * time.Millisecond):
			}
			for _, request := range []struct {
				name     string
				answered <-chan struct{}
			}{{"lookup", lookup}, {"HEAD", head}} {
				select {
				case <-request.answered:
				case <-time.After(2 * time.Second):
					// Let the blocked requests unwind before the handlers are shut down.
					b.release()
					<-lookup
					<-head
					<-terminated
					<-b.finished
					t.Fatalf("%s waited for the blocked completion", request.name)
				}
			}
			if lookupErr != nil {
				t.Fatalf("lookup during the completion: %v", lookupErr)
			}
			if headData.Code != http.StatusOK || headData.Header().Get("Upload-Offset") != strconv.Itoa(len(recorded)) {
				t.Fatalf("HEAD during the completion: %d: %s", headData.Code, headData.Body)
			}

			b.release()
			if err := <-b.finished; (err != nil) != fail {
				t.Fatalf("completion: %v", err)
			}
			if err := <-terminated; err != nil {
				t.Fatalf("DELETE after the completion: %v", err)
			}
			// A failed completion is retried twice before it is reported, and only its upload is aborted.
			wantCompletes, wantAborts := 1, 0
			if fail {
				wantCompletes, wantAborts = 3, 1
			}
			if completes, aborts := b.backend.count("complete"), b.backend.count("abort"); completes != wantCompletes || aborts != wantAborts {
				t.Fatalf("backend calls: complete=%d abort=%d", completes, aborts)
			}
		})
	}
}

// Concurrent completion requests share one backend completion.
func TestConcurrentCompletionIsNotDuplicated(t *testing.T) {
	_, _, ctx, upload, backend := newRecoveryRecordingService(t)
	if _, err := upload.WriteChunk(ctx, 0, bytes.NewReader(recorded)); err != nil {
		t.Fatal(err)
	}
	if err := upload.(handler.LengthDeclarableUpload).DeclareLength(ctx, int64(len(recorded))); err != nil {
		t.Fatal(err)
	}

	release := backend.blockCompletions(t)
	results := make(chan error, 2)
	for range 2 {
		go func() { results <- upload.FinishUpload(ctx) }()
	}
	waitFor(t, func() bool { return backend.count("complete") == 1 }, "completion did not reach the backend")
	release()
	for range 2 {
		if err := <-results; err != nil {
			t.Fatalf("concurrent completion failed: %v", err)
		}
	}
	if completes := backend.count("complete"); completes != 1 {
		t.Fatalf("concurrent requests completed the upload %d times", completes)
	}
}
