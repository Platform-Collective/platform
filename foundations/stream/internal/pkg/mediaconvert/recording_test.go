// SPDX-License-Identifier: EPL-2.0

package mediaconvert

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/pkg/errors"

	"github.com/hcengineering/stream/internal/pkg/config"
	"github.com/hcengineering/stream/internal/pkg/storage"
	"github.com/tus/tusd/v2/pkg/handler"
	"github.com/tus/tusd/v2/pkg/memorylocker"
	"go.uber.org/zap"
)

// The tests below cover the opt-in recovery protocol. recording_legacy_test.go pins the upload
// handling without it.

// recordingStorage is a controllable multipart backend for a recovery upload.
type recordingStorage struct {
	storage.Storage
	parts                map[int][]byte
	object               []byte
	partCalls            int
	completeCalls        int
	cancelCalls          int
	failPart             bool
	failComplete         bool
	failFirstCancel      bool
	lostCompleteResponse bool
	beforePart           func()
	beforeComplete       func(context.Context)
}

func (s *recordingStorage) MultipartUploadStart(context.Context, string, string) (string, error) {
	return "multipart", nil
}

func (s *recordingStorage) MultipartUploadPart(ctx context.Context, name, id string, number int, data []byte) (*storage.MultipartPart, error) {
	s.partCalls++
	if s.beforePart != nil {
		s.beforePart()
	}
	if s.failPart {
		return nil, errors.New("part failed")
	}
	s.parts[number] = bytes.Clone(data)
	return &storage.MultipartPart{PartNumber: number, ETag: strconv.Itoa(number)}, nil
}

func (s *recordingStorage) MultipartUploadComplete(ctx context.Context, name, id string, parts []storage.MultipartPart) error {
	s.completeCalls++
	if s.beforeComplete != nil {
		s.beforeComplete(ctx)
	}
	if s.failComplete {
		return errors.New("complete failed")
	}
	s.object = nil
	for _, part := range parts {
		s.object = append(s.object, s.parts[part.PartNumber]...)
	}
	if s.lostCompleteResponse {
		return errors.New("completion response lost")
	}
	return nil
}

func (s *recordingStorage) MultipartUploadCancel(context.Context, string, string) error {
	s.cancelCalls++
	if s.failFirstCancel && s.cancelCalls == 1 {
		return errors.New("cancel failed")
	}
	return nil
}

func (s *recordingStorage) StatFile(context.Context, string) (*storage.BlobInfo, error) {
	if s.object == nil {
		return nil, errors.New("not found")
	}
	return &storage.BlobInfo{Size: int64(len(s.object))}, nil
}

// newRecoveryRecording creates a recovery upload in front of a controllable backend.
func newRecoveryRecording(t *testing.T) (*recoveryUpload, *recordingStorage, context.Context) {
	t.Helper()
	ctx := recordingContext(t)
	stg := &recordingStorage{parts: make(map[int][]byte)}
	info := handler.FileInfo{ID: "recording", SizeIsDeferred: true}
	multipart, err := NewMultipartUpload(ctx, stg, info, "video/webm")
	if err != nil {
		t.Fatal(err)
	}
	w := &recoveryUpload{
		info: info, multipart: multipart, storage: stg, logger: zap.NewNop(),
		done: make(chan struct{}), lastActivity: time.Now(),
	}
	return w, stg, ctx
}

