package api

import (
	"context"
	"crypto/subtle"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"

	"se2planner/internal/store"
)

const (
	adminCookie   = "se2_admin"
	loginCookie   = "se2_login"
	adminLifetime = 12 * time.Hour
	loginLifetime = 10 * time.Minute
	callbackPath  = "/api/auth/callback"
)

// cookieFor adds the prefix that makes browsers take a cookie only over https and
// only from this very host. Without it, another subdomain or a tampered http page
// could plant a cookie, and with it a session that someone else knows.
func cookieFor(name string, secure bool) string {
	if secure {
		return "__Host-" + name
	}
	return name
}

// Auth signs administrators in with OpenID Connect, for example with Authentik.
// Sessions are kept in memory: after a restart administrators sign in again.
type Auth struct {
	issuer, clientID, clientSecret, publicURL, group string

	client   *http.Client
	mu       sync.Mutex
	provider *oidc.Provider // nil until the first login
	sessions map[store.Owner]adminSession
}

type adminSession struct {
	name    string
	expires time.Time
}

// NewAuth returns nil when no issuer is set. Then nobody is an administrator.
// With a group, only its members are.
func NewAuth(issuer, clientID, clientSecret, publicURL, group string) (*Auth, error) {
	if issuer == "" {
		return nil, nil
	}
	if clientID == "" || clientSecret == "" {
		return nil, errors.New("OIDC_ISSUER needs OIDC_CLIENT_ID and OIDC_CLIENT_SECRET")
	}
	u, err := url.Parse(publicURL)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || strings.Trim(u.Path, "/") != "" {
		return nil, errors.New("OIDC_ISSUER needs PUBLIC_URL, the address of the planner, for example https://se2.example.com")
	}
	return &Auth{
		issuer: issuer, clientID: clientID, clientSecret: clientSecret, group: group,
		publicURL: u.Scheme + "://" + u.Host,
		client:    &http.Client{Timeout: 10 * time.Second},
		sessions:  map[store.Owner]adminSession{},
	}, nil
}

// config asks the provider for its addresses, once it answers.
func (a *Auth) config() (*oauth2.Config, *oidc.IDTokenVerifier, error) {
	a.mu.Lock()
	p := a.provider
	a.mu.Unlock()
	if p == nil {
		var err error
		// The provider keeps this context to load keys later, so it is not the request's.
		if p, err = oidc.NewProvider(oidc.ClientContext(context.Background(), a.client), a.issuer); err != nil {
			return nil, nil, err
		}
		a.mu.Lock()
		a.provider = p
		a.mu.Unlock()
	}
	return &oauth2.Config{
		ClientID: a.clientID, ClientSecret: a.clientSecret, Endpoint: p.Endpoint(),
		RedirectURL: a.publicURL + callbackPath, Scopes: []string{oidc.ScopeOpenID, "profile", "email"},
	}, p.Verifier(&oidc.Config{ClientID: a.clientID}), nil
}

func (a *Auth) secure() bool { return strings.HasPrefix(a.publicURL, "https:") }

func (a *Auth) cookie(name, value string, life time.Duration) *http.Cookie {
	c := &http.Cookie{
		Name: cookieFor(name, a.secure()), Value: value, Path: "/", MaxAge: int(life.Seconds()),
		HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: a.secure(),
	}
	if value == "" {
		c.MaxAge = -1
	}
	return c
}

// admin returns the name of the signed-in administrator, or "".
func (a *Auth) admin(r *http.Request) string {
	if a == nil {
		return ""
	}
	c, err := r.Cookie(cookieFor(adminCookie, a.secure()))
	if err != nil {
		return ""
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	s, ok := a.sessions[store.OwnerOf(c.Value)]
	if !ok || time.Now().After(s.expires) {
		return ""
	}
	return s.name
}

// login sends the browser to the provider. What has to come back unchanged
// waits in a cookie.
func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	if s.Auth == nil {
		http.Redirect(w, r, "/admin", http.StatusSeeOther)
		return
	}
	cfg, _, err := s.Auth.config()
	if err != nil {
		s.Log.Error("sign-in provider not available", "error", err)
		http.Redirect(w, r, "/admin?login=unavailable", http.StatusSeeOther)
		return
	}
	state, nonce, verifier := store.NewID(), store.NewID(), oauth2.GenerateVerifier()
	http.SetCookie(w, s.Auth.cookie(loginCookie, state+"."+nonce+"."+verifier, loginLifetime))
	http.Redirect(w, r, cfg.AuthCodeURL(state, oidc.Nonce(nonce), oauth2.S256ChallengeOption(verifier)), http.StatusSeeOther)
}

