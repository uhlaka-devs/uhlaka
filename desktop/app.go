package main

import (
	_ "embed"
	"errors"
	"html"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"

	"fyne.io/systray"
)

//go:embed icons/tray.png
var trayPNG []byte

//go:embed icons/uhlaka.ico
var trayICO []byte

// app is the one Uhlaka that runs on this computer: the program it started, and the icon that says so.
type app struct {
	data    string // the app's own folder: the program, its log
	sites   string // Documents/Uhlaka
	control *control

	mu      sync.Mutex
	child   *child
	url     string // the admin's address, with its key; "" while the program does not run
	folder  string // the site's folder
	words   map[string]string
	busy    bool // starting or updating
	leaving bool

	once sync.Once
	done chan struct{}

	status, openItem, folderItem, updateItem, quitItem *systray.MenuItem
}

func newApp(data, sites string) *app {
	return &app{data: data, sites: sites, done: make(chan struct{}), words: map[string]string{
		// English until the program says them in the site's language.
		"running": "Uhlaka is running", "open": "Open the admin", "folder": "Show the site's folder",
		"updating": "Updating…", "stopped": "Uhlaka has stopped", "quit": "Stop Uhlaka",
	}}
}

func (a *app) program() string {
	name := "uhlaka"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	return filepath.Join(a.data, "program", name)
}

// run puts the program in place and starts it.
func (a *app) run() {
	a.mu.Lock()
	if a.busy || a.leaving || a.child != nil {
		a.mu.Unlock()
		return
	}
	a.busy = true
	a.mu.Unlock()

	err := installProgram(bundledProgram(), a.program(), version)
	if err == nil {
		err = a.start()
	}
	a.mu.Lock()
	a.busy = false
	a.mu.Unlock()
	if err != nil {
		a.failed(err)
	}
}

// start runs the program and waits until it says the site is open.
func (a *app) start() error {
	c, err := startChild(a.program(), a.sites, a.data)
	if err != nil {
		return err
	}
	a.mu.Lock()
	a.child = c
	leaving := a.leaving
	a.mu.Unlock()
	if leaving {
		c.stop()
		return nil
	}

	ready := make(chan error, 1)
	go func() {
		opened := false
		for m := range c.messages {
			switch {
			case m.Ready != nil:
				a.opened(m.Ready)
				opened = true
				ready <- nil
			case m.Update != nil:
				a.offerUpdate(m.Update)
			}
		}
		// The messages end when the program does.
		err := c.ended()
		a.mu.Lock()
		expected := a.leaving || c.stopped()
		if a.child == c {
			a.child, a.url = nil, ""
		}
		a.mu.Unlock()
		if !opened {
			ready <- err
			return
		}
		if !expected {
			a.failed(err)
		}
	}()
	if err := <-ready; err != nil {
		if c.stopped() {
			return nil
		}
		return err
	}
	a.show()
	return nil
}

func (a *app) opened(r *readyMessage) {
	a.mu.Lock()
	a.url, a.folder = r.URL, r.Folder
	for key, word := range r.Words {
		a.words[key] = word
	}
	a.mu.Unlock()
	log.Printf("the site in %s is open", r.Folder)
	a.say("running")
}

// open shows the admin, starting the program again if it stopped.
func (a *app) open() {
	a.mu.Lock()
	running, busy := a.url != "", a.busy
	a.mu.Unlock()
	switch {
	case running:
		a.show()
	case !busy:
		go a.run()
	}
}

// show opens the admin in the browser, through an address that works once: the
// admin's own carries its key, and what a program is started with can be read
// by others on the same computer.
func (a *app) show() {
	a.mu.Lock()
	url := a.url
	a.mu.Unlock()
	if url == "" {
		return
	}
	if a.control != nil {
		url = a.control.once(url)
	}
	if err := browse(url); err != nil {
		log.Printf("the browser did not open: %v", err)
	}
}

func (a *app) failed(err error) {
	a.say("stopped")
	a.problem("Uhlaka has stopped", err)
}

