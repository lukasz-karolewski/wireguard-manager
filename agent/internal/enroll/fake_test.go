package enroll_test

import (
	"context"
	"errors"
	"io/fs"
	"testing"
)

// fakeSystem is an in-memory enroll.System.
type fakeSystem struct {
	files    map[string]string
	perms    map[string]fs.FileMode
	dirs     []string
	units    []string // units passed to EnableAndRestart, in order
	unitErr  map[string]error
	writeErr error
}

func newFakeSystem() *fakeSystem {
	return &fakeSystem{files: map[string]string{}, perms: map[string]fs.FileMode{}, unitErr: map[string]error{}}
}

func (f *fakeSystem) ReadFile(path string) ([]byte, error) {
	s, ok := f.files[path]
	if !ok {
		return nil, &fs.PathError{Op: "open", Path: path, Err: fs.ErrNotExist}
	}
	return []byte(s), nil
}

func (f *fakeSystem) WriteFile(path string, data []byte, perm fs.FileMode) error {
	if f.writeErr != nil {
		return f.writeErr
	}
	f.files[path] = string(data)
	f.perms[path] = perm
	return nil
}

func (f *fakeSystem) MkdirAll(path string, _ fs.FileMode) error {
	f.dirs = append(f.dirs, path)
	return nil
}

func (f *fakeSystem) EnableAndRestart(_ context.Context, unit string) error {
	f.units = append(f.units, unit)
	return f.unitErr[unit]
}

func (f *fakeSystem) mustFile(t *testing.T, path string) string {
	t.Helper()
	s, ok := f.files[path]
	if !ok {
		t.Fatalf("%s was not written", path)
	}
	if f.perms[path] != 0o600 {
		t.Fatalf("%s perm %o, want 600", path, f.perms[path])
	}
	return s
}

var errBoom = errors.New("boom")
