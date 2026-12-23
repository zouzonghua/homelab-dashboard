package store

import (
	"context"
	"encoding/json"
	"reflect"
	"testing"

	"github.com/zouzonghua/homelab-dashboard/internal/config"
)

func TestBackupRestoresLayoutsAcrossNewIDsAndRejectsInvalidInput(t *testing.T) {
	ctx := context.Background()
	st, err := Open(":memory:", config.Config{})
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	cfg := config.Config{Title: "backup", Columns: "3", Items: []config.Category{{Name: "A"}, {Name: "B"}, {Name: "C"}}}
	if err := st.ReplaceConfig(ctx, cfg); err != nil {
		t.Fatal(err)
	}
	categories, err := st.ListCategories(ctx)
	if err != nil {
		t.Fatal(err)
	}
	a, b, c := categories[0].ID, categories[1].ID, categories[2].ID
	if err := st.SaveOrder(ctx, nil, []int64{a, b, c}, &config.MasonryOrder{Capacity: 2, Sizes: []int{2, 1}}); err != nil {
		t.Fatal(err)
	}
	if err := st.SaveOrder(ctx, nil, []int64{c, a, b}, &config.MasonryOrder{Capacity: 3, Sizes: []int{1, 1, 1}}); err != nil {
		t.Fatal(err)
	}
	backup, err := st.LoadConfig(ctx)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(backup)
	if err != nil {
		t.Fatal(err)
	}
	var restored config.Config
	if err := json.Unmarshal(raw, &restored); err != nil {
		t.Fatal(err)
	}
	if err := st.ReplaceConfig(ctx, restored); err != nil {
		t.Fatal(err)
	}
	after, err := st.LoadConfig(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(backup.MasonryLayouts, after.MasonryLayouts) {
		t.Fatalf("layouts before=%v, after=%v", backup.MasonryLayouts, after.MasonryLayouts)
	}
	newCats, err := st.ListCategories(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if newCats[0].ID == c {
		t.Fatal("expected remapped IDs")
	}
	dash, err := st.LoadDashboard(ctx)
	if err != nil {
		t.Fatal(err)
	}
	want := []int64{newCats[1].ID, newCats[2].ID, newCats[0].ID}
	if !reflect.DeepEqual(dash.MasonryPlacements[2].IDs, want) {
		t.Fatalf("remapped ids=%v want=%v", dash.MasonryPlacements[2].IDs, want)
	}
	restored.MasonryLayouts[2] = config.BackupMasonryLayout{CategoryIndexes: []int{99}, Sizes: []int{1}}
	if err := st.ReplaceConfig(ctx, restored); err == nil {
		t.Fatal("expected invalid layout rejection")
	}
	check, err := st.LoadConfig(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(after, check) {
		t.Fatal("invalid import changed stored data")
	}
}
