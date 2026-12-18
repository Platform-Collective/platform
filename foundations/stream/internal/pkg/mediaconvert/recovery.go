// SPDX-License-Identifier: EPL-2.0

package mediaconvert

import (
	"context"
	"io"
	"strconv"
	"sync"
	"time"

	"github.com/pkg/errors"

	"github.com/hcengineering/stream/internal/pkg/log"
	"github.com/hcengineering/stream/internal/pkg/storage"
	"github.com/hcengineering/stream/internal/pkg/tracing"
	"github.com/tus/tusd/v2/pkg/handler"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"
	"go.uber.org/zap"
)

// recoveryUpload is a recording upload with the recovery protocol enabled. Recording bytes go to
// the multipart backend only, and the upload is reported as complete only after the backend
// confirmed the object.
//
// mu guards the in-memory state and is never held across a backend call, so HEAD requests and
// upload lookups do not wait for the backend. op serializes the backend calls of one upload:
// a PATCH, the completion and the abort of an upload never run at the same time.
type recoveryUpload struct {
	op sync.Mutex
	mu sync.Mutex
	// aborted is guarded by op.
	aborted          bool
	logger           *zap.Logger
	info             handler.FileInfo
	storage          storage.Storage
	multipart        *MultipartUpload
	done             chan struct{}
	doneOnce         sync.Once
	terminated       bool
	completed        bool
	finishing        chan struct{}
	completionFailed bool
	lastActivity     time.Time
	completedAt      time.Time
}

var _ handler.Upload = (*recoveryUpload)(nil)
var _ handler.ConcatableUpload = (*recoveryUpload)(nil)
var _ handler.TerminatableUpload = (*recoveryUpload)(nil)
var _ handler.LengthDeclarableUpload = (*recoveryUpload)(nil)

// lookup refreshes the activity timeout and hides uploads that cannot receive more data.
func (w *recoveryUpload) lookup() (handler.Upload, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.terminated || w.completionFailed {
		return nil, handler.ErrNotFound
	}
	w.lastActivity = time.Now()
	return w, nil
}

// WriteChunk reads the request body without holding a lock, so that termination and expiry
// do not wait for a slow client.
func (w *recoveryUpload) WriteChunk(ctx context.Context, offset int64, src io.Reader) (int64, error) {
	ctx, span := tracer.Start(ctx, "WriteChunk", trace.WithAttributes(
		attribute.String("workspace", w.info.MetaData["workspace"]),
		attribute.String("upload_id", w.info.ID),
	))
	defer span.End()

	// The recovery protocol bounds request allocation.
	data, err := io.ReadAll(io.LimitReader(src, 4*minPartSize+1))
	if err != nil {
		tracing.RecordError(span, err)
		return 0, err
	}

	w.op.Lock()
	defer w.op.Unlock()
	w.mu.Lock()
	start := w.info.Offset
	if w.terminated || w.completionFailed {
		w.mu.Unlock()
		return 0, handler.ErrNotFound
	}
	if w.completed || offset != start {
		w.mu.Unlock()
		return 0, errors.New("recording offset mismatch or upload already completed")
	}
	w.mu.Unlock()

	w.logger.Debug("Write Chunk start", zap.Int64("offset", start))
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	n, err := w.multipart.append(ctx, data)

	w.mu.Lock()
	w.info.Offset += int64(n)
	w.lastActivity = time.Now()
	w.logger.Debug("write chunk end", zap.Int64("offset", w.info.Offset), zap.Error(err))
	w.mu.Unlock()
	if err != nil {
		tracing.RecordError(span, err)
		w.logger.Error("multipart upload part failed", zap.Error(err))
	}
	return int64(n), err
}

// DeclareLength sets the final recording length.
func (w *recoveryUpload) DeclareLength(ctx context.Context, length int64) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.terminated || w.completionFailed {
		return handler.ErrNotFound
	}
	if w.completed {
		return errors.New("recording already completed")
	}
	w.info.Size = length
	w.info.SizeIsDeferred = false
	w.logger.Debug("DeclareLength", zap.Int64("size", length), zap.Bool("SizeIsDeferred", w.info.SizeIsDeferred))
	return nil
}

// GetInfo reports the in-memory state and never calls the backend. Only the request that uploads
// the last bytes, the final PATCH of a recording, completes an upload.
func (w *recoveryUpload) GetInfo(ctx context.Context) (handler.FileInfo, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.logger.Debug("GetInfo is executed")
	if w.terminated || w.completionFailed {
		return handler.FileInfo{}, handler.ErrNotFound
	}
	return w.info, nil
}

