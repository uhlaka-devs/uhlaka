// Uhlaka's desktop app (ADR 0087 d2): the launcher around the program.
//
// A double click starts the program on the site kept in Documents/Uhlaka and
// opens its admin in the browser. An icon in the tray (the menu bar on macOS)
// says it runs, opens the admin again, updates it and stops it. The launcher
// holds no part of Uhlaka itself: everything about sites is the program's
// (`uhlaka desktop`, src/site/desktop.ts), and what the two say to each other
// is in child.go.
//
//	Uhlaka            starts, or, when it already runs, opens the admin again
//	Uhlaka --stop     stops the one that runs (for a desktop with no tray)
//	Uhlaka --no-tray  starts without an icon
//
// For tests: UHLAKA_APP_DATA and UHLAKA_APP_SITES name other folders, and
// UHLAKA_APP_BROWSER a file the addresses are written to instead of opened.
package main

import (
	"fmt"
	"log"
	"os"
	"os/signal"
	"path/filepath"
	"slices"
	"syscall"

	"fyne.io/systray"
)

// The version of the program this app carries, given by tools/desktop.ts.
var version = "0.0.0"

func main() {
	stop := slices.Contains(os.Args[1:], "--stop")
	noTray := slices.Contains(os.Args[1:], "--no-tray")

	data, sites, err := folders()
	if err == nil {
		err = os.MkdirAll(data, 0o700)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "Uhlaka:", err)
		os.Exit(1)
	}

	lock, err := takeLock(filepath.Join(data, "running.lock"))
	if err != nil {
		// Another one runs: it does what this one was asked, and this one ends.
		action := "open"
		if stop {
			action = "stop"
		}
		if err := askRunning(data, action); err != nil {
			fmt.Fprintln(os.Stderr, "Uhlaka:", err)
			os.Exit(1)
		}
		return
	}
	defer lock.Close()
	if stop {
		return
	}

	logs, err := openLog(filepath.Join(data, "uhlaka.log"))
	if err == nil {
		log.SetOutput(logs)
		defer logs.Close()
	}

	a := newApp(data, sites)
	control, err := startControl(data, a)
	if err != nil {
		log.Printf("the app cannot be reached by a second start: %v", err)
	} else {
		a.control = control
		defer control.close()
	}

	signals := make(chan os.Signal, 1)
	signal.Notify(signals, os.Interrupt, syscall.SIGTERM)
	go func() {
		<-signals
		a.quit()
	}()

	if noTray {
		go a.run()
		<-a.done
		return
	}
	systray.Run(func() {
		onReopen(a.open)
		a.drawTray()
		go func() {
			<-a.done
			systray.Quit()
		}()
		go a.run()
	}, a.quit)
	a.quit()
}
