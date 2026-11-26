// SPDX-License-Identifier: EPL-2.0

package mediaconvert

import (
	"bytes"
	"context"
	"time"

	"github.com/pkg/errors"

	"go.uber.org/zap"
)

// The methods below serve recoveryUpload only. The legacy Stream keeps using
// Write, Complete and Terminate of the same type.

// append stores data in the bounded buffer and uploads every full part. A failed part stays in
// the buffer and is retried by the next append or completion, so only accepted bytes are reported.
func (w *MultipartUpload) append(ctx context.Context, data []byte) (int, error) {
	if w.terminated || w.completed {
		return 0, errors.New("upload already terminated or completed")
	}
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	if err := w.flush(ctx); err != nil {
		return 0, err
	}
	if len(data) > 4*minPartSize-w.buffer.Len() {
		return 0, errors.New("recording multipart buffer limit exceeded")
	}
	// The context may have been canceled while retrying the previous part.
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	n, err := w.buffer.Write(data)
	w.bytesWritten += int64(n)
	if err != nil {
		return n, err
	}
	// Accepted bytes stay in memory until the pending part can be uploaded. Report them as written:
	// tusd then runs the completion for a final PATCH, which retries the part, instead of answering
	// with an error before the completion runs.
	if err := w.flush(ctx); err != nil {
		w.logger.Warn("multipart flush deferred", zap.Error(err))
	}
	return n, nil
}

func (w *MultipartUpload) flush(ctx context.Context) error {
	for w.buffer.Len() >= minPartSize {
		if err := w.uploadPart(ctx, minPartSize); err != nil {
			return err
		}
	}
	return nil
}

// uploadPart sends the first size bytes of the buffer as the next part and consumes them only on success.
func (w *MultipartUpload) uploadPart(ctx context.Context, size int) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	part, err := w.storage.MultipartUploadPart(ctx, w.objectName, w.uploadID, w.nextPartNum, w.buffer.Bytes()[:size])
	if err != nil {
		w.logger.Error("multipart upload part failed", zap.Int("partNumber", w.nextPartNum), zap.Error(err))
		return errors.Wrap(err, "failed to upload part")
	}
	w.buffer.Next(size)
	w.bytesUploaded += int64(size)
	w.parts = append(w.parts, *part)
	w.nextPartNum++
	return nil
}

// complete uploads the remaining bytes as the final part and completes the multipart upload.
func (w *MultipartUpload) complete(ctx context.Context) error {
	if w.completed {
		return nil
	}
	if w.terminated {
		return errors.New("cannot complete terminated upload")
	}

	w.logger.Debug("finishing multipart upload", zap.Int("parts", len(w.parts)))

	if err := w.flush(ctx); err != nil {
		return err
	}
	if w.buffer.Len() > 0 {
		if err := w.uploadPart(ctx, w.buffer.Len()); err != nil {
			return err
		}
	}

	if len(w.parts) == 0 {
		w.logger.Warn("cannot complete upload with no parts")
		return errors.New("cannot complete upload with no parts")
	}

	if err := w.storage.MultipartUploadComplete(ctx, w.objectName, w.uploadID, w.parts); err != nil {
		w.logger.Error("multipart upload complete failed", zap.Error(err))
		return errors.Wrap(err, "failed to complete multipart upload")
	}

	w.markCompleted()
	w.logger.Info(
		"multipart upload completed",
		zap.Int64("bytesUploaded", w.bytesUploaded),
		zap.Int64("bytesWritten", w.bytesWritten),
	)

	return nil
}

// cancel aborts the multipart upload in the backend and releases the buffered bytes. It also runs
// for an upload that was already terminated, so that a failed abort can be repeated.
func (w *MultipartUpload) cancel(ctx context.Context) error {
	if w.completed {
		return nil
	}
	w.terminated = true
	w.buffer = bytes.NewBuffer(nil)

	w.logger.Debug("terminating multipart upload", zap.Int("parts", len(w.parts)))

	// Keep the request values of a canceled context, but bound the abort independently of it.
	cancelCtx := ctx
	if ctx.Err() != nil {
		cancelCtx = context.WithoutCancel(ctx)
	}
	cancelCtx, cancel := context.WithTimeout(cancelCtx, 30*time.Second)
	defer cancel()

	if err := w.storage.MultipartUploadCancel(cancelCtx, w.objectName, w.uploadID); err != nil {
		w.logger.Error("multipart upload cancel failed", zap.Error(err))
		return errors.Wrap(err, "failed to cancel multipart upload")
	}

	w.logger.Debug("multipart upload terminated", zap.Int("parts", len(w.parts)))

	return nil
}

// markCompleted releases the recording buffer once the object exists in the backend.
func (w *MultipartUpload) markCompleted() {
	w.completed = true
	w.buffer = bytes.NewBuffer(nil)
}
