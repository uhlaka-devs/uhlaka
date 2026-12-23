package main

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// control is how a second double click reaches the Uhlaka that runs: a door on
// this computer only, whose address and key are in a file only its owner reads.
type control struct {
	file   string
	server *http.Server
	base   string

	mu    sync.Mutex
	pages map[string]string // the addresses that work once, and where each leads
}

type runningFile struct {
	Address string `json:"address"`
	Key     string `json:"key"`
}

func secret() string {
	bytes := make([]byte, 32)
	_, _ = rand.Read(bytes)
	return hex.EncodeToString(bytes)
}

func startControl(data string, a *app) (*control, error) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	key := secret()
	c := &control{file: filepath.Join(data, "running.json"), base: "http://" + listener.Addr().String(), pages: map[string]string{}}
	mux := http.NewServeMux()
	asked := func(do func()) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodPost || subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Uhlaka-Key")), []byte(key)) != 1 {
				http.Error(w, "not found", http.StatusNotFound)
				return
			}
			do()
			w.WriteHeader(http.StatusNoContent)
		}
	}
	mux.HandleFunc("/open", asked(a.open))
	mux.HandleFunc("/stop", asked(func() { go a.quit() }))
	mux.HandleFunc("/go/", func(w http.ResponseWriter, r *http.Request) {
		c.mu.Lock()
		name := strings.TrimPrefix(r.URL.Path, "/go/")
		to, ok := c.pages[name]
		delete(c.pages, name)
		c.mu.Unlock()
		if !ok {
			http.Error(w, "This address worked once. Open Uhlaka again.", http.StatusGone)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Referrer-Policy", "no-referrer")
		http.Redirect(w, r, to, http.StatusFound)
	})
	c.server = &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	go func() { _ = c.server.Serve(listener) }()
	text, _ := json.Marshal(runningFile{Address: c.base, Key: key})
	_ = os.Remove(c.file)
	if err := os.WriteFile(c.file, text, 0o600); err != nil {
		_ = c.server.Close()
		return nil, err
	}
	return c, nil
}

// once gives an address that leads to another one time, within a minute.
func (c *control) once(to string) string {
	name := secret()
	c.mu.Lock()
	c.pages[name] = to
	c.mu.Unlock()
	time.AfterFunc(time.Minute, func() {
		c.mu.Lock()
		delete(c.pages, name)
		c.mu.Unlock()
	})
	return c.base + "/go/" + name
}

func (c *control) close() {
	_ = os.Remove(c.file)
	_ = c.server.Close()
}

// askRunning has the Uhlaka that runs open its admin or stop. One that has only just started is waited for.
func askRunning(data, action string) error {
	client := &http.Client{Timeout: 5 * time.Second}
	for range 20 {
		text, err := os.ReadFile(filepath.Join(data, "running.json"))
		var running runningFile
		if err == nil && json.Unmarshal(text, &running) == nil && strings.HasPrefix(running.Address, "http://127.0.0.1:") {
			request, _ := http.NewRequest(http.MethodPost, running.Address+"/"+action, nil)
			request.Header.Set("X-Uhlaka-Key", running.Key)
			if response, err := client.Do(request); err == nil {
				_ = response.Body.Close()
				if response.StatusCode == http.StatusNoContent {
					return nil
				}
			}
		}
		time.Sleep(250 * time.Millisecond)
	}
	return errors.New("Uhlaka already runs, and does not answer")
}
