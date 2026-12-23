// Command server runs the Space Engineers 2 build planner.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"se2planner/internal/api"
	"se2planner/internal/store"
	"se2planner/internal/unpack"
	"se2planner/internal/wiki"
)

func main() {
	// The server starts itself again for every blueprint, see package unpack.
	if len(os.Args) == 2 && os.Args[1] == unpack.Arg {
		unpack.Main()
		return
	}
	log := slog.New(slog.NewTextHandler(os.Stderr, nil))
	if err := run(log); err != nil {
		log.Error("server stopped", "error", err)
		os.Exit(1)
	}
}

func env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func envInt(key string, fallback int) (int, error) {
	n, err := strconv.Atoi(env(key, strconv.Itoa(fallback)))
	if err != nil || n < 0 {
		return 0, fmt.Errorf("%s must be a whole number, 0 or more", key)
	}
	return n, nil
}

func run(log *slog.Logger) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	dsn := os.Getenv("DATABASE_DSN")
	if dsn == "" {
		return errors.New("DATABASE_DSN is not set, for example se2:password@tcp(127.0.0.1:3307)/se2planner")
	}
	rateLimit, err := envInt("RATE_LIMIT", 300)
	if err != nil {
		return err
	}
	saveSeconds, err := envInt("SAVE_SECONDS", 10)
	if err != nil {
		return err
	}
	storageMB, err := envInt("MAX_STORAGE_MB", 1000)
	if err != nil {
		return err
	}
	buildDays, err := envInt("MAX_BUILD_AGE_DAYS", 365)
	if err != nil {
		return err
	}
	auth, err := api.NewAuth(os.Getenv("OIDC_ISSUER"), os.Getenv("OIDC_CLIENT_ID"), os.Getenv("OIDC_CLIENT_SECRET"),
		os.Getenv("PUBLIC_URL"))
	if err != nil {
		return err
	}
	overHTTPS := strings.HasPrefix(os.Getenv("PUBLIC_URL"), "https://")
	secureCookie := overHTTPS
	if v := os.Getenv("COOKIE_SECURE"); v != "" {
		if secureCookie, err = strconv.ParseBool(v); err != nil {
			return errors.New("COOKIE_SECURE must be true or false")
		}
	}
	if overHTTPS && !secureCookie {
		log.Warn("COOKIE_SECURE is false although PUBLIC_URL is https, so session cookies are not protected")
	}
	connect, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	st, err := store.Open(connect, dsn)
	if err != nil {
		return err
	}
	defer st.Close()
	st.MaxBytes = int64(storageMB) * 1_000_000
	st.MaxUnopened = time.Duration(buildDays) * 24 * time.Hour
	st.Log = log

	syncer := wiki.NewSyncer(st, log)
	defer func() {
		stop() // ends a running update, so an error is not held back by it
		syncer.Wait()
	}()
	if synced, err := st.Synced(ctx); err != nil {
		return err
	} else if !synced {
		log.Info("no complete wiki data yet, reading the wiki")
		if err := syncer.Start(ctx, false); err != nil {
			return err
		}
	}

	traffic := api.NewTraffic(st, log, rateLimit, os.Getenv("TRUST_PROXY") == "true")
	go traffic.Run(ctx)

	h := (&api.Server{
		Store: st, Sync: syncer, Log: log, Background: ctx,
		StaticDir:    os.Getenv("STATIC_DIR"),
		ModelsDir:    os.Getenv("MODELS_DIR"),
		SecureCookie: secureCookie,
		Traffic:      traffic, Auth: auth, SaveInterval: time.Duration(saveSeconds) * time.Second,
	}).Handler()
	srv := &http.Server{
		Addr: env("LISTEN_ADDR", "127.0.0.1:8090"), Handler: h,
		ReadHeaderTimeout: 10 * time.Second, ReadTimeout: api.ReadTimeout,
		WriteTimeout: api.WriteTimeout, IdleTimeout: 2 * time.Minute, MaxHeaderBytes: 64 << 10,
	}
	failed := make(chan error, 1)
	go func() { failed <- srv.ListenAndServe() }()
	log.Info("listening", "address", srv.Addr)
	select {
	case err := <-failed:
		return err
	case <-ctx.Done():
	}
	shutdown, cancelShutdown := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancelShutdown()
	err = srv.Shutdown(shutdown)
	last, cancelLast := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancelLast()
	return errors.Join(err, traffic.Flush(last))
}
