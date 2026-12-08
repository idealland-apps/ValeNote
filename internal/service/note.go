package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/idealland-apps/valenote/internal/config"
	"github.com/idealland-apps/valenote/internal/model"
	"github.com/idealland-apps/valenote/internal/pathutil"
	"gorm.io/gorm"
)

var (
	ErrNoteNotFound     = errors.New("note not found")
	ErrNotebookNotFound = errors.New("notebook not found")
	ErrInvalidPath      = errors.New("invalid path")
	ErrPathEscape       = errors.New("path escapes root directory")
)

type NoteService struct {
	db      *gorm.DB
	cfg     *config.Config
	search  *SearchService
	version *VersionService
}

func NewNoteService(db *gorm.DB, cfg *config.Config) *NoteService {
	return &NoteService{db: db, cfg: cfg}
}

// SetSearchService binds the shared cache before the server starts serving requests.
func (s *NoteService) SetSearchService(search *SearchService) {
	s.search = search
}

// SetVersionService binds the shared version service for retention cleanup.
func (s *NoteService) SetVersionService(version *VersionService) {
	s.version = version
}

func (s *NoteService) invalidateSearchPaths(paths ...string) {
	if s.search != nil {
		s.search.InvalidatePaths(paths...)
	}
}

type Note struct {
	Path      string   `json:"path"`
	Title     string   `json:"title"`
	Content   string   `json:"content,omitempty"`
	Tags      []string `json:"tags,omitempty"`
	Size      int64    `json:"size"`
	CreatedAt int64    `json:"created_at"`
	UpdatedAt int64    `json:"updated_at"`
	ETag      string   `json:"etag,omitempty"`
}

var ErrConflict = errors.New("conflict")

type ConflictDetail struct {
	ModifiedAt int64  `json:"modified_at"`
	Size       int64  `json:"size"`
	Preview    string `json:"preview"`
}

type FileItem struct {
	Path      string `json:"path"`
	Name      string `json:"name"`
	Type      string `json:"type"` // "file" or "folder"
	Size      int64  `json:"size,omitempty"`
	UpdatedAt int64  `json:"updated_at,omitempty"`
}

type CreateNoteRequest struct {
	Path    string   `json:"path" binding:"required"`
	Title   string   `json:"title"`
	Content string   `json:"content"`
	Tags    []string `json:"tags,omitempty"`
}

type UpdateNoteRequest struct {
	Content string   `json:"content"`
	Title   string   `json:"title,omitempty"`
	Tags    []string `json:"tags,omitempty"`
	Append  bool     `json:"append,omitempty"`
	ETag    string   `json:"etag,omitempty"`
}

func (s *NoteService) ValidatePath(userPath string) (string, error) {
	cleaned, err := pathutil.Clean(userPath)
	if err != nil {
		return "", ErrInvalidPath
	}

	absPath := filepath.Join(s.cfg.Notes.RootPath, cleaned)
	absRoot, _ := filepath.Abs(s.cfg.Notes.RootPath)
	absPath, _ = filepath.Abs(absPath)

	if !strings.HasPrefix(absPath, absRoot) {
		return "", ErrPathEscape
	}

	return cleaned, nil
}

func (s *NoteService) ListNotebooks() ([]model.Notebook, error) {
	var notebooks []model.Notebook
	if err := s.db.Find(&notebooks).Error; err != nil {
		return nil, err
	}
	return notebooks, nil
}

func (s *NoteService) CreateNotebook(name, description string) (*model.Notebook, error) {
	if err := os.MkdirAll(filepath.Join(s.cfg.Notes.RootPath, name), 0755); err != nil {
		return nil, err
	}

	notebook := &model.Notebook{
		Name:        name,
		Description: description,
	}

	if err := s.db.Create(notebook).Error; err != nil {
		return nil, err
	}

	return notebook, nil
}

func (s *NoteService) GetNotebook(name string) (*model.Notebook, error) {
	var notebook model.Notebook
	if err := s.db.Where("name = ?", name).First(&notebook).Error; err != nil {
		return nil, ErrNotebookNotFound
	}
	return &notebook, nil
}

