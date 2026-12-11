// Command wg-agent is the WireGuard Manager site agent. See
// docs/agent-protocol.md and docs/adr/0001-agent-based-config-distribution.md.
package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/signal"
	"sort"
	"syscall"

	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/agent"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/config"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/system"
)

// version is set at build time: -ldflags "-X main.version=0.1.0".
var version = "dev"

type command struct {
	summary string
	run     func(ctx context.Context, args []string, out io.Writer) int
}

// commands is the subcommand table; `enroll` is added here by #103.
var commands = map[string]command{
	"run":     {"connect to the master and keep this site's WireGuard config in sync", runCmd},
	"version": {"print the agent version", versionCmd},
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
		fmt.Fprintf(out, "  %-8s %s\n", n, commands[n].summary)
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
	// journald timestamps lines itself.
	log := slog.New(slog.NewTextHandler(out, &slog.HandlerOptions{
		ReplaceAttr: func(groups []string, a slog.Attr) slog.Attr {
			if len(groups) == 0 && a.Key == slog.TimeKey {
				return slog.Attr{}
			}
			return a
		},
	}))
	cfg, err := config.Load(*dir)
	if err != nil {
		log.Error("cannot load configuration; enroll this site first", "dir", *dir, "err", err)
		return 1
	}
	log.Info("starting wg-agent", "version", version, "endpoint", cfg.AgentEndpoint, "interface", cfg.InterfaceName)
	a := agent.New(agent.Options{Config: cfg, System: system.OS{}, Version: version, Logger: log})
	if err := a.Run(ctx); err != nil {
		log.Error("agent stopped", "err", err)
		return 1
	}
	log.Info("wg-agent stopped")
	return 0
}
