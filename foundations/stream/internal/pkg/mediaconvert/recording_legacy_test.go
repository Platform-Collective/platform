// SPDX-License-Identifier: EPL-2.0

package mediaconvert

import (
	"bytes"
	"io"
	"testing"
	"time"

	"github.com/pkg/errors"

	"github.com/hcengineering/stream/internal/pkg/config"
	"github.com/tus/tusd/v2/pkg/handler"
)

// The tests below characterize the upload handling without recording recovery. Deployments keep
// this behavior until they enable the protocol, so it must not change.

func TestRecoveryProtocolIsOptIn(t *testing.T) {
	ctx := recordingContext(t)
	coordinator := NewStreamCoordinator(ctx, &config.Config{Timeout: time.Minute})
	if _, err := coordinator.GetUpload(ctx, "missing"); err == nil || errors.Is(err, handler.ErrNotFound) {
		t.Fatal("default missing-upload response changed")
	}
	upload, err := coordinator.NewUpload(ctx, handler.FileInfo{SizeIsDeferred: true, MetaData: handler.MetaData{
		"width": "100", "height": "200", "contentType": "video/webm", "workspace": "workspace",
	}})
	if err != nil {
		t.Fatal(err)
	}
	// The offset of a write is not validated and the body size is not limited.
	data := bytes.Repeat([]byte{7}, 4*minPartSize+2)
	if n, err := upload.WriteChunk(ctx, 17, bytes.NewReader(data)); n != int64(len(data)) || err != nil {
		t.Fatalf("default offset or request size behavior changed: %d of %d bytes, %v", n, len(data), err)
	}
	reader, err := upload.GetReader(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	got := make([]byte, len(data))
	if _, err := io.ReadFull(reader, got); err != nil || !bytes.Equal(got, data) {
		t.Fatalf("legacy shared pipe changed: %d of %d bytes, %v", len(got), len(data), err)
	}
	if err := upload.FinishUpload(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := reader.Read(make([]byte, 1)); !errors.Is(err, io.EOF) {
		t.Fatalf("legacy shared pipe did not close: %v", err)
	}
}

// A failed part upload is reported for the whole chunk and is not retried: the next write is
// appended behind the lost part and completes as before.
func TestLegacyPartFailureIsNotRetried(t *testing.T) {
	_, ctx, upload, backend := newLegacyUpload(t, time.Minute)
	info, err := upload.GetInfo(ctx)
	if err != nil {
		t.Fatal(err)
	}

	first := bytes.Repeat([]byte{7}, minPartSize)
	backend.setFailure(true, false, false)
	if n, err := upload.WriteChunk(ctx, 0, bytes.NewReader(first)); n != int64(len(first)) || err == nil {
		t.Fatalf("failed part: reported %d of %d bytes, err=%v", n, len(first), err)
	}

	backend.setFailure(false, false, false)
	second := []byte("tail")
	if n, err := upload.WriteChunk(ctx, int64(len(first)), bytes.NewReader(second)); n != int64(len(second)) || err != nil {
		t.Fatalf("write after the failed part: reported %d of %d bytes, err=%v", n, len(second), err)
	}
	if err := upload.FinishUpload(ctx); err != nil {
		t.Fatal(err)
	}

	if parts := backend.count("part"); parts != 2 {
		t.Fatalf("legacy upload retried the failed part: %d part requests instead of 2", parts)
	}
	if object := backend.object(info.ID); !bytes.Equal(object, second) {
		t.Fatalf("legacy object has %d bytes instead of the %d bytes behind the failed part", len(object), len(second))
	}

	// The shared pipe carries every write, independent of the part failure.
	reader, err := upload.GetReader(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	got, err := io.ReadAll(reader)
	if want := append(bytes.Clone(first), second...); err != nil || !bytes.Equal(got, want) {
		t.Fatalf("legacy shared pipe differs: got %d of %d bytes, err=%v", len(got), len(want), err)
	}
}

// Completion is attempted once and without a reconciliation. A failed upload is discarded at once:
// it keeps the previous not-found response and is never aborted.
func TestLegacyFailedCompletionIsDiscarded(t *testing.T) {
	const timeout = time.Second
	coordinator, ctx, upload, backend := newLegacyUpload(t, timeout)
	info, err := upload.GetInfo(ctx)
	if err != nil {
		t.Fatal(err)
	}

	if _, err := upload.WriteChunk(ctx, 0, bytes.NewReader([]byte("recording"))); err != nil {
		t.Fatal(err)
	}
	backend.setFailure(false, true, false)
	if err := upload.FinishUpload(ctx); err == nil {
		t.Fatal("expected the completion to fail")
	}

	if completes, stats := backend.count("complete"), backend.count("stat"); completes != 1 || stats != 0 {
		t.Fatalf("legacy completion was retried or reconciled: complete=%d stat=%d", completes, stats)
	}

	waitFor(t, func() bool { _, err := coordinator.GetUpload(ctx, info.ID); return err != nil }, "failed upload was not discarded")
	if _, err := coordinator.GetUpload(ctx, info.ID); errors.Is(err, handler.ErrNotFound) {
		t.Fatalf("legacy not-found response changed: %v", err)
	}

	time.Sleep(2 * timeout)
	if aborts := backend.count("abort"); aborts != 0 {
		t.Fatalf("legacy timeout aborted a failed upload: %d", aborts)
	}
}

// An upload that is not used for Timeout is aborted once and discarded with the previous response.
func TestLegacyTimeoutAbortsUpload(t *testing.T) {
	coordinator, ctx, upload, backend := newLegacyUpload(t, 100*time.Millisecond)
	info, err := upload.GetInfo(ctx)
	if err != nil {
		t.Fatal(err)
	}

	// A lookup would refresh the legacy timeout, so the test watches the upload registry instead.
	waitFor(t, func() bool { _, ok := coordinator.streams.Load(info.ID); return !ok }, "timed-out upload was not discarded")
	if _, err := coordinator.GetUpload(ctx, info.ID); err == nil || errors.Is(err, handler.ErrNotFound) {
		t.Fatalf("legacy not-found response changed: %v", err)
	}
	if aborts := backend.count("abort"); aborts != 1 {
		t.Fatalf("legacy timeout aborted the upload %d times instead of once", aborts)
	}
}