func (s *NoteService) UpdateNotebook(currentName string, newName *string, description *string, isPublic *bool) (*model.Notebook, error) {
	var notebook model.Notebook
	if err := s.db.Where("name = ?", currentName).First(&notebook).Error; err != nil {
		return nil, ErrNotebookNotFound
	}

	if newName != nil && *newName != currentName {
		oldPath := filepath.Join(s.cfg.Notes.RootPath, currentName)
		newPath := filepath.Join(s.cfg.Notes.RootPath, *newName)

		if _, err := os.Stat(newPath); err == nil {
			return nil, errors.New("notebook with this name already exists")
		}

		if err := os.Rename(oldPath, newPath); err != nil {
			return nil, err
		}
		s.invalidateSearchPaths(currentName, *newName)

		s.db.Model(&model.NoteMetadata{}).Where("path LIKE ?", currentName+"/%").Updates(map[string]interface{}{
			"path": gorm.Expr("REPLACE(path, ?, ?)", currentName+"/", *newName+"/"),
		})

		s.moveVersionDirRecursive(currentName, *newName)

		notebook.Name = *newName
	}

	if description != nil {
		notebook.Description = *description
	}
	if isPublic != nil {
		notebook.IsPublic = *isPublic
	}

	if err := s.db.Save(&notebook).Error; err != nil {
		return nil, err
	}

	return &notebook, nil
}

func (s *NoteService) DeleteNotebook(name string) error {
	var notebook model.Notebook
	if err := s.db.Where("name = ?", name).First(&notebook).Error; err != nil {
		return ErrNotebookNotFound
	}

	notebookPath := filepath.Join(s.cfg.Notes.RootPath, name)
	entries, err := os.ReadDir(notebookPath)
	if err != nil && !os.IsNotExist(err) {
		return err
	}
	if len(entries) > 0 {
		return errors.New("notebook is not empty")
	}

	if err := os.RemoveAll(notebookPath); err != nil && !os.IsNotExist(err) {
		return err
	}
	s.deleteVersionDirRecursive(name)
	s.invalidateSearchPaths(name)

	return s.deleteNotebookRecords(&notebook)
}

func (s *NoteService) deleteNotebookRecords(notebook *model.Notebook) error {
	return s.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("notebook_id = ?", notebook.ID).Delete(&model.AgentNotebookPermission{}).Error; err != nil {
			return err
		}
		if err := tx.Where("notebook_id = ? OR path LIKE ?", notebook.ID, notebook.Name+"/%").Delete(&model.NoteMetadata{}).Error; err != nil {
			return err
		}
		return tx.Delete(notebook).Error
	})
}

func (s *NoteService) ListNotes(notebook string, recursive bool) ([]Note, error) {
	basePath := s.cfg.Notes.RootPath
	if notebook != "" {
		basePath = filepath.Join(basePath, notebook)
	}

	var notes []Note
	err := filepath.Walk(basePath, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return nil
		}

		if info.IsDir() {
			if !recursive && path != basePath {
				return filepath.SkipDir
			}
			return nil
		}

		if !strings.HasSuffix(path, ".md") {
			return nil
		}

		relPath, _ := filepath.Rel(s.cfg.Notes.RootPath, path)
		note, err := s.getNoteMetadata(relPath, info)
		if err != nil {
			return nil
		}

		notes = append(notes, *note)
		return nil
	})

	return notes, err
}

func (s *NoteService) GetNote(path string) (*Note, error) {
	cleanPath, err := s.ValidatePath(path)
	if err != nil {
		return nil, err
	}

	if !strings.HasSuffix(cleanPath, ".md") {
		cleanPath += ".md"
	}

	fullPath := filepath.Join(s.cfg.Notes.RootPath, cleanPath)
	content, err := os.ReadFile(fullPath)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, ErrNoteNotFound
		}
		return nil, err
	}

	info, _ := os.Stat(fullPath)
	title, tags := parseFrontmatter(content)
	etag := sha256sum(content)[:16]

	return &Note{
		Path:      cleanPath,
		Title:     title,
		Content:   string(content),
		Tags:      tags,
		Size:      info.Size(),
		UpdatedAt: info.ModTime().UnixMilli(),
		ETag:      etag,
	}, nil
}

