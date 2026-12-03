package myserver

// Limiting the web app at "/". An installed app is someone else's code, so
// with Config.App set the requests its pages make get only the app's
// folders. Browsers keep sites apart by origin, so the app and the file
// manager must not share one: the app keeps http://127.0.0.1:PORT/ and the
// file manager moves to http://localhost:PORT/_myweb/.
//
// Which requests are the app's: those from a browser page of this server
// that isn't the file manager (Origin, or Sec-Fetch-Site: same-origin when a
// GET carries no Origin), and those from pages of other sites that aren't
// allowed by CORS. Requests without either header come from programs (curl,
// scripts) or from the user typing an address, and are not limited; nor are
// the file manager's and allowed CORS sites'. Single-user only: with
// Config.Access, people's own permissions apply.

import (
	"errors"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
)

// Folder is a folder of the data folder an app may use.
type Folder struct {
	Path     string `json:"path"`               // e.g. /rx-graphic-editor
	ReadOnly bool   `json:"readOnly,omitempty"` // read, but not write
	Links    bool   `json:"links,omitempty"`    // read through links out of the data folder
}

// AppAccess limits the app at "/" to some folders.
type AppAccess struct {
	Name string
	// Folders are what it may use now; called for each request, as they
	// change with updates and grants.
	Folders func() []Folder
}

// ManagerHost is the host name the file manager is served on while the app
// is limited.
const ManagerHost = "localhost"

// appLimited reports whether the app at "/" is limited (and the file
// manager is therefore at ManagerHost).
func (s *Server) appLimited() bool { return s.cfg.App != nil && s.cfg.Access == nil }

// anyApps reports whether some app's requests are limited: the one at "/"
// or one mounted on a port of its own (see mounts.go; the only way
// multi-user).
func (s *Server) anyApps() bool {
	return (s.cfg.Access == nil && s.cfg.App != nil) || s.mountCount() > 0
}

// unknownPage is what pages of sites CORS doesn't allow may use: nothing.
var unknownPage = &AppAccess{Name: "unknown page", Folders: func() []Folder { return nil }}

// appFrom returns the app whose pages r comes from (see above), or nil
// when r is not limited.
func (s *Server) appFrom(r *http.Request) *AppAccess {
	if !s.anyApps() {
		return nil
	}
	origin := r.Header.Get("Origin")
	if origin == "" {
		switch r.Header.Get("Sec-Fetch-Site") {
		case "same-origin":
			origin = s.Scheme() + "://" + r.Host // a page of the address it asks
		case "same-site", "cross-site":
			if userNavigation(r) {
				return nil // the user following a link: what opens, the page can't read
			}
			return unknownPage // some other page: the least it may do
		case "none":
			return nil // the user typing an address
		default:
			// No Sec-Fetch-Site: a program, or a browser that doesn't
			// send it (old Safari; every browser over plain http to an
			// address other than localhost, e.g. myweb-team on a LAN).
			if !browser(r) {
				return nil
			}
			if ref, err := url.Parse(r.Referer()); err == nil && ref.Host != "" {
				origin = ref.Scheme + "://" + ref.Host // the page it came from, when it tells
			} else if m := s.mountAt(r); m != nil {
				return m.Access // an app's address: its pages, or the user typing it
			} else if s.appLimited() && !s.isManagerHost(r.Host) {
				return s.cfg.App
			} else {
				return nil
			}
		}
	}
	u, err := url.Parse(origin)
	if err != nil || u.Host == "" {
		return unknownPage // "null": sandboxed frames, files
	}
	if s.isManagerHost(u.Host) {
		return nil
	}
	if m := s.mountFor(u.Host); m != nil {
		return m.Access // a page of a mounted app, asking any of our ports
	}
	if u.Host == r.Host { // a page of the main port that isn't the file manager's address
		if s.appLimited() {
			return s.cfg.App
		}
		return nil // the file manager itself, at "/"
	}
	if s.cors.OriginAllowed(&http.Request{Header: http.Header{"Origin": {origin}}}) {
		return nil
	}
	return unknownPage
}

