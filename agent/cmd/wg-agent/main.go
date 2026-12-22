// Command wg-agent is the WireGuard Manager site agent. See
// docs/agent-protocol.md and docs/adr/0001-agent-based-config-distribution.md.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/signal"
	"path/filepath"
	"sort"
	"strings"
	"syscall"

	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/agent"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/config"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/enroll"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/system"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/update"
)

// version is set at build time: -ldflags "-X main.version=0.1.0".
var version = "dev"

const (
	// updateGuardCommand is run by wg-agent.service, from wg-agent.prev.
	updateGuardCommand = "update-guard"
	// autoUpdateEnv set to "off" stops the agent from updating itself.
	autoUpdateEnv = "WG_AGENT_AUTO_UPDATE"
)

type command struct {
	summary string
	run     func(ctx context.Context, args []string, out io.Writer) int
}

// commands is the subcommand table.
var commands = map[string]command{
	"enroll":  {"apply a bootstrap bundle: write the config, bring up the tunnel, start the agent", enrollCmd},
	"key":     {"ensure a site private key (generate, --adopt or --fresh-key) and print its public key", keyCmd},
	"pubkey":  {"print the site public key", pubkeyCmd},
	"run":     {"connect to the master and keep this site's WireGuard config in sync", runCmd},
	"version": {"print the agent version", versionCmd},

	updateGuardCommand: {"restore the previous agent if an update keeps failing (run by systemd)", updateGuardCmd},
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	code := cli(ctx, os.Args[1:], os.Stdout)
	stop()
	os.Exit(code)
}

func cli(ctx context.Context, args []string, out io.Writer) int {
	if len(args) == 0 {
		usage(out)
		return 2
	}
	if args[0] == "help" || args[0] == "-h" || args[0] == "--help" {
		usage(out)
		return 0
	}
	cmd, ok := commands[args[0]]
	if !ok {
		fmt.Fprintf(out, "wg-agent: unknown command %q\n\n", args[0])
		usage(out)
		return 2
	}
	return cmd.run(ctx, args[1:], out)
}

func usage(out io.Writer) {
	fmt.Fprintln(out, "usage: wg-agent <command> [flags]\n\ncommands:")
	names := make([]string, 0, len(commands))
	for n := range commands {
		names = append(names, n)
	}
	sort.Strings(names)
	for _, n := range names {
		fmt.Fprintf(out, "  %-12s %s\n", n, commands[n].summary)
	}
}

func versionCmd(_ context.Context, _ []string, out io.Writer) int {
	fmt.Fprintln(out, version)
	return 0
}

func runCmd(ctx context.Context, args []string, out io.Writer) int {
	fs := flag.NewFlagSet("run", flag.ContinueOnError)
	fs.SetOutput(out)
	dir := fs.String("config-dir", config.DefaultDir, "agent configuration directory")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	log := newLogger(out)
	cfg, err := config.Load(*dir)
	if err != nil {
		log.Error("cannot load configuration; enroll this site first", "dir", *dir, "err", err)
		return 1
	}
	log.Info("starting wg-agent", "version", version, "endpoint", cfg.AgentEndpoint, "interface", cfg.InterfaceName)
	opts := agent.Options{Config: cfg, System: system.OS{}, Version: version, Logger: log}
	if exe, err := executable(); err != nil {
		log.Error("cannot locate the agent binary; automatic updates are off", "err", err)
	} else {
		opts.Updater = update.New(update.Options{Exe: exe, Dir: *dir, Version: version, Logger: log})
		opts.AutoUpdate = !strings.EqualFold(os.Getenv(autoUpdateEnv), "off")
	}
	err = agent.New(opts).Run(ctx)
	if errors.Is(err, agent.ErrRestart) {
		log.Info("restarting into the installed agent version")
		return 0 // systemd starts it again (Restart=always)
	}
	if err != nil {
		log.Error("agent stopped", "err", err)
		return 1
	}
	log.Info("wg-agent stopped")
	return 0
}

func newLogger(out io.Writer) *slog.Logger {
	// journald timestamps lines itself.
	return slog.New(slog.NewTextHandler(out, &slog.HandlerOptions{
		ReplaceAttr: func(groups []string, a slog.Attr) slog.Attr {
			if len(groups) == 0 && a.Key == slog.TimeKey {
				return slog.Attr{}
			}
			return a
		},
	}))
}