func (s *NoteService) CreateNote(req *CreateNoteRequest, userID int64) (*Note, error) {
	cleanPath, err := s.ValidatePath(req.Path)
	if err != nil {
		return nil, err
	}

	if !strings.HasSuffix(cleanPath, ".md") {
		cleanPath += ".md"
	}

	fullPath := filepath.Join(s.cfg.Notes.RootPath, cleanPath)

	if _, err := os.Stat(fullPath); err == nil {
		return nil, errors.New("note already exists")
	}

	if err := os.MkdirAll(filepath.Dir(fullPath), 0755); err != nil {
		return nil, err
	}

	content := s.buildNoteContent(req.Title, req.Content, req.Tags)

	if err := os.WriteFile(fullPath, []byte(content), 0644); err != nil {
		return nil, err
	}

	s.invalidateSearchPaths(cleanPath)
	s.indexNote(cleanPath)

	return s.GetNote(cleanPath)
}

func (s *NoteService) UpdateNote(path string, req *UpdateNoteRequest, userID int64, agentID int64) (*Note, *ConflictDetail, error) {
	cleanPath, err := s.ValidatePath(path)
	if err != nil {
		return nil, nil, err
	}

	if !strings.HasSuffix(cleanPath, ".md") {
		cleanPath += ".md"
	}

	fullPath := filepath.Join(s.cfg.Notes.RootPath, cleanPath)

	existingContent, err := os.ReadFile(fullPath)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil, ErrNoteNotFound
		}
		return nil, nil, err
	}

	if req.ETag != "" {
		currentETag := sha256sum(existingContent)[:16]
		if currentETag != req.ETag {
			info, _ := os.Stat(fullPath)
			preview := string(existingContent)
			if len(preview) > 100 {
				preview = preview[:100] + "..."
			}
			return nil, &ConflictDetail{
				ModifiedAt: info.ModTime().UnixMilli(),
				Size:       info.Size(),
				Preview:    preview,
			}, ErrConflict
		}
	}

	s.SaveVersion(cleanPath, existingContent, userID, agentID)

	var newContent string
	if req.Append {
		newContent = string(existingContent) + "\n" + req.Content
	} else {
		newContent = req.Content
	}

	if err := os.WriteFile(fullPath, []byte(newContent), 0644); err != nil {
		return nil, nil, err
	}

	s.invalidateSearchPaths(cleanPath)
	s.indexNote(cleanPath)

	note, err := s.GetNote(cleanPath)
	return note, nil, err
}

func (s *NoteService) DeleteNote(path string) error {
	cleanPath, err := s.ValidatePath(path)
	if err != nil {
		return err
	}

	if !strings.HasSuffix(cleanPath, ".md") {
		cleanPath += ".md"
	}

	fullPath := filepath.Join(s.cfg.Notes.RootPath, cleanPath)

	if err := os.Remove(fullPath); err != nil {
		if os.IsNotExist(err) {
			return ErrNoteNotFound
		}
		return err
	}

	s.db.Where("path = ?", cleanPath).Delete(&model.NoteMetadata{})

	s.deleteAttachmentDir(cleanPath)
	s.deleteVersionDir(cleanPath)

	s.invalidateSearchPaths(cleanPath)

	return nil
}

func (s *NoteService) Search(query, notebook string, tags []string, limit int) ([]Note, error) {
	return s.SearchContext(context.Background(), query, notebook, tags, limit)
}

// SearchContext preserves the existing /search Note response while sharing the scanner.
func (s *NoteService) SearchContext(ctx context.Context, query, notebook string, tags []string, limit int) ([]Note, error) {
	search := s.search
	if search == nil {
		search = NewSearchService(s.db, s.cfg)
	}
	results, err := search.SearchContext(ctx, SearchOptions{Query: query, Notebook: notebook, Tags: tags, Limit: limit})
	if err != nil {
		return nil, err
	}
	notes := make([]Note, 0, len(results))
	for _, result := range results {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		info, err := os.Stat(filepath.Join(s.cfg.Notes.RootPath, result.Path))
		if os.IsNotExist(err) {
			continue // Removed after the search snapshot.
		}
		if err != nil {
			return nil, err
		}
		notes = append(notes, Note{Path: result.Path, Title: result.Title, Tags: result.Tags,
			Size: info.Size(), UpdatedAt: info.ModTime().UnixMilli()})
	}
	return notes, nil
}