var errNotAdmin = errors.New("not an administrator")

func (s *Server) loginCallback(w http.ResponseWriter, r *http.Request) {
	if s.Auth == nil {
		http.Redirect(w, r, "/admin", http.StatusSeeOther)
		return
	}
	http.SetCookie(w, s.Auth.cookie(loginCookie, "", 0))
	name, err := s.Auth.finish(r)
	if err != nil {
		s.Log.Warn("sign-in failed", "error", err)
		reason := "failed"
		if errors.Is(err, errNotAdmin) {
			reason = "denied"
		}
		http.Redirect(w, r, "/admin?login="+reason, http.StatusSeeOther)
		return
	}
	token := store.NewID() + store.NewID()
	s.Auth.mu.Lock()
	for k, old := range s.Auth.sessions {
		if time.Now().After(old.expires) {
			delete(s.Auth.sessions, k)
		}
	}
	s.Auth.sessions[store.OwnerOf(token)] = adminSession{name, time.Now().Add(adminLifetime)}
	s.Auth.mu.Unlock()
	http.SetCookie(w, s.Auth.cookie(adminCookie, token, adminLifetime))
	s.Log.Info("administrator signed in", "name", name)
	http.Redirect(w, r, "/admin", http.StatusSeeOther)
}

// finish checks the provider's answer and returns the user's name.
func (a *Auth) finish(r *http.Request) (string, error) {
	q := r.URL.Query()
	if e := q.Get("error"); e != "" {
		return "", fmt.Errorf("provider: %s %s", e, q.Get("error_description"))
	}
	c, err := r.Cookie(cookieFor(loginCookie, a.secure()))
	if err != nil {
		return "", errors.New("the sign-in took too long or was started in another browser")
	}
	part := strings.Split(c.Value, ".")
	if len(part) != 3 || subtle.ConstantTimeCompare([]byte(part[0]), []byte(q.Get("state"))) != 1 {
		return "", errors.New("state does not match")
	}
	cfg, verifier, err := a.config()
	if err != nil {
		return "", err
	}
	ctx := oidc.ClientContext(r.Context(), a.client)
	token, err := cfg.Exchange(ctx, q.Get("code"), oauth2.VerifierOption(part[2]))
	if err != nil {
		return "", err
	}
	raw, _ := token.Extra("id_token").(string)
	id, err := verifier.Verify(ctx, raw)
	if err != nil {
		return "", err
	}
	if subtle.ConstantTimeCompare([]byte(id.Nonce), []byte(part[1])) != 1 {
		return "", errors.New("nonce does not match")
	}
	var claims struct {
		Name     string   `json:"name"`
		Username string   `json:"preferred_username"`
		Groups   []string `json:"groups"`
	}
	if err := id.Claims(&claims); err != nil {
		return "", err
	}
	for _, n := range []string{claims.Username, claims.Name, id.Subject} {
		if n != "" {
			claims.Name = n
			break
		}
	}
	if a.group != "" && !slices.Contains(claims.Groups, a.group) {
		return "", fmt.Errorf("%w: %s is not in the group %s", errNotAdmin, claims.Name, a.group)
	}
	return claims.Name, nil
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) (any, error) {
	if s.Auth == nil {
		return map[string]bool{"ok": true}, nil
	}
	if c, err := r.Cookie(cookieFor(adminCookie, s.Auth.secure())); err == nil {
		s.Auth.mu.Lock()
		delete(s.Auth.sessions, store.OwnerOf(c.Value))
		s.Auth.mu.Unlock()
		http.SetCookie(w, s.Auth.cookie(adminCookie, "", 0))
	}
	return map[string]bool{"ok": true}, nil
}

// admin lets only administrators through.
func (s *Server) admin(h handler) handler {
	return func(w http.ResponseWriter, r *http.Request) (any, error) {
		if s.Auth.admin(r) == "" {
			return nil, httpError{http.StatusUnauthorized, "sign in as an administrator first"}
		}
		return h(w, r)
	}
}
