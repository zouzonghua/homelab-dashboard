package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestStatusConcurrentClientsShareProbe(t *testing.T) {
	var calls atomic.Int32
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		time.Sleep(50 * time.Millisecond)
		w.WriteHeader(http.StatusNoContent)
	}))
	defer target.Close()
	seed := apiSampleConfig("shared status")
	seed.Items[0].List[0].MonitorEnabled = true
	seed.Items[0].List[0].MonitorURL = target.URL
	handler, cleanup := newTestHandler(t, seed)
	defer cleanup()
	id := firstServiceID(t, handler)
	var wg sync.WaitGroup
	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/status", nil))
			if rec.Code != 200 {
				t.Errorf("status %d", rec.Code)
			}
		}()
	}
	wg.Wait()
	if got := calls.Load(); got != 1 {
		t.Fatalf("probe calls=%d, want 1", got)
	}
	// Config changes must invalidate a cached snapshot immediately.
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodPatch, fmt.Sprintf("/api/v1/services/%d", id), strings.NewReader(`{"monitorEnabled":false}`)))
	if rec.Code != 200 {
		t.Fatalf("patch: %d %s", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/status", nil))
	var got map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil || len(got) != 0 {
		t.Fatalf("status after disabling: %s (%v)", rec.Body.String(), err)
	}
}

func TestProbesAndJSONBodyLimit(t *testing.T) {
	handler, cleanup := newTestHandler(t, apiSampleConfig("probes"))
	defer cleanup()
	for _, path := range []string{"/healthz", "/readyz"} {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		if rec.Code != 200 {
			t.Fatalf("%s: %d", path, rec.Code)
		}
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodPut, "/api/v1/import", strings.NewReader(`{"title":"`+strings.Repeat("x", 4<<20)+`","columns":"1","items":[]}`)))
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized JSON: %d %s", rec.Code, rec.Body.String())
	}
}