func (s *NoteService) getNoteMetadata(path string, info os.FileInfo) (*Note, error) {
	fullPath := filepath.Join(s.cfg.Notes.RootPath, path)
	content, err := os.ReadFile(fullPath)
	if err != nil {
		return nil, err
	}

	title, tags := parseFrontmatter(content)
	if title == "" {
		title = extractTitleFromContent(content)
	}

	return &Note{
		Path:      path,
		Title:     title,
		Tags:      tags,
		Size:      info.Size(),
		UpdatedAt: info.ModTime().UnixMilli(),
	}, nil
}

func (s *NoteService) indexNote(path string) error {
	fullPath := filepath.Join(s.cfg.Notes.RootPath, path)
	info, err := os.Stat(fullPath)
	if err != nil {
		return err
	}

	content, err := os.ReadFile(fullPath)
	if err != nil {
		return err
	}

	title, tags := parseFrontmatter(content)
	if title == "" {
		title = extractTitleFromContent(content)
	}

	checksum := sha256sum(content)
	tagsJSON, _ := json.Marshal(tags)

	notebook := strings.Split(path, string(os.PathSeparator))[0]
	var notebookModel model.Notebook
	s.db.Where("name = ?", notebook).First(&notebookModel)

	now := time.Now().UnixMilli()
	metadata := model.NoteMetadata{
		NotebookID: notebookModel.ID,
		Path:       path,
		Title:      title,
		Checksum:   checksum,
		Size:       info.Size(),
		Tags:       string(tagsJSON),
		FileMtime:  info.ModTime().UnixMilli(),
		IndexedAt:  now,
	}

	return s.db.Where("path = ?", path).Assign(metadata).FirstOrCreate(&metadata).Error
}

func (s *NoteService) SaveVersion(path string, content []byte, userID int64, agentID int64) error {
	checksum := sha256sum(content)[:6]
	versionDir := s.getVersionDir(path)

	if err := os.MkdirAll(versionDir, 0755); err != nil {
		return err
	}

	// Format: {timestamp_ms}-{checksum}-{type}-{id}.md
	// type: u = user, a = agent
	var modifierSuffix string
	if agentID > 0 {
		modifierSuffix = fmt.Sprintf("-a-%d", agentID)
	} else if userID > 0 {
		modifierSuffix = fmt.Sprintf("-u-%d", userID)
	}

	versionFileName := filepath.Join(versionDir, fmt.Sprintf("%d-%s%s.md", time.Now().UnixMilli(), checksum, modifierSuffix))
	if err := os.WriteFile(versionFileName, content, 0644); err != nil {
		return err
	}

	if s.version != nil {
		_ = s.version.CleanupOldVersions(path)
		s.version.TryScheduleFullCleanup()
	} else {
		_ = NewVersionService(s.db, s.cfg).CleanupOldVersions(path)
	}
	return nil
}

func (s *NoteService) getVersionDir(notePath string) string {
	dir := filepath.Dir(notePath)
	base := filepath.Base(notePath)
	base = strings.ReplaceAll(base, ".", "-")
	return filepath.Join(s.cfg.Notes.VersionsPath, dir, base)
}

func (s *NoteService) moveVersionDir(oldPath, newPath string) error {
	oldVersionDir := s.getVersionDir(oldPath)
	newVersionDir := s.getVersionDir(newPath)

	if _, err := os.Stat(oldVersionDir); os.IsNotExist(err) {
		return nil
	}

	if err := os.MkdirAll(filepath.Dir(newVersionDir), 0755); err != nil {
		return err
	}

	if err := os.Rename(oldVersionDir, newVersionDir); err != nil {
		return err
	}
	removeEmptyParentDirs(filepath.Dir(oldVersionDir), s.cfg.Notes.VersionsPath)
	return nil
}