// GetReader returns nothing: recovery uploads are read from object storage after completion.
func (w *recoveryUpload) GetReader(ctx context.Context) (io.ReadCloser, error) {
	return nil, errors.New("recording download is disabled")
}

// Terminate aborts the upload. It waits for a running backend call of the same upload, so that
// the abort never races a part upload or a completion.
func (w *recoveryUpload) Terminate(ctx context.Context) error {
	ctx, span := tracer.Start(ctx, "Terminate", trace.WithAttributes(
		attribute.String("workspace", w.info.MetaData["workspace"]),
		attribute.String("upload_id", w.info.ID),
	))
	defer span.End()

	w.logger.Debug("terminate upload")
	w.op.Lock()
	defer w.op.Unlock()
	err := w.terminate(ctx)
	if err != nil {
		tracing.RecordError(span, err)
		w.logger.Error("multipart upload cancel failed", zap.Error(err))
	}
	return err
}

// terminate stops the upload and aborts it in the backend. The caller must hold op.
func (w *recoveryUpload) terminate(ctx context.Context) error {
	w.mu.Lock()
	completed := w.completed
	if !completed {
		w.terminated = true
		w.doneOnce.Do(func() { close(w.done) })
	}
	w.mu.Unlock()
	// A completed object stays, and a successful abort is not repeated.
	if completed || w.aborted {
		return nil
	}
	if err := w.multipart.cancel(ctx); err != nil {
		return err
	}
	w.aborted = true
	return nil
}

// ConcatUploads is not used by the recording client.
func (w *recoveryUpload) ConcatUploads(ctx context.Context, partialUploads []handler.Upload) error {
	w.logger.Debug("ConcatUploads was executed, it's not implemented")
	return errors.New("not implemented")
}

// FinishUpload publishes the completed object before making the completion visible to HEAD.
func (w *recoveryUpload) FinishUpload(ctx context.Context) error {
	ctx, span := tracer.Start(ctx, "FinishUpload", trace.WithAttributes(
		attribute.String("workspace", w.info.MetaData["workspace"]),
		attribute.String("upload_id", w.info.ID),
	))
	defer span.End()

	w.op.Lock()
	defer w.op.Unlock()
	w.logger.Debug("finish upload")
	err := w.finish(ctx)
	if err != nil {
		tracing.RecordError(span, err)
		w.logger.Error("multipart upload complete failed", zap.Error(err))
	}
	return err
}

func (w *recoveryUpload) finish(ctx context.Context) error {
	w.mu.Lock()
	if w.terminated {
		w.mu.Unlock()
		return handler.ErrNotFound
	}
	if w.completed {
		w.mu.Unlock()
		return nil
	}
	w.finishing = make(chan struct{})
	w.mu.Unlock()

	finishCtx, cancel := context.WithTimeout(ctx, 3*time.Minute)
	defer cancel()
	err := w.completeConfirmed(finishCtx, ctx)

	w.mu.Lock()
	defer w.mu.Unlock()
	close(w.finishing)
	w.finishing = nil
	if err != nil {
		// Hide incomplete metadata from HEAD, but do not abort a completion that may still be running.
		// Expiry owns cleanup after ambiguous errors.
		w.completionFailed = true
		w.lastActivity = time.Now()
		return err
	}
	w.completed = true
	w.completionFailed = false
	w.completedAt = time.Now()
	w.doneOnce.Do(func() { close(w.done) })
	return nil
}

// completeConfirmed retries the completion and reconciles a lost response. Upload IDs are unique,
// so an object of exactly the recorded size proves that an earlier attempt succeeded.
func (w *recoveryUpload) completeConfirmed(finishCtx, ctx context.Context) error {
	var err error
	for attempt := 0; attempt < 3; attempt++ {
		err = w.multipart.complete(finishCtx)
		if err == nil {
			return nil
		}
		if w.storage != nil && w.multipart.buffer.Len() == 0 && len(w.multipart.parts) > 0 {
			statCtx := finishCtx
			cancel := func() {}
			if finishCtx.Err() != nil {
				// Completion may have outlived the request. Reconcile with an independent bounded stat.
				statCtx, cancel = context.WithTimeout(context.WithoutCancel(ctx), time.Minute)
			}
			info, statErr := w.storage.StatFile(statCtx, w.info.ID)
			cancel()
			if statErr == nil && info.Size == w.info.Offset {
				w.multipart.markCompleted()
				return nil
			}
		}
		if finishCtx.Err() != nil {
			break
		}
		if attempt < 2 {
			select {
			case <-time.After(100 * time.Millisecond):
			case <-finishCtx.Done():
			}
		}
	}
	return err
}

