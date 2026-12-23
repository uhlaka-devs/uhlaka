package main

import (
	"net/http"
	"os"
	"path/filepath"
	"testing"
)

func TestNewer(t *testing.T) {
	// The order of ADR 0045, as test/install.test.ts holds src/site/update.ts to it.
	order := []string{"0.1.0-alpha.2", "0.1.0-alpha.10", "0.1.0-beta.1", "0.1.0-rc.1", "0.1.0", "0.1.1", "0.2.0", "1.0.0-beta.1", "1.0.0", "1.0.10"}
	for i, a := range order {
		for j, b := range order {
			if newer(a, b) != (i > j) {
				t.Errorf("newer(%s, %s) is %v", a, b, i <= j)
			}
		}
	}
	if !newer("v1.0.1", "1.0.0") {
		t.Error("a tag's v is not part of the version")
	}
}

func TestReadLine(t *testing.T) {
	if _, ok := readLine("Upload finished"); ok {
		t.Error("the program's log is not a message")
	}
	if _, ok := readLine(linePrefix + "{broken"); ok {
		t.Error("a broken message is not one")
	}
	m, ok := readLine(linePrefix + `{"ready":{"url":"http://127.0.0.1:4321/admin/#token=x","folder":"/a b","words":{"open":"Deschide"}}}`)
	if !ok || m.Ready == nil || m.Ready.Folder != "/a b" || m.Ready.Words["open"] != "Deschide" {
		t.Errorf("read %+v", m)
	}
}

func TestInstallProgram(t *testing.T) {
	dir := t.TempDir()
	script := func(name, version string) string {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, []byte("#!/bin/sh\necho uhlaka "+version+"\n"), 0o755); err != nil {
			t.Fatal(err)
		}
		return path
	}
	to := filepath.Join(dir, "program", "uhlaka")
	if programVersion(script("probe", "1.0.0")) != "1.0.0" {
		t.Skip("scripts do not run here")
	}
	steps := []struct{ carried, there string }{
		{"1.0.0", "1.0.0"}, // the first time
		{"1.1.0", "1.1.0"}, // the app is newer
		{"1.0.5", "1.1.0"}, // updated since: the app's older one does not come back
	}
	for _, step := range steps {
		if err := installProgram(script("carried", step.carried), to, step.carried); err != nil {
			t.Fatal(err)
		}
		if got := programVersion(to); got != step.there {
			t.Errorf("carrying %s, the program is %s, not %s", step.carried, got, step.there)
		}
	}
	if got := programVersion(to + ".previous"); got != "1.0.0" {
		t.Errorf("the one replaced is not kept: %q", got)
	}
}

func TestControl(t *testing.T) {
	data := t.TempDir()
	browser := filepath.Join(data, "browser.txt")
	t.Setenv("UHLAKA_APP_BROWSER", browser)
	a := newApp(data, filepath.Join(data, "sites"))
	c, err := startControl(data, a)
	if err != nil {
		t.Fatal(err)
	}
	defer c.close()
	a.control, a.url = c, "http://127.0.0.1:1/admin/#token=x"

	// Without the key, nothing is done.
	response, err := http.Post(c.base+"/stop", "", nil)
	if err != nil || response.StatusCode != http.StatusNotFound {
		t.Fatalf("a stranger's stop: %v %v", response, err)
	}
	if err := askRunning(data, "open"); err != nil {
		t.Fatal(err)
	}
	if text, _ := os.ReadFile(browser); len(text) == 0 {
		t.Error("the admin was not opened")
	}
	if err := askRunning(data, "stop"); err != nil {
		t.Fatal(err)
	}
	<-a.done
}

func TestLock(t *testing.T) {
	path := filepath.Join(t.TempDir(), "running.lock")
	first, err := takeLock(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := takeLock(path); err == nil {
		t.Error("two hold the lock")
	}
	first.Close()
	again, err := takeLock(path)
	if err != nil {
		t.Fatal("the lock was not let go")
	}
	again.Close()
}