func (s *NoteService) moveVersionDirRecursive(oldBasePath, newBasePath string) error {
	oldVersionBase := filepath.Join(s.cfg.Notes.VersionsPath, oldBasePath)

	if _, err := os.Stat(oldVersionBase); os.IsNotExist(err) {
		return nil
	}

	newVersionBase := filepath.Join(s.cfg.Notes.VersionsPath, newBasePath)

	if err := os.MkdirAll(filepath.Dir(newVersionBase), 0755); err != nil {
		return err
	}

	if err := os.Rename(oldVersionBase, newVersionBase); err != nil {
		return err
	}
	removeEmptyParentDirs(filepath.Dir(oldVersionBase), s.cfg.Notes.VersionsPath)
	return nil
}

func (s *NoteService) getAttachmentDir(notePath string) string {
	dir := filepath.Dir(notePath)
	base := filepath.Base(notePath)
	base = strings.ReplaceAll(base, ".", "-")
	if dir == "." {
		return filepath.Join(s.cfg.Notes.RootPath, "attachments", base)
	}
	return filepath.Join(s.cfg.Notes.RootPath, dir, "attachments", base)
}

func (s *NoteService) moveAttachmentDir(oldPath, newPath string) error {
	oldAttachDir := s.getAttachmentDir(oldPath)
	newAttachDir := s.getAttachmentDir(newPath)

	if _, err := os.Stat(oldAttachDir); os.IsNotExist(err) {
		return nil
	}

	if err := os.MkdirAll(filepath.Dir(newAttachDir), 0755); err != nil {
		return err
	}

	if err := os.Rename(oldAttachDir, newAttachDir); err != nil {
		return err
	}
	parentDir := filepath.Dir(oldAttachDir)
	if filepath.Base(parentDir) == "attachments" && isStrictSubpath(parentDir, s.cfg.Notes.RootPath) {
		removeIfEmptyDir(parentDir)
	}
	return nil
}

func (s *NoteService) moveAttachmentDirRecursive(oldBasePath, newBasePath string) error {
	oldDir := filepath.Dir(oldBasePath)
	newDir := filepath.Dir(newBasePath)
	oldBase := filepath.Base(oldBasePath)
	newBase := filepath.Base(newBasePath)

	var oldAttachBase, newAttachBase string
	if oldDir == "." {
		oldAttachBase = filepath.Join(s.cfg.Notes.RootPath, oldBase, "attachments")
		newAttachBase = filepath.Join(s.cfg.Notes.RootPath, newBase, "attachments")
	} else {
		oldAttachBase = filepath.Join(s.cfg.Notes.RootPath, oldDir, oldBase, "attachments")
		newAttachBase = filepath.Join(s.cfg.Notes.RootPath, newDir, newBase, "attachments")
	}

	if _, err := os.Stat(oldAttachBase); os.IsNotExist(err) {
		return nil
	}

	if err := os.MkdirAll(filepath.Dir(newAttachBase), 0755); err != nil {
		return err
	}

	return os.Rename(oldAttachBase, newAttachBase)
}

func (s *NoteService) deleteAttachmentDir(notePath string) {
	attachDir := s.getAttachmentDir(notePath)
	_ = os.RemoveAll(attachDir)
	parentDir := filepath.Dir(attachDir)
	if filepath.Base(parentDir) == "attachments" && isStrictSubpath(parentDir, s.cfg.Notes.RootPath) {
		removeIfEmptyDir(parentDir)
	}
}

func (s *NoteService) deleteAttachmentDirRecursive(folderPath string) {
	fullPath := filepath.Join(s.cfg.Notes.RootPath, folderPath)

	filepath.Walk(fullPath, func(path string, info os.FileInfo, err error) error {
		if err != nil || info.IsDir() {
			return nil
		}
		if strings.HasSuffix(path, ".md") {
			relPath, _ := filepath.Rel(s.cfg.Notes.RootPath, path)
			s.deleteAttachmentDir(relPath)
		}
		return nil
	})
}

func (s *NoteService) deleteVersionDir(notePath string) {
	versionDir := s.getVersionDir(notePath)
	_ = os.RemoveAll(versionDir)
	removeEmptyParentDirs(filepath.Dir(versionDir), s.cfg.Notes.VersionsPath)
}

func (s *NoteService) deleteVersionDirRecursive(folderPath string) {
	versionBase := filepath.Join(s.cfg.Notes.VersionsPath, folderPath)
	_ = os.RemoveAll(versionBase)
	removeEmptyParentDirs(filepath.Dir(versionBase), s.cfg.Notes.VersionsPath)
}

