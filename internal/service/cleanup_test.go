package service

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/idealland-apps/valenote/internal/config"
	"github.com/idealland-apps/valenote/internal/model"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func newCleanupTestEnv(t *testing.T) (*gorm.DB, *config.Config) {
	t.Helper()
	root := t.TempDir()
	cfg := &config.Config{
		DataPath: root,
		Database: config.DatabaseConfig{Path: filepath.Join(root, "test.db")},
		Notes: config.NotesConfig{
			RootPath:     filepath.Join(root, "notes"),
			VersionsPath: filepath.Join(root, "versions"),
		},
	}
	if err := os.MkdirAll(cfg.Notes.RootPath, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(cfg.Notes.VersionsPath, 0755); err != nil {
		t.Fatal(err)
	}

	db, err := gorm.Open(sqlite.Open(cfg.Database.Path), &gorm.Config{
		Logger: logger.Default.LogMode(logger.Silent),
	})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	if err := db.AutoMigrate(
		&model.User{},
		&model.Notebook{},
		&model.Agent{},
		&model.AgentNotebookPermission{},
		&model.NoteMetadata{},
		&model.Setting{},
		&model.UserSetting{},
		&model.RemoteStorage{},
		&model.SyncState{},
		&model.SyncHistory{},
	); err != nil {
		t.Fatal(err)
	}
	return db, cfg
}

func TestRemoteSyncHistoryRetentionAndCascade(t *testing.T) {
	db, cfg := newCleanupTestEnv(t)
	syncSvc := NewRemoteSyncService(db, cfg)

	storage1 := &model.RemoteStorage{Name: "s1", Type: "webdav"}
	storage2 := &model.RemoteStorage{Name: "s2", Type: "webdav"}
	if err := syncSvc.CreateStorage(storage1); err != nil {
		t.Fatal(err)
	}
	if err := syncSvc.CreateStorage(storage2); err != nil {
		t.Fatal(err)
	}

	base := time.Now().Add(-2 * time.Hour).UnixMilli()
	for i := 0; i < maxSyncHistoryPerStorage+25; i++ {
		syncSvc.saveSyncHistory(&model.SyncHistory{
			StorageID: storage1.ID,
			StartedAt: base + int64(i*1000),
		}, "success", "", 1, 0)
	}
	syncSvc.saveSyncHistory(&model.SyncHistory{
		StorageID: storage2.ID,
		StartedAt: base,
	}, "success", "", 1, 0)

	var count1, count2 int64
	db.Model(&model.SyncHistory{}).Where("storage_id = ?", storage1.ID).Count(&count1)
	db.Model(&model.SyncHistory{}).Where("storage_id = ?", storage2.ID).Count(&count2)
	if count1 != maxSyncHistoryPerStorage {
		t.Fatalf("storage1 history count = %d, want %d", count1, maxSyncHistoryPerStorage)
	}
	if count2 != 1 {
		t.Fatalf("storage2 history count = %d, want 1", count2)
	}

	var oldest model.SyncHistory
	if err := db.Where("storage_id = ?", storage1.ID).Order("started_at ASC").First(&oldest).Error; err != nil {
		t.Fatal(err)
	}
	wantOldest := base + int64(25*1000)
	if oldest.StartedAt != wantOldest {
		t.Fatalf("oldest retained started_at = %d, want %d", oldest.StartedAt, wantOldest)
	}

	if err := db.Create(&model.SyncState{StorageID: storage1.ID, FilePath: "nb/a.md", LocalChecksum: "abc"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := syncSvc.DeleteStorage(storage1.ID); err != nil {
		t.Fatal(err)
	}

	var remainingHistory, remainingStates int64
	db.Model(&model.SyncHistory{}).Where("storage_id = ?", storage1.ID).Count(&remainingHistory)
	db.Model(&model.SyncState{}).Where("storage_id = ?", storage1.ID).Count(&remainingStates)
	if remainingHistory != 0 || remainingStates != 0 {
		t.Fatalf("expected cascade delete for storage1, got history=%d states=%d", remainingHistory, remainingStates)
	}

	// Seed orphaned rows and >100 pre-existing rows for storage2, then verify CleanupOrphanedData.
	if err := db.Create(&model.SyncHistory{StorageID: 9999, Status: "success", StartedAt: base}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.SyncState{StorageID: 9999, FilePath: "orphan.md"}).Error; err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= maxSyncHistoryPerStorage+10; i++ {
		if err := db.Create(&model.SyncHistory{
			StorageID: storage2.ID,
			Status:    "success",
			StartedAt: base + int64(i*1000),
		}).Error; err != nil {
			t.Fatal(err)
		}
	}

	if err := syncSvc.CleanupOrphanedData(); err != nil {
		t.Fatal(err)
	}

	var orphanHistory, orphanState int64
	db.Model(&model.SyncHistory{}).Where("storage_id = ?", 9999).Count(&orphanHistory)
	db.Model(&model.SyncState{}).Where("storage_id = ?", 9999).Count(&orphanState)
	db.Model(&model.SyncHistory{}).Where("storage_id = ?", storage2.ID).Count(&count2)
	if orphanHistory != 0 || orphanState != 0 {
		t.Fatalf("orphaned sync rows remained: history=%d state=%d", orphanHistory, orphanState)
	}
	if count2 != maxSyncHistoryPerStorage {
		t.Fatalf("storage2 trimmed count = %d, want %d", count2, maxSyncHistoryPerStorage)
	}
}

func TestRemoteSyncPrunesStaleStatesWhenDeleteRemoteDisabled(t *testing.T) {
	db, cfg := newCleanupTestEnv(t)
	syncSvc := NewRemoteSyncService(db, cfg)

	deleteCalled := false
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case "PROPFIND":
			w.WriteHeader(http.StatusMultiStatus)
		case "MKCOL", "PUT":
			w.WriteHeader(http.StatusCreated)
		case "DELETE":
			deleteCalled = true
			w.WriteHeader(http.StatusNoContent)
		default:
			w.WriteHeader(http.StatusOK)
		}
	}))
	defer server.Close()

	notePath := filepath.Join(cfg.Notes.RootPath, "nb", "keep.md")
	if err := os.MkdirAll(filepath.Dir(notePath), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(notePath, []byte("# keep"), 0644); err != nil {
		t.Fatal(err)
	}

	storage := &model.RemoteStorage{
		Name:         "dav",
		Type:         "webdav",
		Enabled:      true,
		WebDAVURL:    server.URL,
		WebDAVPath:   "/notes",
		DeleteRemote: false,
	}
	if err := syncSvc.CreateStorage(storage); err != nil {
		t.Fatal(err)
	}

	if err := db.Create(&model.SyncState{
		StorageID:     storage.ID,
		FilePath:      filepath.Join("nb", "deleted-locally.md"),
		LocalChecksum: "oldhash",
	}).Error; err != nil {
		t.Fatal(err)
	}

	if err := syncSvc.Sync(storage.ID); err != nil {
		t.Fatalf("Sync failed: %v", err)
	}
	if deleteCalled {
		t.Fatalf("expected no remote DELETE when DeleteRemote is false")
	}

	var states []model.SyncState
	if err := db.Where("storage_id = ?", storage.ID).Find(&states).Error; err != nil {
		t.Fatal(err)
	}
	if len(states) != 1 || states[0].FilePath != filepath.Join("nb", "keep.md") {
		t.Fatalf("unexpected remaining sync states: %+v", states)
	}
}

