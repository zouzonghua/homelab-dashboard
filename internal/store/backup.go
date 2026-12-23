package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"

	"github.com/zouzonghua/homelab-dashboard/internal/config"
)

func validLayoutSizes(capacity int, sizes []int, count int) bool {
	if capacity < 1 || capacity > 5 || len(sizes) < 1 || len(sizes) > 5 {
		return false
	}
	for _, size := range sizes {
		if size < 0 || size > count {
			return false
		}
		count -= size
	}
	return count == 0
}

func validateBackupLayouts(cfg config.Config) error {
	for capacity, layout := range cfg.MasonryLayouts {
		if !validLayoutSizes(capacity, layout.Sizes, len(layout.CategoryIndexes)) {
			return fmt.Errorf("invalid masonry layout for capacity %d", capacity)
		}
		seen := make(map[int]bool, len(layout.CategoryIndexes))
		for _, index := range layout.CategoryIndexes {
			if index < 0 || index >= len(cfg.Items) || seen[index] {
				return fmt.Errorf("invalid masonry category index %d", index)
			}
			seen[index] = true
		}
	}
	return nil
}

func exportMasonryLayouts(ctx context.Context, tx *sql.Tx, indexes map[int64]int) (map[int]config.BackupMasonryLayout, error) {
	rows, err := tx.QueryContext(ctx, `SELECT capacity, placement FROM masonry_placements`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	layouts := make(map[int]config.BackupMasonryLayout)
	for rows.Next() {
		var capacity int
		var raw []byte
		var placement config.MasonryPlacement
		if err := rows.Scan(&capacity, &raw); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(raw, &placement); err != nil {
			return nil, err
		}
		if !validLayoutSizes(capacity, placement.Sizes, len(placement.IDs)) {
			continue
		}
		layout := config.BackupMasonryLayout{CategoryIndexes: []int{}, Sizes: make([]int, len(placement.Sizes))}
		offset := 0
		seen := make(map[int]bool)
		for column, size := range placement.Sizes {
			for _, id := range placement.IDs[offset : offset+size] {
				// Deleted categories may remain in older saved layouts. Preserve
				// the surviving placements and adjust each column's count.
				if index, ok := indexes[id]; ok && !seen[index] {
					layout.CategoryIndexes = append(layout.CategoryIndexes, index)
					layout.Sizes[column]++
					seen[index] = true
				}
			}
			offset += size
		}
		layouts[capacity] = layout
	}
	return layouts, rows.Err()
}