func (s *NoteService) buildNoteContent(title, content string, tags []string) string {
	now := time.Now()
	loc := s.getTimezoneLocation()
	formattedTime := now.In(loc).Format("2006-01-02 15:04:05")

	var sb strings.Builder
	sb.WriteString("---\n")
	if title != "" {
		sb.WriteString("title: " + title + "\n")
	}
	if len(tags) > 0 {
		tagsJSON, _ := json.Marshal(tags)
		sb.WriteString("tags: " + string(tagsJSON) + "\n")
	}
	sb.WriteString(fmt.Sprintf("created: %s\n", formattedTime))
	sb.WriteString(fmt.Sprintf("updated: %s\n", formattedTime))
	sb.WriteString("---\n\n")
	if title != "" {
		sb.WriteString("# " + title + "\n\n")
	}
	sb.WriteString(content)
	return sb.String()
}

func (s *NoteService) getTimezoneLocation() *time.Location {
	var setting model.Setting
	if err := s.db.Where("key = ?", "timezone").First(&setting).Error; err == nil {
		if loc, err := time.LoadLocation(setting.Value); err == nil {
			return loc
		}
	}
	return time.UTC
}

func parseFrontmatter(content []byte) (title string, tags []string) {
	lines := strings.Split(string(content), "\n")
	if len(lines) < 2 || lines[0] != "---" {
		return "", nil
	}

	inFrontmatter := true
	for i := 1; i < len(lines) && inFrontmatter; i++ {
		line := lines[i]
		if line == "---" {
			break
		}
		if strings.HasPrefix(line, "title:") {
			title = strings.TrimSpace(strings.TrimPrefix(line, "title:"))
		}
		if strings.HasPrefix(line, "tags:") {
			tagsStr := strings.TrimSpace(strings.TrimPrefix(line, "tags:"))
			json.Unmarshal([]byte(tagsStr), &tags)
		}
	}
	return
}

func extractTitleFromContent(content []byte) string {
	lines := strings.Split(string(content), "\n")
	re := regexp.MustCompile(`^#\s+(.+)$`)
	for _, line := range lines {
		if matches := re.FindStringSubmatch(line); len(matches) > 1 {
			return matches[1]
		}
	}
	return ""
}

func sha256sum(data []byte) string {
	hash := sha256.Sum256(data)
	return hex.EncodeToString(hash[:])
}

func (s *NoteService) CreateFolder(path string) error {
	cleanPath, err := s.ValidatePath(path)
	if err != nil {
		return err
	}

	parts := strings.Split(cleanPath, string(os.PathSeparator))
	if model.ContainsReservedFolder(parts) {
		return ErrInvalidPath
	}

	fullPath := filepath.Join(s.cfg.Notes.RootPath, cleanPath)
	return os.MkdirAll(fullPath, 0755)
}

func (s *NoteService) DeleteFolder(path string) error {
	cleanPath, err := s.ValidatePath(path)
	if err != nil {
		return err
	}

	fullPath := filepath.Join(s.cfg.Notes.RootPath, cleanPath)
	info, err := os.Stat(fullPath)
	if err != nil {
		if os.IsNotExist(err) {
			return ErrNoteNotFound
		}
		return err
	}

	if !info.IsDir() {
		return ErrInvalidPath
	}

	s.deleteAttachmentDirRecursive(cleanPath)
	s.deleteVersionDirRecursive(cleanPath)

	if err := os.RemoveAll(fullPath); err != nil {
		return err
	}
	s.invalidateSearchPaths(cleanPath)

	s.db.Where("path LIKE ?", cleanPath+"/%").Delete(&model.NoteMetadata{})

	return nil
}