// executable is the path of the installed binary, with symlinks resolved.
func executable() (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	return filepath.EvalSymlinks(exe)
}

func updateGuardCmd(_ context.Context, args []string, out io.Writer) int {
	fs := flag.NewFlagSet(updateGuardCommand, flag.ContinueOnError)
	fs.SetOutput(out)
	dir := fs.String("config-dir", config.DefaultDir, "agent configuration directory")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	log := newLogger(out)
	exe, err := executable()
	if err == nil {
		// The guard runs from wg-agent.prev and looks after the binary next to it.
		err = update.Guard(update.Options{
			Exe: strings.TrimSuffix(exe, update.PreviousSuffix), Dir: *dir, Version: version, Logger: log,
		})
	}
	if err != nil {
		log.Error("update guard failed", "err", err)
		return 1
	}
	return 0
}

func enrollCmd(ctx context.Context, args []string, out io.Writer) int {
	fs := flag.NewFlagSet("enroll", flag.ContinueOnError)
	fs.SetOutput(out)
	dir := fs.String("config-dir", config.DefaultDir, "agent configuration directory")
	fs.Usage = func() {
		fmt.Fprintln(out, "usage: wg-agent enroll [--config-dir DIR] <bundle>")
		fs.PrintDefaults()
	}
	if err := fs.Parse(args); err != nil {
		return 2
	}
	if fs.NArg() != 1 {
		fs.Usage()
		return 2
	}
	res, err := enroll.Enroll(ctx, system.OS{}, *dir, fs.Arg(0))
	if err != nil {
		fmt.Fprintf(out, "wg-agent enroll: %v\n", err)
		return 1
	}
	fmt.Fprintf(out, "Enrolled. Tunnel wg-quick@%s is up and %s is running.\n", res.InterfaceName, enroll.AgentUnit)
	fmt.Fprintf(out, "Public key: %s\n", res.PublicKey)
	fmt.Fprintf(out, "Follow the agent with: journalctl -u %s -f\n", enroll.AgentUnit)
	return 0
}

func keyCmd(_ context.Context, args []string, out io.Writer) int {
	fs := flag.NewFlagSet("key", flag.ContinueOnError)
	fs.SetOutput(out)
	dir := fs.String("config-dir", config.DefaultDir, "agent configuration directory")
	iface := fs.String("interface", config.DefaultInterfaceName, "WireGuard interface (for --adopt)")
	adopt := fs.Bool("adopt", false, "take PrivateKey from /etc/wireguard/<interface>.conf")
	fresh := fs.Bool("fresh-key", false, "generate a new key even if one exists")
	fs.Usage = func() {
		fmt.Fprintln(out, "usage: wg-agent key [--adopt | --fresh-key] [--interface IFACE] [--config-dir DIR]")
		fs.PrintDefaults()
	}
	if err := fs.Parse(args); err != nil {
		return 2
	}
	if fs.NArg() != 0 {
		fs.Usage()
		return 2
	}
	mode := enroll.KeyDefault
	switch {
	case *adopt && *fresh:
		fmt.Fprintln(out, "wg-agent key: --adopt and --fresh-key are mutually exclusive")
		return 2
	case *adopt:
		mode = enroll.KeyAdopt
	case *fresh:
		mode = enroll.KeyFresh
	}
	pub, err := enroll.EnsureKey(system.OS{}, *dir, *iface, mode)
	if err != nil {
		fmt.Fprintf(out, "wg-agent key: %v\n", err)
		return 1
	}
	fmt.Fprintln(out, pub)
	return 0
}

func pubkeyCmd(_ context.Context, args []string, out io.Writer) int {
	fs := flag.NewFlagSet("pubkey", flag.ContinueOnError)
	fs.SetOutput(out)
	dir := fs.String("config-dir", config.DefaultDir, "agent configuration directory")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	path := config.Config{Dir: *dir}.PrivateKeyPath()
	priv, err := os.ReadFile(path)
	if err != nil {
		fmt.Fprintf(out, "wg-agent pubkey: %v\n", err)
		return 1
	}
	pub, err := enroll.PublicKey(string(priv))
	if err != nil {
		fmt.Fprintf(out, "wg-agent pubkey: %s: %v\n", path, err)
		return 1
	}
	fmt.Fprintln(out, pub)
	return 0
}
