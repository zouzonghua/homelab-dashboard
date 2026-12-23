package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/zouzonghua/homelab-dashboard/internal/api"
	"github.com/zouzonghua/homelab-dashboard/internal/config"
	"github.com/zouzonghua/homelab-dashboard/internal/store"
)

func main() {
	seed, err := config.LoadSeedFromEnv()
	if err != nil {
		log.Fatalf("read seed config: %v", err)
	}

	st, err := store.Open(envOrDefault("HOMELAB_DB_PATH", "data/homelab.db"), seed)
	if err != nil {
		log.Fatalf("open database: %v", err)
	}
	defer st.Close()

	addr := ":" + envOrDefault("PORT", "8080")
	staticDir := envOrDefault("HOMELAB_STATIC_DIR", "web/dist")

	log.Printf("listening on %s", addr)
	log.Printf("api docs available at %s/api/docs", publicBaseURL(addr))
	shutdown, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	handler := api.NewServer(st, staticDir)
	server := &http.Server{
		Addr:              addr,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       30 * time.Second,
		IdleTimeout:       90 * time.Second,
		MaxHeaderBytes:    1 << 20,
		// SSE uses per-write deadlines, rather than a whole-response timeout.
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/api/v1/status/stream" {
				ctx, cancel := context.WithCancel(r.Context())
				defer cancel()
				unregister := context.AfterFunc(shutdown, cancel)
				defer unregister()
				r = r.WithContext(ctx)
			}
			handler.ServeHTTP(w, r)
		}),
	}
	serveErr := make(chan error, 1)
	go func() { serveErr <- server.ListenAndServe() }()
	select {
	case err := <-serveErr:
		if !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	case <-shutdown.Done():
		stop() // a second signal may force exit
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if err := server.Shutdown(ctx); err != nil {
			log.Printf("graceful shutdown: %v", err)
			_ = server.Close()
		}
	}
}

func envOrDefault(name, fallback string) string {
	value := os.Getenv(name)
	if value == "" {
		return fallback
	}
	return value
}

func publicBaseURL(addr string) string {
	if addr == "" {
		return "http://127.0.0.1"
	}
	if addr[0] == ':' {
		return "http://127.0.0.1" + addr
	}
	return "http://" + addr
}