func TestVersionCleanupAllAndEmptyDirs(t *testing.T) {
	db, cfg := newCleanupTestEnv(t)
	db.Create(&model.Setting{Key: "version_retention_days", Value: "7"})
	db.Create(&model.Setting{Key: "version_max_count", Value: "2"})

	versionSvc := NewVersionService(db, cfg)

	activeNote := filepath.Join("nb", "sub", "active.md")
	fullActive := filepath.Join(cfg.Notes.RootPath, activeNote)
	if err := os.MkdirAll(filepath.Dir(fullActive), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(fullActive, []byte("current"), 0644); err != nil {
		t.Fatal(err)
	}

	activeVerDir := versionSvc.getVersionDir(activeNote)
	if err := os.MkdirAll(activeVerDir, 0755); err != nil {
		t.Fatal(err)
	}

	now := time.Now()
	oldTs := now.AddDate(0, 0, -10).UnixMilli()
	recent1 := now.Add(-3 * time.Hour).UnixMilli()
	recent2 := now.Add(-2 * time.Hour).UnixMilli()
	recent3 := now.Add(-1 * time.Hour).UnixMilli()

	for _, ts := range []int64{oldTs, recent1, recent2, recent3} {
		f := filepath.Join(activeVerDir, fmt.Sprintf("%d-abcdef.md", ts))
		if err := os.WriteFile(f, []byte("v"), 0644); err != nil {
			t.Fatal(err)
		}
	}

	orphanVerDir := versionSvc.getVersionDir(filepath.Join("deleted-nb", "gone.md"))
	if err := os.MkdirAll(orphanVerDir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(orphanVerDir, fmt.Sprintf("%d-123456.md", recent3)), []byte("orphan"), 0644); err != nil {
		t.Fatal(err)
	}

	emptyDir := filepath.Join(cfg.Notes.VersionsPath, "empty-nb", "nested")
	if err := os.MkdirAll(emptyDir, 0755); err != nil {
		t.Fatal(err)
	}

	if err := versionSvc.CleanupAllVersions(); err != nil {
		t.Fatalf("CleanupAllVersions failed: %v", err)
	}

	entries, err := os.ReadDir(activeVerDir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 2 {
		t.Fatalf("expected 2 retained versions for active note, got %d", len(entries))
	}
	for _, e := range entries {
		if !strings.HasPrefix(e.Name(), fmt.Sprintf("%d-", recent2)) &&
			!strings.HasPrefix(e.Name(), fmt.Sprintf("%d-", recent3)) {
			t.Fatalf("unexpected retained version: %s", e.Name())
		}
	}

	if _, err := os.Stat(filepath.Join(cfg.Notes.VersionsPath, "deleted-nb")); !os.IsNotExist(err) {
		t.Fatalf("expected orphaned version notebook dir to be removed")
	}
	if _, err := os.Stat(filepath.Join(cfg.Notes.VersionsPath, "empty-nb")); !os.IsNotExist(err) {
		t.Fatalf("expected empty version dir to be removed")
	}
	if _, err := os.Stat(cfg.Notes.VersionsPath); err != nil {
		t.Fatalf("expected VersionsPath root to remain: %v", err)
	}
}

func TestAttachmentEmptyDirCleanup(t *testing.T) {
	db, cfg := newCleanupTestEnv(t)
	attachSvc := NewAttachmentService(cfg)
	noteSvc := NewNoteService(db, cfg)

	noteDir := filepath.Join(cfg.Notes.RootPath, "nb", "sub")
	if err := os.MkdirAll(noteDir, 0755); err != nil {
		t.Fatal(err)
	}

	notePath := filepath.Join("nb", "sub", "doc.md")
	attachDir := filepath.Join(noteDir, "attachments", "doc-md")
	if err := os.MkdirAll(attachDir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(attachDir, "a.png"), []byte("img"), 0644); err != nil {
		t.Fatal(err)
	}

	if err := attachSvc.Delete(notePath, "a.png"); err != nil {
		t.Fatalf("Delete attachment failed: %v", err)
	}

	if _, err := os.Stat(attachDir); !os.IsNotExist(err) {
		t.Fatalf("expected empty note attachment dir to be removed")
	}
	if _, err := os.Stat(filepath.Join(noteDir, "attachments")); !os.IsNotExist(err) {
		t.Fatalf("expected empty attachments parent dir to be removed")
	}
	if _, err := os.Stat(noteDir); err != nil {
		t.Fatalf("expected user note folder to remain: %v", err)
	}

	// Deleting a note should also prune empty parent attachments folder.
	if err := os.WriteFile(filepath.Join(cfg.Notes.RootPath, notePath), []byte("# doc"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(attachDir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(attachDir, "b.png"), []byte("img"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := noteSvc.DeleteNote(notePath); err != nil {
		t.Fatalf("DeleteNote failed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(noteDir, "attachments")); !os.IsNotExist(err) {
		t.Fatalf("expected empty attachments dir removed after DeleteNote")
	}
}

func TestCascadeDeletesAndStaleMetadataCleanup(t *testing.T) {
	db, cfg := newCleanupTestEnv(t)
	noteSvc := NewNoteService(db, cfg)
	userSvc := NewUserService(db)
	agentSvc := NewAgentService(db)

	nb, err := noteSvc.CreateNotebook("work", "")
	if err != nil {
		t.Fatal(err)
	}
	agent, _, err := agentSvc.CreateAgent("bot", "")
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.AgentNotebookPermission{
		AgentID:     agent.ID,
		NotebookID:  nb.ID,
		AccessLevel: "read",
	}).Error; err != nil {
		t.Fatal(err)
	}

	// Create and externally delete a note to verify ListFiles prunes stale metadata.
	if _, err := noteSvc.CreateNote(&CreateNoteRequest{Path: "work/keep.md", Title: "Keep", Content: "ok"}, 1); err != nil {
		t.Fatal(err)
	}
	if _, err := noteSvc.CreateNote(&CreateNoteRequest{Path: "work/ext-removed.md", Title: "Gone", Content: "bye"}, 1); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(cfg.Notes.RootPath, "work", "ext-removed.md")); err != nil {
		t.Fatal(err)
	}
	if _, err := noteSvc.ListFiles("", true); err != nil {
		t.Fatal(err)
	}
	var metaCount int64
	db.Model(&model.NoteMetadata{}).Where("path = ?", filepath.Join("work", "ext-removed.md")).Count(&metaCount)
	if metaCount != 0 {
		t.Fatalf("expected stale NoteMetadata to be pruned by ListFiles")
	}

	// Delete remaining note and notebook, verify permission + version dir cleanup.
	if err := noteSvc.DeleteNote("work/keep.md"); err != nil {
		t.Fatal(err)
	}
	verDir := filepath.Join(cfg.Notes.VersionsPath, "work", "leftover-md")
	if err := os.MkdirAll(verDir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := noteSvc.DeleteNotebook("work"); err != nil {
		t.Fatal(err)
	}
	var permCount int64
	db.Model(&model.AgentNotebookPermission{}).Where("notebook_id = ?", nb.ID).Count(&permCount)
	if permCount != 0 {
		t.Fatalf("expected agent permissions for deleted notebook to be removed, got %d", permCount)
	}
	if _, err := os.Stat(filepath.Join(cfg.Notes.VersionsPath, "work")); !os.IsNotExist(err) {
		t.Fatalf("expected version directory for deleted notebook to be removed")
	}

	// User deletion cascades UserSetting and CleanupOrphanedSettings removes pre-existing orphans.
	admin, err := userSvc.CreateUser("admin", "secret123", "", true)
	if err != nil {
		t.Fatal(err)
	}
	user, err := userSvc.CreateUser("alice", "secret123", "", false)
	if err != nil {
		t.Fatal(err)
	}
	db.Create(&model.UserSetting{UserID: admin.ID, Key: "theme_mode", Value: "dark"})
	db.Create(&model.UserSetting{UserID: user.ID, Key: "theme_mode", Value: "light"})
	db.Create(&model.UserSetting{UserID: 99999, Key: "theme_mode", Value: "light"})

	if err := userSvc.DeleteUser(user.ID); err != nil {
		t.Fatal(err)
	}
	var aliceSettings int64
	db.Model(&model.UserSetting{}).Where("user_id = ?", user.ID).Count(&aliceSettings)
	if aliceSettings != 0 {
		t.Fatalf("expected deleted user's settings to be removed, got %d", aliceSettings)
	}

	if err := userSvc.CleanupOrphanedSettings(); err != nil {
		t.Fatal(err)
	}
	var orphanSettings, adminSettings int64
	db.Model(&model.UserSetting{}).Where("user_id = ?", 99999).Count(&orphanSettings)
	db.Model(&model.UserSetting{}).Where("user_id = ?", admin.ID).Count(&adminSettings)
	if orphanSettings != 0 || adminSettings != 1 {
		t.Fatalf("unexpected user settings after cleanup: orphan=%d admin=%d", orphanSettings, adminSettings)
	}
}

func TestExportCleanupStaleExports(t *testing.T) {
	_, cfg := newCleanupTestEnv(t)
	exportSvc := NewExportService(cfg)
	exportSvc.tempDir = t.TempDir()

	stalePath := filepath.Join(exportSvc.tempDir, "valenote-export-2026-01-01-000000.zip")
	freshPath := filepath.Join(exportSvc.tempDir, "valenote-export-2026-12-09-120000.zip")
	otherPath := filepath.Join(exportSvc.tempDir, "unrelated.zip")

	for _, p := range []string{stalePath, freshPath, otherPath} {
		if err := os.WriteFile(p, []byte("zip"), 0644); err != nil {
			t.Fatal(err)
		}
	}
	oldTime := time.Now().Add(-2 * time.Hour)
	if err := os.Chtimes(stalePath, oldTime, oldTime); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(otherPath, oldTime, oldTime); err != nil {
		t.Fatal(err)
	}

	if err := exportSvc.CleanupStaleExports(); err != nil {
		t.Fatal(err)
	}

	if _, err := os.Stat(stalePath); !os.IsNotExist(err) {
		t.Fatalf("expected stale export zip to be removed")
	}
	if _, err := os.Stat(freshPath); err != nil {
		t.Fatalf("expected fresh export zip to remain: %v", err)
	}
	if _, err := os.Stat(otherPath); err != nil {
		t.Fatalf("expected unrelated file to remain: %v", err)
	}
}

func TestCompactDBIfNeeded(t *testing.T) {
	db, _ := newCleanupTestEnv(t)

	payload := strings.Repeat("x", 4096)
	rows := make([]model.SyncHistory, 0, 200)
	for i := 0; i < 200; i++ {
		rows = append(rows, model.SyncHistory{
			StorageID: 1,
			Status:    "failed",
			Error:     payload,
			StartedAt: int64(i),
		})
	}
	if err := db.CreateInBatches(rows, 50).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Where("1 = 1").Delete(&model.SyncHistory{}).Error; err != nil {
		t.Fatal(err)
	}

	var beforeFree int64
	db.Raw("PRAGMA freelist_count").Scan(&beforeFree)
	if beforeFree < 100 {
		t.Fatalf("expected at least 100 free pages before compact, got %d", beforeFree)
	}

	if err := model.CompactDBIfNeeded(db); err != nil {
		t.Fatalf("CompactDBIfNeeded failed: %v", err)
	}

	var afterFree int64
	db.Raw("PRAGMA freelist_count").Scan(&afterFree)
	if afterFree != 0 {
		t.Fatalf("expected freelist_count == 0 after VACUUM, got %d", afterFree)
	}
}
