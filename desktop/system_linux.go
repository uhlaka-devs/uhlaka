package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

func dataFolder() (string, error) {
	if data := os.Getenv("XDG_DATA_HOME"); filepath.IsAbs(data) {
		return filepath.Join(data, "uhlaka"), nil
	}
	home, err := os.UserHomeDir()
	return filepath.Join(home, ".local", "share", "uhlaka"), err
}

// documentsFolder: "Documents" in the person's language, as the desktop names it.
func documentsFolder() (string, error) {
	home, err := os.UserHomeDir()
	if out, err := exec.Command("xdg-user-dir", "DOCUMENTS").Output(); err == nil {
		if folder := strings.TrimSpace(string(out)); filepath.IsAbs(folder) && folder != home {
			return folder, nil
		}
	}
	return filepath.Join(home, "Documents"), err
}

func openWithSystem(what string) error {
	command := exec.Command("xdg-open", what)
	if err := command.Start(); err != nil {
		return err
	}
	go func() { _ = command.Wait() }()
	return nil
}

// Each double click starts the app again on Linux: a second one asks the first (control.go).
func onReopen(func()) {}