func TestFailedPartRetainsBytesAndBoundsFurtherAcceptance(t *testing.T) {
	w, stg, ctx := newRecoveryRecording(t)
	data := bytes.Repeat([]byte{7}, minPartSize+13)
	stg.failPart = true
	if n, err := w.WriteChunk(ctx, 0, bytes.NewReader(data)); n != int64(len(data)) || err != nil {
		t.Fatalf("initial accepted write: %d, %v", n, err)
	}
	for i := 0; i < 30; i++ {
		if n, err := w.WriteChunk(ctx, int64(len(data)), bytes.NewReader(data)); n != 0 || err == nil {
			t.Fatalf("blocked write accepted %d bytes: %v", n, err)
		}
		if w.multipart.buffer.Len() != len(data) || w.info.Offset != int64(len(data)) {
			t.Fatal("failed parts grew the buffer or offset")
		}
	}
	stg.failPart = false
	if err := w.DeclareLength(ctx, int64(len(data))); err != nil {
		t.Fatal(err)
	}
	if err := w.FinishUpload(ctx); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(stg.object, data) {
		t.Fatal("completed bytes differ")
	}
	if len(w.multipart.parts) != 2 {
		t.Fatal("part list differs")
	}
}

func TestWriteRejectsUnacceptedBytes(t *testing.T) {
	t.Run("context canceled after read", func(t *testing.T) {
		w, _, parent := newRecoveryRecording(t)
		ctx, cancel := context.WithCancel(parent)
		reader := &cancelOnEOF{Reader: bytes.NewReader([]byte("data")), cancel: cancel}
		n, err := w.WriteChunk(ctx, 0, reader)
		if n != 0 || err == nil || w.info.Offset != 0 {
			t.Fatalf("accepted canceled body: %d, %v", n, err)
		}
	})
	t.Run("context canceled after retrying a pending part", func(t *testing.T) {
		w, stg, ctx := newRecoveryRecording(t)
		stg.failPart = true
		data := bytes.Repeat([]byte{1}, minPartSize)
		if _, err := w.WriteChunk(ctx, 0, bytes.NewReader(data)); err != nil {
			t.Fatal(err)
		}
		ctx, cancel := context.WithCancel(ctx)
		stg.failPart = false
		stg.beforePart = cancel
		n, err := w.WriteChunk(ctx, int64(len(data)), bytes.NewReader([]byte("later")))
		if n != 0 || err == nil || w.info.Offset != int64(len(data)) {
			t.Fatal("accepted canceled append")
		}
	})
	t.Run("terminated", func(t *testing.T) {
		w, _, ctx := newRecoveryRecording(t)
		if err := w.Terminate(ctx); err != nil {
			t.Fatal(err)
		}
		n, err := w.WriteChunk(ctx, 0, bytes.NewReader([]byte("late")))
		if n != 0 || err == nil || w.info.Offset != 0 {
			t.Fatal("accepted terminated write")
		}
		if err := w.Terminate(ctx); err != nil {
			t.Fatal(err)
		}
	})
}

type cancelOnEOF struct {
	io.Reader
	cancel context.CancelFunc
}

func (r *cancelOnEOF) Read(p []byte) (int, error) {
	n, err := r.Reader.Read(p)
	if err == io.EOF {
		r.cancel()
	}
	return n, err
}

func TestCompleteRetryDoesNotDuplicateFinalPart(t *testing.T) {
	w, stg, ctx := newRecoveryRecording(t)
	data := []byte("final part")
	if n, err := w.multipart.append(ctx, data); n != len(data) || err != nil {
		t.Fatalf("append: %d, %v", n, err)
	}
	stg.failComplete = true
	if err := w.multipart.complete(ctx); err == nil {
		t.Fatal("expected failed complete")
	}
	stg.failComplete = false
	if err := w.multipart.complete(ctx); err != nil {
		t.Fatal(err)
	}
	if err := w.multipart.complete(ctx); err != nil {
		t.Fatal(err)
	}
	if stg.partCalls != 1 || len(w.multipart.parts) != 1 || !bytes.Equal(stg.object, data) {
		t.Fatal("completion retried the tail or duplicated parts")
	}
}