func (s *NoteService) MoveFile(source, target string) error {
	sourcePath, err := s.ValidatePath(source)
	if err != nil {
		return err
	}
	targetPath, err := s.ValidatePath(target)
	if err != nil {
		return err
	}

	fullSource := filepath.Join(s.cfg.Notes.RootPath, sourcePath)
	fullTarget := filepath.Join(s.cfg.Notes.RootPath, targetPath)

	if _, err := os.Stat(fullSource); os.IsNotExist(err) {
		return ErrNoteNotFound
	}

	if err := os.MkdirAll(filepath.Dir(fullTarget), 0755); err != nil {
		return err
	}

	if err := os.Rename(fullSource, fullTarget); err != nil {
		return err
	}
	s.invalidateSearchPaths(sourcePath, targetPath)

	info, _ := os.Stat(fullTarget)
	if info != nil && !info.IsDir() {
		s.db.Model(&model.NoteMetadata{}).Where("path = ?", sourcePath).Update("path", targetPath)
		s.moveVersionDir(sourcePath, targetPath)
		s.moveAttachmentDir(sourcePath, targetPath)
	} else {
		s.db.Model(&model.NoteMetadata{}).Where("path LIKE ?", sourcePath+"/%").Updates(map[string]interface{}{
			"path": gorm.Expr("REPLACE(path, ?, ?)", sourcePath+"/", targetPath+"/"),
		})
		s.moveVersionDirRecursive(sourcePath, targetPath)
		s.moveAttachmentDirRecursive(sourcePath, targetPath)
	}

	return nil
}

func (s *NoteService) CopyFile(source, target string) error {
	sourcePath, err := s.ValidatePath(source)
	if err != nil {
		return err
	}
	targetPath, err := s.ValidatePath(target)
	if err != nil {
		return err
	}

	fullSource := filepath.Join(s.cfg.Notes.RootPath, sourcePath)
	fullTarget := filepath.Join(s.cfg.Notes.RootPath, targetPath)

	info, err := os.Stat(fullSource)
	if os.IsNotExist(err) {
		return ErrNoteNotFound
	}
	if err != nil {
		return err
	}

	if info.IsDir() {
		return s.copyDir(fullSource, fullTarget, sourcePath, targetPath)
	}

	return s.copyFileAndIndex(fullSource, fullTarget, targetPath)
}

func (s *NoteService) copyDir(src, dst, srcRelPath, dstRelPath string) error {
	if err := os.MkdirAll(dst, 0755); err != nil {
		return err
	}

	entries, err := os.ReadDir(src)
	if err != nil {
		return err
	}

	for _, entry := range entries {
		srcPath := filepath.Join(src, entry.Name())
		dstPath := filepath.Join(dst, entry.Name())
		srcRel := srcRelPath + "/" + entry.Name()
		dstRel := dstRelPath + "/" + entry.Name()

		if entry.IsDir() {
			if err := s.copyDir(srcPath, dstPath, srcRel, dstRel); err != nil {
				return err
			}
		} else {
			if err := s.copyFileAndIndex(srcPath, dstPath, dstRel); err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *NoteService) copyFileAndIndex(src, dst, dstRelPath string) error {
	if err := os.MkdirAll(filepath.Dir(dst), 0755); err != nil {
		return err
	}

	content, err := os.ReadFile(src)
	if err != nil {
		return err
	}

	if err := os.WriteFile(dst, content, 0644); err != nil {
		return err
	}

	if strings.HasSuffix(dstRelPath, ".md") {
		s.invalidateSearchPaths(dstRelPath)
		s.indexNote(dstRelPath)
	}

	return nil
}

func (s *NoteService) ListFiles(notebook string, includeFolders bool) ([]FileItem, error) {
	basePath := s.cfg.Notes.RootPath
	if notebook != "" {
		basePath = filepath.Join(basePath, notebook)
	}

	// Sync root-level folders as notebooks
	if notebook == "" {
		s.syncNotebooks()
	}

	var items []FileItem
	var existingNotes map[string]struct{}
	if notebook == "" {
		existingNotes = make(map[string]struct{})
	}
	err := filepath.Walk(basePath, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return nil
		}

		if path == basePath {
			return nil
		}

		relPath, _ := filepath.Rel(s.cfg.Notes.RootPath, path)

		if info.IsDir() {
			if includeFolders {
				items = append(items, FileItem{
					Path:      relPath,
					Name:      info.Name(),
					Type:      "folder",
					UpdatedAt: info.ModTime().UnixMilli(),
				})
			}
		} else {
			if existingNotes != nil && strings.HasSuffix(path, ".md") {
				existingNotes[relPath] = struct{}{}
			}
			items = append(items, FileItem{
				Path:      relPath,
				Name:      info.Name(),
				Type:      "file",
				Size:      info.Size(),
				UpdatedAt: info.ModTime().UnixMilli(),
			})
		}

		return nil
	})

	if err == nil && existingNotes != nil {
		s.pruneStaleMetadata(existingNotes)
	}

	return items, err
}

