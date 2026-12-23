package api

import (
	"context"
	"encoding/json"
	"sort"
	"strconv"
	"sync"
	"time"

	"github.com/zouzonghua/homelab-dashboard/internal/monitor"
	"github.com/zouzonghua/homelab-dashboard/internal/store"
)

// statusCache shares each probe round across HTTP and SSE clients. It refreshes
// only on demand, so an unopened dashboard generates no periodic traffic.
type statusCache struct {
	store      *store.Store
	checker    *monitor.Checker
	ttl        time.Duration
	mu         sync.Mutex
	key        string
	expires    time.Time
	results    map[string]monitor.Result
	refreshing chan struct{}
}

type statusTarget struct {
	ID   int64
	Name string
	URL  string
}

func newStatusCache(st *store.Store, ttl time.Duration) *statusCache {
	return &statusCache{store: st, checker: monitor.NewChecker(3 * time.Second), ttl: ttl}
}

func (c *statusCache) load(ctx context.Context) (map[string]monitor.Result, error) {
	for {
		services, err := c.store.ListServices(ctx)
		if err != nil {
			return nil, err
		}
		targets := make([]statusTarget, 0, len(services))
		for _, service := range services {
			if !service.MonitorEnabled {
				continue
			}
			target := service.MonitorURL
			if target == "" {
				target = service.URL
			}
			targets = append(targets, statusTarget{service.ID, service.Name, target})
		}
		sort.Slice(targets, func(i, j int) bool { return targets[i].ID < targets[j].ID })
		encoded, err := json.Marshal(targets)
		if err != nil {
			return nil, err
		}
		key := string(encoded)
		c.mu.Lock()
		if c.key == key && time.Now().Before(c.expires) {
			results := c.results
			c.mu.Unlock()
			return results, nil // published maps are immutable
		}
		pending := c.refreshing
		if pending == nil {
			pending = make(chan struct{})
			c.refreshing = pending
			// The first client disconnecting must not cancel other subscribers.
			go c.refresh(key, targets, pending)
		}
		c.mu.Unlock()
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-pending:
			// Reload targets in case config changed while the round was running.
		}
	}
}

func (c *statusCache) refresh(key string, targets []statusTarget, done chan struct{}) {
	started := time.Now()
	results := make(map[string]monitor.Result, len(targets))
	var mu sync.Mutex
	var wg sync.WaitGroup
	jobs := make(chan statusTarget)
	// Limit outbound concurrency regardless of the number of configured services.
	for i := 0; i < min(len(targets), 8); i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for target := range jobs {
				ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
				result := c.checker.Check(ctx, target.Name, target.URL)
				cancel()
				mu.Lock()
				results[strconv.FormatInt(target.ID, 10)] = result
				mu.Unlock()
			}
		}()
	}
	for _, target := range targets {
		jobs <- target
	}
	close(jobs)
	wg.Wait()
	c.mu.Lock()
	c.key, c.results = key, results
	// Start-to-start cadence, with a short minimum lifetime for a slow round.
	c.expires = maxTime(started.Add(c.ttl), time.Now().Add(time.Second))
	c.refreshing = nil
	close(done)
	c.mu.Unlock()
}

func maxTime(a, b time.Time) time.Time {
	if a.After(b) {
		return a
	}
	return b
}