// userNavigation: is r the user opening a page — a link followed, a page
// reloaded — from another site's page, or from a data page of ours (HTML in
// the data folder runs in a sandbox, so to the browser it is of no site and
// what it opens is cross-site)? The page that linked can't read what opens,
// so it is the user's request, as a typed address is. Images, styles, fetch
// and writes from such pages stay limited.
func userNavigation(r *http.Request) bool {
	return (r.Method == http.MethodGet || r.Method == http.MethodHead) &&
		r.Header.Get("Sec-Fetch-Mode") == "navigate" && r.Header.Get("Sec-Fetch-Dest") == "document"
}

// browser reports whether r comes from a web browser (programs don't
// pretend to be one, unless they are the user's own).
func browser(r *http.Request) bool { return strings.HasPrefix(r.UserAgent(), "Mozilla/") }

// limitTo is what person u may do from app a's pages: their own rights,
// within the app's folders (multi-user). Nobody signed in: nothing.
func (s *Server) limitTo(u *User, a *AppAccess) *User {
	if u == nil {
		return nil
	}
	c := *u // who they are (and their Home) decides their rights: keep it
	c.isApp, c.app = true, a.Folders()
	return &c
}

// isManagerHost: host (with port) is the file manager's address while the
// app at "/" is limited.
func (s *Server) isManagerHost(host string) bool {
	h, p, err := net.SplitHostPort(host)
	return err == nil && h == ManagerHost && p == strconv.Itoa(s.port)
}

// managerBase is where the file manager is: http://localhost:PORT while the
// app at "/" is limited, else the main address.
func (s *Server) managerBase() string {
	if s.appLimited() {
		return s.urlFor(ManagerHost)
	}
	return s.URL()
}

// managerBaseFor is managerBase as r's browser reaches it: on a LAN, the
// host name it used with the main port.
func (s *Server) managerBaseFor(r *http.Request) string {
	if s.appLimited() {
		return s.managerBase()
	}
	return s.urlFor(requestHostname(r))
}

// requestHostname is the host name r was sent to, without its port.
func requestHostname(r *http.Request) string {
	if h, _, err := net.SplitHostPort(r.Host); err == nil {
		return strings.Trim(h, "[]")
	}
	if r.Host != "" {
		return r.Host
	}
	return "127.0.0.1"
}

// appUser is the identity an app's requests get.
func (s *Server) appUser(a *AppAccess) *User {
	folders := a.Folders()
	home := ""
	for _, f := range folders {
		if !f.ReadOnly {
			home = path.Clean("/" + f.Path)
			break
		}
	}
	return &User{Name: a.Name, Role: "app", Home: home, isApp: true, app: folders}
}

// appAllows: may the app do act on p?
func appAllows(folders []Folder, act Action, p string) bool {
	if act == ActAdmin {
		return false
	}
	p = path.Clean("/" + p)
	if IsReserved(p) {
		// a version or a deleted file of one of its files may be read
		if orig := originalOf(p); orig != "" && act == ActRead {
			return appAllows(folders, act, orig)
		}
		return false
	}
	allowed := false
	for _, f := range folders {
		d := path.Clean("/" + f.Path)
		if d == "/" || p == d || strings.HasPrefix(p, d+"/") {
			if act == ActRead || !f.ReadOnly {
				return true
			}
			allowed = allowed || act == ActRead
		}
	}
	return allowed
}

// appAllowsReal: may the app do act on where p really is? A symbolic link
// in one of its folders may lead elsewhere in the data folder, or out of
// it: what it leads to must be the app's too. (The app can't make links;
// they are the user's.) Out of the data folder nothing is the app's, unless
// the user granted the folder the link is in with Links: then it may read
// there, never write.
func (s *Server) appAllowsReal(folders []Folder, act Action, p string) bool {
	root, err := filepath.EvalSymlinks(s.cfg.Root)
	if err != nil {
		return false
	}
	real, err := realPath(s.ResolvePath(p))
	if err != nil {
		return false
	}
	rel, err := filepath.Rel(root, real)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || filepath.IsAbs(rel) {
		return act == ActRead && appLinksOut(folders, p) // out of the data folder
	}
	rp := path.Clean("/" + filepath.ToSlash(rel))
	return rp == path.Clean("/"+p) || appAllows(folders, act, rp)
}