// recoveryHTTP puts a prepared upload in front of the tus handler, with the locker of recovery mode.
func recoveryHTTP(t *testing.T, w *recoveryUpload, ctx context.Context) (*StreamCoordinator, http.Handler) {
	t.Helper()
	coordinator := NewStreamCoordinator(ctx, &config.Config{
		Timeout: time.Minute, RecordingRecoveryEnabled: true, RecordingRecoveryAcknowledged: true,
		EndpointURL: &url.URL{Scheme: "datalake", Host: "localhost"},
	})
	coordinator.streams.Store(w.info.ID, w)
	composer := handler.NewStoreComposer()
	composer.UseCore(coordinator)
	composer.UseTerminater(coordinator)
	composer.UseLengthDeferrer(coordinator)
	memorylocker.New().UseIn(composer)
	h, err := handler.NewHandler(handler.Config{BasePath: "/recording/", StoreComposer: composer, DisableDownload: true})
	if err != nil {
		t.Fatal(err)
	}
	return coordinator, http.StripPrefix("/recording/", h)
}

func TestHTTPCompletionVisibility(t *testing.T) {
	for _, failure := range []string{"complete", "part", "empty", "lost response", "success"} {
		t.Run(failure, func(t *testing.T) {
			w, stg, ctx := newRecoveryRecording(t)
			coordinator, h := recoveryHTTP(t, w, ctx)
			data := []byte("full recording including final bytes")
			if failure == "part" {
				data = bytes.Repeat([]byte{3}, minPartSize)
			}
			if failure == "empty" {
				data = nil
			}
			stg.failComplete = failure == "complete"
			stg.failPart = failure == "part"
			stg.lostCompleteResponse = failure == "lost response"
			patch := serveRecording(h, w.info.ID, http.MethodPatch, map[string]string{
				"Upload-Offset": "0", "Upload-Length": strconv.Itoa(len(data)),
			}, data)
			head := serveRecording(h, w.info.ID, http.MethodHead, nil, nil)
			if failure == "success" || failure == "lost response" {
				if patch.Code != http.StatusNoContent || head.Code != http.StatusOK {
					t.Fatalf("PATCH/HEAD: %d/%d: %s", patch.Code, head.Code, patch.Body)
				}
				if head.Header().Get("Upload-Offset") != strconv.Itoa(len(data)) || !bytes.Equal(stg.object, data) {
					t.Fatal("HEAD reported success without the exact downloadable object")
				}
				if w.multipart.buffer.Len() != 0 || w.multipart.buffer.Cap() != 0 {
					t.Fatalf("completed upload retained recording data: len=%d cap=%d", w.multipart.buffer.Len(), w.multipart.buffer.Cap())
				}
				if err := w.FinishUpload(ctx); err != nil {
					t.Fatal(err)
				}
				if err := w.Terminate(ctx); err != nil {
					t.Fatal(err)
				}
				if stg.cancelCalls != 0 {
					t.Fatal("aborted completed object")
				}
			} else {
				if stg.cancelCalls != 0 {
					t.Fatal("failed completion aborted before expiry")
				}
				if patch.Code < 400 || head.Code != http.StatusNotFound {
					t.Fatalf("failed final PATCH is visible as success: %d/%d", patch.Code, head.Code)
				}
				if _, err := coordinator.GetUpload(ctx, w.info.ID); !errors.Is(err, handler.ErrNotFound) {
					t.Fatalf("failed upload remains visible: %v", err)
				}
			}
		})
	}
}

func TestCoordinatorMissingAndUnsupportedBackend(t *testing.T) {
	ctx := recordingContext(t)
	coordinator := NewStreamCoordinator(ctx, &config.Config{
		RecordingRecoveryEnabled: true, RecordingRecoveryAcknowledged: true, EndpointURL: &url.URL{Scheme: "datalake", Host: "localhost"},
	})
	if _, err := coordinator.GetUpload(ctx, "missing"); !errors.Is(err, handler.ErrNotFound) {
		t.Fatal(err)
	}
	for _, endpoint := range []*url.URL{nil, {Scheme: "s3", Host: "localhost"}} {
		coordinator.conf.EndpointURL = endpoint
		_, err := coordinator.NewUpload(ctx, handler.FileInfo{MetaData: handler.MetaData{
			"width": "100", "height": "200", "contentType": "video/webm", "workspace": "workspace",
		}})
		if err == nil {
			t.Fatal("unsupported backend accepted")
		}
	}
}