// recordingContentType validates the recording metadata like the legacy upload does.
func recordingContentType(info handler.FileInfo) (string, error) {
	for _, dimension := range []string{"width", "height"} {
		if _, err := strconv.Atoi(info.MetaData[dimension]); err != nil {
			return "", errors.Wrapf(err, "can not parse video %s: %v", dimension, info.MetaData[dimension])
		}
	}
	return extractContentType(info.MetaData["contentType"]), nil
}

// newRecoveryUpload creates an upload that stores the recording in the multipart backend.
func (s *StreamCoordinator) newRecoveryUpload(ctx context.Context, info handler.FileInfo) (handler.Upload, error) {
	if s.conf.EndpointURL == nil || s.conf.EndpointURL.Scheme != "datalake" {
		return nil, errors.New("recording requires a multipart-capable storage backend (datalake)")
	}
	contentType, err := recordingContentType(info)
	if err != nil {
		return nil, err
	}

	s.logger.Sugar().Debugf("initializing uploader for %v", info)
	stg, err := storage.NewStorageByURL(s.mainContext, s.conf.Endpoint(), s.conf.EndpointURL.Scheme, info.MetaData["token"], info.MetaData["workspace"])
	if err != nil {
		s.logger.Error("can not create storage by url", zap.Error(err))
		return nil, errors.Wrapf(err, "can not create storage")
	}
	ms, ok := stg.(storage.MultipartStorage)
	if !ok {
		return nil, errors.New("recording requires a multipart-capable storage backend (datalake)")
	}
	// Recovery bounds its backend operations by context deadlines.
	if d, ok := stg.(storage.DeadlineStorage); ok {
		d.HonorContextDeadline()
	}

	startCtx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	multipart, err := NewMultipartUpload(startCtx, ms, info, contentType)
	if err != nil {
		s.logger.Error("multipart upload failed", zap.Error(err))
		return nil, errors.Wrapf(err, "multipart upload failed")
	}

	w := &recoveryUpload{
		logger:       log.FromContext(s.mainContext).With(zap.String("stream", info.ID)),
		info:         info,
		storage:      stg,
		multipart:    multipart,
		done:         make(chan struct{}),
		lastActivity: time.Now(),
	}
	s.streams.Store(info.ID, w)

	s.manageRecoveryTimeout(w)

	s.logger.Debug("NewUpload", zap.String("done", info.ID))
	return w, nil
}

// manageRecoveryTimeout removes the upload after Timeout without activity. A completed upload
// stays visible for the same duration, so that a client can confirm a completion whose response
// was lost.
func (s *StreamCoordinator) manageRecoveryTimeout(w *recoveryUpload) {
	go func() {
		done := w.done
		for {
			w.mu.Lock()
			activity := w.lastActivity
			if w.completed {
				activity = w.completedAt
			}
			remaining := time.Until(activity.Add(s.conf.Timeout))
			expired := w.terminated || remaining <= 0
			if expired && w.finishing != nil {
				// A successful completion starts a new confirmation window.
				finishing := w.finishing
				w.mu.Unlock()
				select {
				case <-finishing:
					continue
				case <-s.mainContext.Done():
					return
				}
			}
			if expired && !w.completed && !w.terminated {
				// Invalidate under the lock that refreshes the activity, so that no request revives the upload.
				w.terminated = true
				w.doneOnce.Do(func() { close(w.done) })
			}
			w.mu.Unlock()
			if expired {
				s.expire(w)
				return
			}

			timer := time.NewTimer(remaining)
			select {
			case <-done:
				done = nil
			case <-timer.C:
			case <-s.mainContext.Done():
				// HTTP shutdown still drains active PATCHes; leave their uploads available to finish.
				timer.Stop()
				return
			}
			timer.Stop()
		}
	}()
}

// expire aborts the backend upload once no request uses it anymore and forgets the upload.
func (s *StreamCoordinator) expire(w *recoveryUpload) {
	w.op.Lock()
	defer w.op.Unlock()
	if err := w.terminate(context.Background()); err != nil {
		w.logger.Warn("recording upload cleanup failed", zap.Error(err))
	}
	s.streams.Delete(w.info.ID)
}