// appLinksOut: is p in a folder of the app's granted with Links?
func appLinksOut(folders []Folder, p string) bool {
	p = path.Clean("/" + p)
	for _, f := range folders {
		d := path.Clean("/" + f.Path)
		if f.Links && (d == "/" || p == d || strings.HasPrefix(p, d+"/")) {
			return true
		}
	}
	return false
}

// realPath is p with the symbolic links of its longest existing part
// resolved; the rest, still to be made, is appended. A link to nothing is
// refused: writing through it would make its target.
func realPath(p string) (string, error) {
	rest := ""
	for {
		r, err := filepath.EvalSymlinks(p)
		if err == nil {
			return filepath.Join(r, rest), nil
		}
		if !errors.Is(err, fs.ErrNotExist) {
			return "", err
		}
		if _, lerr := os.Lstat(p); lerr == nil {
			return "", err // a link to nothing
		}
		parent := filepath.Dir(p)
		if parent == p {
			return "", err
		}
		rest = filepath.Join(filepath.Base(p), rest)
		p = parent
	}
}

// appTraverses: is dir on the way to one of the app's folders?
func appTraverses(folders []Folder, dir string) bool {
	dir = path.Clean("/" + dir)
	for _, f := range folders {
		d := path.Clean("/" + f.Path)
		if dir == "/" || strings.HasPrefix(d, dir+"/") {
			return true
		}
	}
	return false
}

// managerOnItsHost sends the file manager's pages to the manager's address
// while the app is limited, and keeps other sites from framing them.
func (s *Server) managerOnItsHost(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if (s.appLimited() && !s.isManagerHost(r.Host)) || s.mountAt(r) != nil {
			http.Redirect(w, r, s.managerBaseFor(r)+r.URL.RequestURI(), http.StatusTemporaryRedirect)
			return
		}
		w.Header().Set("Content-Security-Policy", "frame-ancestors 'self'")
		w.Header().Set("X-Frame-Options", "SAMEORIGIN")
		next.ServeHTTP(w, r)
	})
}

// appOnItsHost sends the app's pages to the app's address: served from the
// file manager's, they would act with its rights.
func (s *Server) appOnItsHost(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.appLimited() && s.isManagerHost(r.Host) {
			u := *r.URL
			u.Scheme, u.Host = "http", net.JoinHostPort("127.0.0.1", strconv.Itoa(s.port))
			http.Redirect(w, r, u.String(), http.StatusTemporaryRedirect)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// sandboxDataPages: a data file that can run scripts (an HTML page an app
// wrote, or one saved from the web) runs them in a sandbox with an origin of
// its own, so opened at the file manager's or an app's address it doesn't
// act with their rights. Config.TrustHTML lets them run as the server, but
// not while an app is limited.
func (s *Server) sandboxDataPages(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !s.cfg.TrustHTML || s.anyApps() {
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w = &sandboxScripts{ResponseWriter: w}
		}
		next.ServeHTTP(w, r)
	})
}

type sandboxScripts struct {
	http.ResponseWriter
	wrote bool
}

func (s *sandboxScripts) WriteHeader(code int) {
	if !s.wrote {
		s.wrote = true
		if scriptable(s.Header().Get("Content-Type")) {
			s.Header().Set("Content-Security-Policy", "sandbox allow-scripts allow-popups allow-forms allow-downloads")
		}
	}
	s.ResponseWriter.WriteHeader(code)
}

func (s *sandboxScripts) Write(b []byte) (int, error) {
	if !s.wrote {
		s.WriteHeader(http.StatusOK)
	}
	return s.ResponseWriter.Write(b)
}

func scriptable(contentType string) bool {
	ct := strings.ToLower(strings.TrimSpace(strings.Split(contentType, ";")[0]))
	switch ct {
	case "text/html", "application/xhtml+xml", "image/svg+xml", "text/xml", "application/xml", "text/xsl":
		return true
	}
	return ct == "" || strings.HasSuffix(ct, "+xml")
}
