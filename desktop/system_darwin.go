package main

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework Cocoa
void uhlakaOnReopen(void);
*/
import "C"

import (
	"os"
	"os/exec"
	"path/filepath"
)

func dataFolder() (string, error) {
	home, err := os.UserHomeDir()
	return filepath.Join(home, "Library", "Application Support", "Uhlaka"), err
}

func documentsFolder() (string, error) {
	home, err := os.UserHomeDir()
	return filepath.Join(home, "Documents"), err
}

func openWithSystem(what string) error { return exec.Command("open", what).Run() }

var reopened func()

//export uhlakaReopened
func uhlakaReopened() {
	if reopened != nil {
		go reopened()
	}
}

// onReopen: macOS never starts an app twice. A double click on one that runs is an event, taken here.
func onReopen(do func()) {
	reopened = do
	C.uhlakaOnReopen()
}
