package handler

import (
	"bytes"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/idealland-apps/valenote/internal/service"
)

func TestUpdateSettingsTriggersVersionCleanup(t *testing.T) {
	gin.SetMode(gin.TestMode)
	f := newSearchFixture(t)
	versionSvc := service.NewVersionService(f.db, f.cfg)

	notePath := filepath.Join("nb", "doc.md")
	fullNote := filepath.Join(f.cfg.Notes.RootPath, notePath)
	if err := os.MkdirAll(filepath.Dir(fullNote), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(fullNote, []byte("hello"), 0644); err != nil {
		t.Fatal(err)
	}

	verDir := filepath.Join(f.cfg.Notes.VersionsPath, "nb", "doc-md")
	if err := os.MkdirAll(verDir, 0755); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	for i := 0; i < 4; i++ {
		ts := now.Add(-time.Duration(4-i) * time.Minute).UnixMilli()
		if err := os.WriteFile(filepath.Join(verDir, fmt.Sprintf("%d-abc123.md", ts)), []byte("v"), 0644); err != nil {
			t.Fatal(err)
		}
	}

	h := NewSettingsHandler(f.db, t.TempDir(), t.TempDir())
	h.SetVersionService(versionSvc)

	r := gin.New()
	r.PUT("/api/v1/settings/system", h.UpdateSettings)

	body := bytes.NewBufferString(`{"version_retention_days":30,"version_max_count":2,"site_name":"ValeNote","show_powered_by":true,"timezone":"UTC"}`)
	req := httptest.NewRequest(http.MethodPut, "/api/v1/settings/system", body)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200: %s", rec.Code, rec.Body.String())
	}

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		entries, err := os.ReadDir(verDir)
		if err == nil && len(entries) == 2 {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}

	entries, _ := os.ReadDir(verDir)
	t.Fatalf("expected version count to be trimmed to 2 after updating settings, got %d", len(entries))
}
