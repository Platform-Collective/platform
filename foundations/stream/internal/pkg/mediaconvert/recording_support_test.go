// SPDX-License-Identifier: EPL-2.0

package mediaconvert

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/hcengineering/stream/internal/pkg/config"
	"github.com/hcengineering/stream/internal/pkg/log"
	"github.com/hcengineering/stream/internal/pkg/storage"
	"github.com/tus/tusd/v2/pkg/handler"
)

func recordingContext(t *testing.T) context.Context {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	return log.WithFields(ctx)
}

// recordingInfo is the metadata a recording client sends when it creates an upload.
func recordingInfo() handler.FileInfo {
	return handler.FileInfo{SizeIsDeferred: true, MetaData: handler.MetaData{
		"width": "640", "height": "360", "contentType": "video/webm", "token": "token", "workspace": "workspace",
	}}
}

// fakeDatalake is a minimal stand-in for the Datalake multipart API behind the real storage client.
// It counts the calls and lets a test fail or block single operations.
type fakeDatalake struct {
	url *url.URL

	mu            sync.Mutex
	uploads       map[string]string         // object name → upload ID
	parts         map[string]map[int][]byte // upload ID → part number → content
	objects       map[string][]byte         // object name → content
	calls         map[string]int
	failPart      bool
	failComplete  bool
	loseResponse  bool
	blockComplete chan struct{}
}

func newFakeDatalake(t *testing.T) *fakeDatalake {
	t.Helper()
	f := &fakeDatalake{
		uploads: make(map[string]string),
		parts:   make(map[string]map[int][]byte),
		objects: make(map[string][]byte),
		calls:   make(map[string]int),
	}
	server := httptest.NewServer(f)
	t.Cleanup(server.Close)
	// The stream service selects the backend by this scheme and connects to its host.
	address, _ := url.Parse(server.URL)
	f.url = &url.URL{Scheme: "datalake", Host: address.Host}
	return f
}

func (f *fakeDatalake) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodHead {
		f.stat(w, r)
		return
	}
	// Paths are /upload/multipart/<workspace>/<object>[/<action>].
	segments := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(segments) < 4 || segments[0] != "upload" || segments[1] != "multipart" {
		http.NotFound(w, r)
		return
	}
	object, action := segments[3], ""
	if len(segments) > 4 {
		action = segments[4]
	}
	switch {
	case r.Method == http.MethodPost && action == "":
		f.start(w, object)
	case r.Method == http.MethodPut && action == "part":
		f.putPart(w, r, object)
	case r.Method == http.MethodPost && action == "complete":
		f.complete(w, r, object)
	case r.Method == http.MethodPost && action == "abort":
		f.abort(w, object)
	default:
		http.NotFound(w, r)
	}
}

func (f *fakeDatalake) start(w http.ResponseWriter, object string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls["start"]++
	uploadID := "upload-" + object
	f.uploads[object] = uploadID
	f.parts[uploadID] = make(map[int][]byte)
	_ = json.NewEncoder(w).Encode(map[string]string{"uploadId": uploadID})
}

func (f *fakeDatalake) putPart(w http.ResponseWriter, r *http.Request, object string) {
	data, err := io.ReadAll(r.Body)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	number, _ := strconv.Atoi(r.URL.Query().Get("partNumber"))
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls["part"]++
	if f.failPart {
		http.Error(w, "part failed", http.StatusInternalServerError)
		return
	}
	f.parts[f.uploads[object]][number] = data
	_ = json.NewEncoder(w).Encode(storage.MultipartPart{PartNumber: number, ETag: "etag-" + strconv.Itoa(number)})
}

func (f *fakeDatalake) complete(w http.ResponseWriter, r *http.Request, object string) {
	f.mu.Lock()
	f.calls["complete"]++
	block, fail, lose := f.blockComplete, f.failComplete, f.loseResponse
	f.mu.Unlock()
	if block != nil {
		<-block
	}
	var request struct {
		Parts []storage.MultipartPart `json:"parts"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	var content []byte
	f.mu.Lock()
	for _, part := range request.Parts {
		content = append(content, f.parts[f.uploads[object]][part.PartNumber]...)
	}
	if !fail {
		f.objects[object] = content
	}
	f.mu.Unlock()
	if fail || lose {
		http.Error(w, "complete failed", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusOK)
}

func (f *fakeDatalake) abort(w http.ResponseWriter, object string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls["abort"]++
	delete(f.parts, f.uploads[object])
	w.WriteHeader(http.StatusOK)
}

func (f *fakeDatalake) stat(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls["stat"]++
	content, ok := f.objects[path.Base(r.URL.Path)]
	if !ok {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Length", strconv.Itoa(len(content)))
	w.Header().Set("Content-Type", "video/webm")
	w.WriteHeader(http.StatusOK)
}

func (f *fakeDatalake) count(call string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.calls[call]
}

func (f *fakeDatalake) object(name string) []byte {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.objects[name]
}

// setFailure makes part uploads or completions fail. A lost response fails as well, but the object
// is created before the response is dropped.
func (f *fakeDatalake) setFailure(part, complete, loseResponse bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.failPart, f.failComplete, f.loseResponse = part, complete, loseResponse
}

// blockCompletions holds completion requests until the returned function is called.
func (f *fakeDatalake) blockCompletions(t *testing.T) (release func()) {
	t.Helper()
	block := make(chan struct{})
	var once sync.Once
	release = func() { once.Do(func() { close(block) }) }
	f.mu.Lock()
	f.blockComplete = block
	f.mu.Unlock()
	// This cleanup runs before the server shuts down, so blocked requests always end.
	t.Cleanup(release)
	return release
}

// newLegacyUpload creates an upload through the coordinator with recovery disabled, as a recording
// request does when a Datalake backend is configured.
func newLegacyUpload(t *testing.T, timeout time.Duration) (*StreamCoordinator, context.Context, handler.Upload, *fakeDatalake) {
	t.Helper()
	ctx := recordingContext(t)
	backend := newFakeDatalake(t)
	coordinator := NewStreamCoordinator(ctx, &config.Config{Timeout: timeout, Insecure: true, EndpointURL: backend.url})
	upload, err := coordinator.NewUpload(ctx, recordingInfo())
	if err != nil {
		t.Fatal(err)
	}
	return coordinator, ctx, upload, backend
}

// waitFor polls the condition until it holds.
func waitFor(t *testing.T, condition func() bool, message string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !condition() {
		if time.Now().After(deadline) {
			t.Fatal(message)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// serveRecording sends a tus request for the upload to the handler.
func serveRecording(h http.Handler, id, method string, headers map[string]string, body []byte) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, "/recording/"+id, bytes.NewReader(body))
	r.Header.Set("Tus-Resumable", "1.0.0")
	for name, value := range headers {
		r.Header.Set(name, value)
	}
	if method == http.MethodPatch {
		r.Header.Set("Content-Type", "application/offset+octet-stream")
	}
	response := httptest.NewRecorder()
	h.ServeHTTP(response, r)
	return response
}