// problem says what went wrong where a person sees it, with no terminal: a page in the browser.
func (a *app) problem(title string, err error) {
	log.Printf("%s: %v", title, err)
	page := filepath.Join(a.data, "problem.html")
	text := "<!doctype html><meta charset=\"utf-8\"><title>Uhlaka</title>" +
		"<style>body{font:16px/1.6 system-ui,sans-serif;max-width:40rem;margin:15vh auto;padding:0 1.5rem}pre{white-space:pre-wrap;padding:1rem;background:#8882;border-radius:.5rem}</style>" +
		"<h1>" + title + "</h1><p>Your site is safe, in <code>" + html.EscapeString(a.sites) + "</code>. This is what the program said:</p>" +
		"<pre>" + html.EscapeString(err.Error()) + "</pre><p>More is in <code>" + html.EscapeString(filepath.Join(a.data, "uhlaka.log")) + "</code>.</p>"
	if os.WriteFile(page, []byte(text), 0o600) == nil {
		_ = browse(page)
	}
}

func (a *app) drawTray() {
	if runtime.GOOS == "windows" {
		systray.SetIcon(trayICO)
	} else {
		systray.SetIcon(trayPNG)
	}
	systray.SetTooltip("Uhlaka")
	a.status = systray.AddMenuItem("Uhlaka", "")
	a.status.Disable()
	systray.AddSeparator()
	a.openItem = systray.AddMenuItem(a.words["open"], "")
	a.folderItem = systray.AddMenuItem(a.words["folder"], "")
	a.updateItem = systray.AddMenuItem("", "")
	a.updateItem.Hide()
	systray.AddSeparator()
	a.quitItem = systray.AddMenuItem(a.words["quit"], "")
	go func() {
		for {
			select {
			case <-a.openItem.ClickedCh:
				a.open()
			case <-a.folderItem.ClickedCh:
				a.mu.Lock()
				folder := a.folder
				a.mu.Unlock()
				if folder != "" {
					_ = browse(folder)
				}
			case <-a.updateItem.ClickedCh:
				go a.update()
			case <-a.quitItem.ClickedCh:
				go a.quit()
			case <-a.done:
				return
			}
		}
	}()
}

// say puts a state in the tray, and the menu in the site's language.
func (a *app) say(state string) {
	if a.status == nil {
		return
	}
	a.mu.Lock()
	status, open, folder, quit := a.words[state], a.words["open"], a.words["folder"], a.words["quit"]
	a.mu.Unlock()
	a.status.SetTitle(status)
	a.openItem.SetTitle(open)
	a.folderItem.SetTitle(folder)
	a.quitItem.SetTitle(quit)
	systray.SetTooltip(status)
}

func (a *app) offerUpdate(u *updateMessage) {
	log.Printf("version %s is out", u.Version)
	if a.updateItem != nil {
		a.updateItem.SetTitle(u.Label)
		a.updateItem.Show()
	}
}

// update has the program replace itself, as `uhlaka update` does with the
// release's signature checked (ADR 0045, ADR 0098), and starts it again.
func (a *app) update() {
	a.mu.Lock()
	if a.busy || a.leaving {
		a.mu.Unlock()
		return
	}
	a.busy = true
	c := a.child
	a.mu.Unlock()
	a.say("updating")
	if c != nil {
		c.stop()
	}
	command := exec.Command(a.program(), "update")
	command.Dir = a.data
	hideWindow(command)
	out, err := command.CombinedOutput()
	said := strings.TrimSpace(string(out))
	log.Printf("update: %s", said)
	if err == nil && a.updateItem != nil {
		a.updateItem.Hide()
	}
	if err != nil {
		a.problem("Uhlaka was not updated", errors.New(said))
	}
	// Updated or not, the site opens again.
	err = a.start()
	a.mu.Lock()
	a.busy = false
	a.mu.Unlock()
	if err != nil {
		a.failed(err)
	}
}

func (a *app) quit() {
	a.once.Do(func() {
		a.mu.Lock()
		a.leaving = true
		c := a.child
		a.mu.Unlock()
		if c != nil {
			c.stop()
		}
		log.Print("stopped")
		close(a.done)
	})
	<-a.done
}
