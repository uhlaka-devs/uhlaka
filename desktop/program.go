package main

import (
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
)

// bundledProgram is the program this app carries: beside the launcher, or in
// the app's Resources on macOS, where each kind of processor has its own.
func bundledProgram() string {
	self, err := os.Executable()
	if err != nil {
		return ""
	}
	if real, err := filepath.EvalSymlinks(self); err == nil {
		self = real
	}
	switch runtime.GOOS {
	case "windows":
		return filepath.Join(filepath.Dir(self), "uhlaka-program.exe")
	case "darwin":
		return filepath.Join(filepath.Dir(self), "..", "Resources", "uhlaka-"+runtime.GOARCH)
	}
	return filepath.Join(filepath.Dir(self), "uhlaka-program")
}

// installProgram puts the program the app carries in the app's own folder,
// where `uhlaka update` can replace it: inside the app it could not (an
// AppImage is read only, a macOS app is signed as a whole). One already there
// stays, unless the app carries a newer one.
func installProgram(from, to, carried string) error {
	if _, err := os.Stat(to); err == nil {
		there := programVersion(to)
		if there != "" && !newer(carried, there) {
			return nil
		}
		log.Printf("the app carries %s, in place of %s", carried, there)
	}
	if err := os.MkdirAll(filepath.Dir(to), 0o700); err != nil {
		return err
	}
	fresh := to + ".new"
	if err := copyFile(from, fresh); err != nil {
		return fmt.Errorf("the program could not be put in place: %w", err)
	}
	// The one it replaces is kept beside it, as `uhlaka update` keeps it (ADR 0045 d4).
	if _, err := os.Stat(to); err == nil {
		_ = os.Remove(to + ".previous")
		if err := os.Rename(to, to+".previous"); err != nil {
			return err
		}
	}
	if err := os.Rename(fresh, to); err != nil {
		return err
	}
	if runtime.GOOS == "darwin" {
		// macOS runs only what is signed, by this computer at least.
		if out, err := exec.Command("codesign", "--force", "--sign", "-", to).CombinedOutput(); err != nil {
			log.Printf("codesign: %s", out)
		}
	}
	return nil
}

func copyFile(from, to string) error {
	source, err := os.Open(from)
	if err != nil {
		return err
	}
	defer source.Close()
	target, err := os.OpenFile(to, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o755)
	if err != nil {
		return err
	}
	if _, err := io.Copy(target, source); err != nil {
		target.Close()
		return err
	}
	return target.Close()
}

// programVersion asks a program which it is: "uhlaka 0.1.0-alpha.17". "" when it does not run.
func programVersion(program string) string {
	command := exec.Command(program, "version")
	// Never the folder the app was started from: Bun reads settings (bunfig.toml) from where a program starts.
	command.Dir = filepath.Dir(program)
	hideWindow(command)
	out, err := command.Output()
	if err != nil {
		return ""
	}
	words := strings.Fields(string(out))
	if len(words) == 0 {
		return ""
	}
	return words[len(words)-1]
}

// newer says whether version a comes after b, as `newer` in src/site/update.ts does (ADR 0045).
func newer(a, b string) bool {
	coreA, preA, _ := strings.Cut(strings.TrimPrefix(a, "v"), "-")
	coreB, preB, _ := strings.Cut(strings.TrimPrefix(b, "v"), "-")
	if order := compareParts(coreA, coreB); order != 0 {
		return order > 0
	}
	if preA == "" || preB == "" {
		return preA == "" && preB != ""
	}
	return compareParts(preA, preB) > 0
}

func compareParts(a, b string) int {
	as, bs := strings.Split(a, "."), strings.Split(b, ".")
	for i := 0; i < len(as) && i < len(bs); i++ {
		x, errX := strconv.Atoi(as[i])
		y, errY := strconv.Atoi(bs[i])
		switch {
		case errX == nil && errY == nil:
			if x != y {
				return x - y
			}
		case errX == nil:
			return -1 // a number comes before a word
		case errY == nil:
			return 1
		default:
			if order := strings.Compare(as[i], bs[i]); order != 0 {
				return order
			}
		}
	}
	return len(as) - len(bs)
}

const logMax = 1 << 20

// openLog adds to the app's log, started again when it grows past a megabyte.
func openLog(path string) (*os.File, error) {
	if info, err := os.Stat(path); err == nil && info.Size() > logMax {
		_ = os.Remove(path + ".old")
		_ = os.Rename(path, path+".old")
	}
	return os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
}

// folders: the app's own folder, and the one the sites are kept in.
func folders() (data, sites string, err error) {
	if data = os.Getenv("UHLAKA_APP_DATA"); data == "" {
		if data, err = dataFolder(); err != nil {
			return
		}
	}
	if sites = os.Getenv("UHLAKA_APP_SITES"); sites == "" {
		var documents string
		if documents, err = documentsFolder(); err != nil {
			return
		}
		sites = filepath.Join(documents, "Uhlaka")
	}
	return
}

// browse opens an address, a page or a folder as a double click on it would.
func browse(what string) error {
	if file := os.Getenv("UHLAKA_APP_BROWSER"); file != "" {
		f, err := os.OpenFile(file, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
		if err != nil {
			return err
		}
		defer f.Close()
		_, err = fmt.Fprintln(f, what)
		return err
	}
	return openWithSystem(what)
}