func TestTerminateDoesNotBlockOnRequestBodyAndWriteCannotAppendAfterIt(t *testing.T) {
	w, _, ctx := newRecoveryRecording(t)
	reader, writer := io.Pipe()
	finished := make(chan struct{})
	go func() {
		defer close(finished)
		n, err := w.WriteChunk(ctx, 0, reader)
		if n != 0 || err == nil {
			t.Errorf("stale body accepted: %d, %v", n, err)
		}
	}()
	if err := w.Terminate(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := writer.Write([]byte("stale bytes")); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	select {
	case <-finished:
	case <-time.After(time.Second):
		t.Fatal("body or termination held the lifecycle lock")
	}
}

func TestCompletionAcrossInactivityTimeout(t *testing.T) {
	w, stg, ctx := newRecoveryRecording(t)
	coordinator, h := recoveryHTTP(t, w, ctx)
	const timeout = 500 * time.Millisecond
	coordinator.conf.Timeout = timeout
	coordinator.manageRecoveryTimeout(w)

	// Keep the backend busy past the upload's inactivity deadline.
	stg.beforeComplete = func(context.Context) { time.Sleep(2 * timeout) }
	data := []byte("recording")
	offset := strconv.Itoa(len(data))
	patch := serveRecording(h, w.info.ID, http.MethodPatch, map[string]string{
		"Upload-Offset": "0", "Upload-Length": offset,
	}, data)
	if patch.Code != http.StatusNoContent || !bytes.Equal(stg.object, data) {
		t.Fatalf("final PATCH: %d: %s", patch.Code, patch.Body)
	}

	head := serveRecording(h, w.info.ID, http.MethodHead, nil, nil)
	if head.Code != http.StatusOK || head.Header().Get("Upload-Offset") != offset {
		t.Fatalf("HEAD after successful completion: %d: %s", head.Code, head.Body)
	}
	w.mu.Lock()
	retentionEnd := w.completedAt.Add(timeout)
	w.mu.Unlock()
	waitFor(t, func() bool { _, ok := coordinator.streams.Load(w.info.ID); return !ok }, "completed upload did not expire")
	if time.Now().Before(retentionEnd) {
		t.Fatal("completed upload expired before the confirmation window elapsed")
	}
	if head := serveRecording(h, w.info.ID, http.MethodHead, nil, nil); head.Code != http.StatusNotFound {
		t.Fatalf("HEAD after completion retention elapsed: %d: %s", head.Code, head.Body)
	}
	if stg.cancelCalls != 0 || !bytes.Equal(stg.object, data) {
		t.Fatal("expiry affected the completed object")
	}
}

func TestTimeoutRefreshAndCompletedRetention(t *testing.T) {
	w, _, ctx := newRecoveryRecording(t)
	coordinator := NewStreamCoordinator(ctx, &config.Config{
		Timeout: 80 * time.Millisecond, RecordingRecoveryEnabled: true, RecordingRecoveryAcknowledged: true,
		EndpointURL: &url.URL{Scheme: "datalake", Host: "localhost"},
	})
	coordinator.streams.Store(w.info.ID, w)
	coordinator.manageRecoveryTimeout(w)
	// A request that refreshes the activity crosses the original deadline. Expiry must recheck the
	// activity after taking the lock.
	w.mu.Lock()
	time.Sleep(100 * time.Millisecond)
	w.lastActivity = time.Now()
	w.mu.Unlock()
	if _, err := coordinator.GetUpload(ctx, w.info.ID); err != nil {
		t.Fatalf("stale timeout expired refreshed upload: %v", err)
	}
	if _, err := w.WriteChunk(ctx, 0, bytes.NewReader([]byte("data"))); err != nil {
		t.Fatal(err)
	}
	if err := w.DeclareLength(ctx, 4); err != nil {
		t.Fatal(err)
	}
	if err := w.FinishUpload(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := coordinator.GetUpload(ctx, w.info.ID); err != nil {
		t.Fatal("completed upload deleted before retry HEAD")
	}
	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) {
		if _, ok := coordinator.streams.Load(w.info.ID); !ok {
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("completed upload never expired")
}

func TestShutdownDoesNotAbortDrainingFinalPatch(t *testing.T) {
	w, stg, ctx := newRecoveryRecording(t)
	mainCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	coordinator, h := recoveryHTTP(t, w, mainCtx)
	coordinator.manageRecoveryTimeout(w)

	reader, writer := io.Pipe()
	defer func() { _ = reader.Close() }()
	defer func() { _ = writer.Close() }()
	data := []byte("recording including final bytes")
	request := httptest.NewRequest(http.MethodPatch, "/recording/"+w.info.ID, reader)
	request.Header.Set("Tus-Resumable", "1.0.0")
	request.Header.Set("Content-Type", "application/offset+octet-stream")
	request.Header.Set("Upload-Offset", "0")
	request.Header.Set("Upload-Length", strconv.Itoa(len(data)))
	response := httptest.NewRecorder()
	finished := make(chan struct{})
	go func() {
		defer close(finished)
		h.ServeHTTP(response, request)
	}()
	// Keep the final PATCH in its body read, where it holds no lock.
	if _, err := writer.Write(data[:9]); err != nil {
		t.Fatal(err)
	}
	cancel()
	// Allow the timeout worker to observe shutdown before releasing the request body.
	time.Sleep(50 * time.Millisecond)
	if _, err := coordinator.GetUpload(request.Context(), w.info.ID); err != nil {
		t.Fatalf("shutdown removed a draining upload: %v", err)
	}
	if _, err := writer.Write(data[9:]); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	select {
	case <-finished:
	case <-time.After(5 * time.Second):
		t.Fatal("final PATCH did not finish during shutdown")
	}
	if response.Code != http.StatusNoContent {
		t.Fatalf("final PATCH failed during shutdown: %d: %s", response.Code, response.Body)
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if stg.cancelCalls != 0 || !w.completed || !bytes.Equal(stg.object, data) {
		t.Fatal("shutdown aborted or lost the completed recording")
	}
}

func TestTerminateSerializesWithBackendWrite(t *testing.T) {
	w, stg, ctx := newRecoveryRecording(t)
	entered := make(chan struct{})
	release := make(chan struct{})
	stg.beforePart = func() { close(entered); <-release }
	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		if _, err := w.WriteChunk(ctx, 0, bytes.NewReader(bytes.Repeat([]byte{1}, minPartSize))); err != nil {
			t.Error(err)
		}
	}()
	<-entered
	go func() {
		defer wg.Done()
		if err := w.Terminate(ctx); err != nil {
			t.Error(err)
		}
	}()
	close(release)
	wg.Wait()
	if stg.cancelCalls != 1 {
		t.Fatal("termination was not idempotent")
	}
}

// Exercise tusd's requestRelease with an actual blocked HTTP body. The interrupted PATCH's
// partial bytes must appear in the next HEAD so that a reconnect resumes at the exact offset.
func TestHTTPLockerReleasesBlockedPatchBeforeHead(t *testing.T) {
	w, _, ctx := newRecoveryRecording(t)
	_, h := recoveryHTTP(t, w, ctx)
	readStarted := make(chan struct{})
	var readOnce sync.Once
	server := httptest.NewServer(http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		if request.Method == http.MethodPatch {
			request.Body = &observedBody{ReadCloser: request.Body, notify: func() { readOnce.Do(func() { close(readStarted) }) }}
		}
		h.ServeHTTP(response, request)
	}))
	defer server.Close()
	client := &http.Client{Timeout: 5 * time.Second}
	reader, writer := io.Pipe()
	defer func() { _ = writer.Close() }()
	request, err := http.NewRequest(http.MethodPatch, server.URL+"/recording/"+w.info.ID, reader)
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Tus-Resumable", "1.0.0")
	request.Header.Set("Content-Type", "application/offset+octet-stream")
	request.Header.Set("Upload-Offset", "0")
	finished := make(chan struct{})
	go func() {
		defer close(finished)
		response, err := client.Do(request)
		if err == nil {
			response.Body.Close()
		}
	}()
	if _, err := writer.Write([]byte("partial")); err != nil {
		t.Fatal(err)
	}
	select {
	case <-readStarted:
	case <-time.After(5 * time.Second):
		t.Fatal("PATCH did not start reading")
	}
	head, err := http.NewRequest(http.MethodHead, server.URL+"/recording/"+w.info.ID, nil)
	if err != nil {
		t.Fatal(err)
	}
	head.Header.Set("Tus-Resumable", "1.0.0")
	response, err := client.Do(head)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK || response.Header.Get("Upload-Offset") != "7" {
		t.Fatalf("HEAD failed to serialize partial body: status=%d offset=%s", response.StatusCode, response.Header.Get("Upload-Offset"))
	}
	writer.Close()
	<-finished
}

type observedBody struct {
	io.ReadCloser
	notify func()
}

func (r *observedBody) Read(data []byte) (int, error) {
	n, err := r.ReadCloser.Read(data)
	if n > 0 {
		r.notify()
	}
	return n, err
}

func TestRecoveryRequiresDeploymentAcknowledgement(t *testing.T) {
	ctx := recordingContext(t)
	conf := &config.Config{
		RecordingRecoveryEnabled: true,
		EndpointURL:              &url.URL{Scheme: "datalake", Host: "localhost"},
	}
	coordinator := NewStreamCoordinator(ctx, conf)
	if coordinator.RecoveryEnabled() {
		t.Fatal("recovery enabled without explicit deployment acknowledgement")
	}
	conf.RecordingRecoveryAcknowledged = true
	coordinator = NewStreamCoordinator(ctx, conf)
	if !coordinator.RecoveryEnabled() {
		t.Fatal("acknowledged recovery did not enable")
	}
}

func TestRecoveryMisconfigurationIsHandledAtStartup(t *testing.T) {
	ctx := recordingContext(t)
	for _, endpoint := range []*url.URL{nil, {Scheme: "s3", Host: "localhost"}} {
		conf := &config.Config{Timeout: time.Minute, RecordingRecoveryEnabled: true, RecordingRecoveryAcknowledged: true, EndpointURL: endpoint}
		coordinator := NewStreamCoordinator(ctx, conf)
		if coordinator.conf.RecordingRecoveryEnabled {
			t.Fatal("unsupported backend left recovery enabled until the first recording")
		}
		if !conf.RecordingRecoveryEnabled {
			t.Fatal("startup changed the caller's configuration")
		}
	}
}

// Completion can legitimately take minutes: recovery bounds it, hides a failed upload from HEAD
// and leaves the abort to expiry.
func TestCompletionDeadlineAndDeferredCleanup(t *testing.T) {
	w, stg, ctx := newRecoveryRecording(t)
	if _, err := w.WriteChunk(ctx, 0, bytes.NewReader([]byte("recording"))); err != nil {
		t.Fatal(err)
	}
	if err := w.DeclareLength(ctx, 9); err != nil {
		t.Fatal(err)
	}
	stg.beforeComplete = func(ctx context.Context) {
		if deadline, bounded := ctx.Deadline(); !bounded || time.Until(deadline) < 2*time.Minute {
			t.Fatal("recovery completion deadline is too short")
		}
	}
	stg.failComplete = true
	if err := w.FinishUpload(ctx); err == nil {
		t.Fatal("expected completion failure")
	}
	if stg.cancelCalls != 0 || w.terminated {
		t.Fatal("ambiguous completion aborted immediately")
	}
	if _, err := w.GetInfo(ctx); !errors.Is(err, handler.ErrNotFound) {
		t.Fatal("failed completion metadata exposed")
	}
	if err := w.Terminate(ctx); err != nil {
		t.Fatal(err)
	}
	if stg.cancelCalls != 1 {
		t.Fatal("expiry cleanup did not cancel multipart")
	}
}

// Expiry does not wait for the request body, but it lets a running backend call finish before the
// abort, so that the abort never races a part upload.
func TestExpiryWaitsForRunningBackendCall(t *testing.T) {
	w, stg, ctx := newRecoveryRecording(t)
	coordinator := NewStreamCoordinator(ctx, &config.Config{
		Timeout: 200 * time.Millisecond, RecordingRecoveryEnabled: true, RecordingRecoveryAcknowledged: true,
		EndpointURL: &url.URL{Scheme: "datalake", Host: "localhost"},
	})
	coordinator.streams.Store(w.info.ID, w)
	coordinator.manageRecoveryTimeout(w)

	entered, release := make(chan struct{}), make(chan struct{})
	stg.beforePart = func() { close(entered); <-release }
	data := bytes.Repeat([]byte{1}, minPartSize)
	w.mu.Lock()
	w.lastActivity = time.Now()
	w.mu.Unlock()
	written := make(chan error, 1)
	go func() {
		_, err := w.WriteChunk(ctx, 0, bytes.NewReader(data))
		written <- err
	}()
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		close(release)
		t.Fatalf("part upload did not reach the backend: %v", <-written)
	}

	// The upload expires while its part upload is blocked in the backend.
	waitFor(t, func() bool {
		w.mu.Lock()
		defer w.mu.Unlock()
		return w.terminated
	}, "upload did not expire")
	if _, err := coordinator.GetUpload(ctx, w.info.ID); !errors.Is(err, handler.ErrNotFound) {
		t.Fatalf("expired upload remains visible: %v", err)
	}
	if stg.cancelCalls != 0 {
		t.Fatalf("expiry aborted a running part upload: %d", stg.cancelCalls)
	}

	close(release)
	if err := <-written; err != nil {
		t.Fatal(err)
	}
	waitFor(t, func() bool { _, ok := coordinator.streams.Load(w.info.ID); return !ok }, "expired upload was not removed")
	if stg.cancelCalls != 1 {
		t.Fatalf("expiry aborted the upload %d times instead of once", stg.cancelCalls)
	}
}

// A DELETE whose abort fails keeps the upload terminated, and the cleanup repeats the abort.
func TestFailedAbortIsRepeatedByCleanup(t *testing.T) {
	w, stg, ctx := newRecoveryRecording(t)
	coordinator := NewStreamCoordinator(ctx, &config.Config{
		Timeout: time.Minute, RecordingRecoveryEnabled: true, RecordingRecoveryAcknowledged: true,
		EndpointURL: &url.URL{Scheme: "datalake", Host: "localhost"},
	})
	coordinator.streams.Store(w.info.ID, w)
	coordinator.manageRecoveryTimeout(w)

	stg.failFirstCancel = true
	if err := w.Terminate(ctx); err == nil {
		t.Fatal("expected the abort to fail")
	}
	waitFor(t, func() bool { _, ok := coordinator.streams.Load(w.info.ID); return !ok }, "terminated upload was not removed")
	if stg.cancelCalls != 2 {
		t.Fatalf("cleanup repeated the failed abort %d times instead of once", stg.cancelCalls-1)
	}
}