func (s *NoteService) pruneStaleMetadata(existingNotes map[string]struct{}) {
	var rows []struct {
		ID   int64
		Path string
	}
	if err := s.db.Model(&model.NoteMetadata{}).Select("id", "path").Find(&rows).Error; err != nil {
		return
	}

	var staleIDs []int64
	for _, row := range rows {
		if _, exists := existingNotes[row.Path]; !exists {
			staleIDs = append(staleIDs, row.ID)
		}
	}

	const batchSize = 500
	for start := 0; start < len(staleIDs); start += batchSize {
		end := start + batchSize
		if end > len(staleIDs) {
			end = len(staleIDs)
		}
		s.db.Where("id IN ?", staleIDs[start:end]).Delete(&model.NoteMetadata{})
	}
}

func (s *NoteService) syncNotebooks() {
	entries, err := os.ReadDir(s.cfg.Notes.RootPath)
	if err != nil {
		return
	}

	// Track existing notebooks in filesystem
	fsNotebooks := make(map[string]bool)

	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		name := entry.Name()
		fsNotebooks[name] = true
		var existing model.Notebook
		if err := s.db.Where("name = ?", name).First(&existing).Error; err != nil {
			notebook := &model.Notebook{
				Name: name,
			}
			s.db.Create(notebook)
		}
	}

	// Remove notebooks from database that no longer exist in filesystem
	var dbNotebooks []model.Notebook
	s.db.Find(&dbNotebooks)
	for _, nb := range dbNotebooks {
		if !fsNotebooks[nb.Name] {
			_ = s.deleteNotebookRecords(&nb)
			s.deleteVersionDirRecursive(nb.Name)
		}
	}
}

// SyncFromFilesystem performs a full sync from filesystem to database on startup.
// This ensures database metadata matches the actual filesystem state.
func (s *NoteService) SyncFromFilesystem() error {
	// Step 1: Sync notebooks (folders at root level)
	s.syncNotebooks()

	// Step 2: Scan all markdown files and build a set of existing paths
	existingPaths := make(map[string]bool)

	err := filepath.Walk(s.cfg.Notes.RootPath, func(path string, info os.FileInfo, err error) error {
		if err != nil || info.IsDir() {
			return nil
		}

		if !strings.HasSuffix(path, ".md") {
			return nil
		}

		relPath, _ := filepath.Rel(s.cfg.Notes.RootPath, path)
		existingPaths[relPath] = true

		// Check if metadata needs update by comparing checksum
		content, err := os.ReadFile(path)
		if err != nil {
			return nil
		}

		currentChecksum := sha256sum(content)
		currentMtime := info.ModTime().UnixMilli()

		var metadata model.NoteMetadata
		if err := s.db.Where("path = ?", relPath).First(&metadata).Error; err != nil {
			// Not in database, index it
			s.indexNote(relPath)
		} else if metadata.Checksum != currentChecksum || metadata.FileMtime != currentMtime {
			// Checksum or mtime changed, re-index
			s.indexNote(relPath)
		}

		return nil
	})

	if err != nil {
		return err
	}

	// Step 3: Remove metadata entries for files that no longer exist
	var allMetadata []model.NoteMetadata
	s.db.Find(&allMetadata)

	for _, m := range allMetadata {
		if !existingPaths[m.Path] {
			s.db.Delete(&m)
		}
	}

	// Step 4: Remove orphaned agent notebook permissions
	s.cleanupOrphanedPermissions()

	return nil
}

func (s *NoteService) cleanupOrphanedPermissions() {
	s.db.Where(
		"notebook_id NOT IN (SELECT id FROM notebooks) OR agent_id NOT IN (SELECT id FROM agents)",
	).Delete(&model.AgentNotebookPermission{})
}
