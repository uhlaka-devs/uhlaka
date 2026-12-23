package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"io"
	"log"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// How the program's own lines to the launcher start (DESKTOP_LINE in src/site/desktop.ts); every other line is its log.
const linePrefix = "@uhlaka-desktop "

type readyMessage struct {
	URL    string            `json:"url"`
	Folder string            `json:"folder"`
	Words  map[string]string `json:"words"`
}

type updateMessage struct {
	Version string `json:"version"`
	Label   string `json:"label"`
}

type message struct {
	Ready  *readyMessage  `json:"ready"`
	Update *updateMessage `json:"update"`
	Failed string         `json:"failed"`
}

// child is the program, running. It stops when its standard input ends: also when the launcher is killed.
type child struct {
	command  *exec.Cmd
	input    io.WriteCloser
	messages chan message
	finished chan struct{}
	err      error
	stopping atomic.Bool
}

// readLine is one line the program wrote: a message, or part of its log.
func readLine(line string) (message, bool) {
	text, ok := strings.CutPrefix(line, linePrefix)
	if !ok {
		return message{}, false
	}
	var m message
	if json.Unmarshal([]byte(text), &m) != nil {
		return message{}, false
	}
	return m, true
}

func startChild(program, sites, data string) (*child, error) {
	command := exec.Command(program, "desktop", sites)
	command.Dir = data
	hideWindow(command)
	input, err := command.StdinPipe()
	if err != nil {
		return nil, err
	}
	output, err := command.StdoutPipe()
	if err != nil {
		return nil, err
	}
	errors_, err := command.StderrPipe()
	if err != nil {
		return nil, err
	}
	if err := command.Start(); err != nil {
		return nil, err
	}
	c := &child{command: command, input: input, messages: make(chan message, 8), finished: make(chan struct{})}
	go func() {
		var failed string
		var last []string
		var mu sync.Mutex
		var reading sync.WaitGroup
		reading.Add(2)
		// Errors are kept too, a few lines, for a program that ends without saying why.
		go func() {
			defer reading.Done()
			eachLine(errors_, func(line string) {
				log.Print(line)
				mu.Lock()
				last = append(last, line)
				if len(last) > 20 {
					last = last[1:]
				}
				mu.Unlock()
			})
		}()
		go func() {
			defer reading.Done()
			eachLine(output, func(line string) {
				m, ok := readLine(line)
				switch {
				case !ok:
					log.Print(line)
				case m.Failed != "":
					failed = m.Failed
				default:
					// Never written to the log: it carries the admin's key.
					c.messages <- m
				}
			})
		}()
		reading.Wait()
		err := command.Wait()
		switch {
		case failed != "":
			c.err = errors.New(failed)
		case len(last) > 0:
			c.err = errors.New(strings.Join(last, "\n"))
		case err != nil:
			c.err = err
		default:
			c.err = errors.New("the program ended by itself")
		}
		close(c.finished)
		close(c.messages)
	}()
	return c, nil
}

func eachLine(from io.Reader, do func(string)) {
	reader := bufio.NewReader(from)
	for {
		line, err := reader.ReadString('\n')
		if line = strings.TrimRight(line, "\r\n"); line != "" {
			do(line)
		}
		if err != nil {
			return
		}
	}
}

// ended waits for the end, and says why.
func (c *child) ended() error {
	<-c.finished
	return c.err
}

// stopped: the launcher asked it to stop.
func (c *child) stopped() bool { return c.stopping.Load() }

// stop asks the program to close the site and waits; one that does not answer is ended.
func (c *child) stop() {
	c.stopping.Store(true)
	_ = c.input.Close()
	select {
	case <-c.finished:
	case <-time.After(15 * time.Second):
		log.Print("the program did not stop when asked; ended")
		_ = c.command.Process.Kill()
		<-c.finished
	}
}
