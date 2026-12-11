package main

import (
	"bytes"
	"context"
	"strings"
	"testing"
)

func TestCLI(t *testing.T) {
	cases := []struct {
		args     []string
		code     int
		contains string
	}{
		{[]string{"version"}, 0, "dev"},
		{[]string{"help"}, 0, "run"},
		{[]string{}, 2, "usage"},
		{[]string{"bogus"}, 2, "unknown command"},
		{[]string{"run", "--config-dir", t.TempDir()}, 1, "agent.json"},
		{[]string{"help"}, 0, "enroll"},
		{[]string{"enroll"}, 2, "usage: wg-agent enroll"},
		{[]string{"enroll", "--config-dir", t.TempDir(), "not-a-bundle"}, 1, "base64"},
		{[]string{"key", "--adopt", "--fresh-key"}, 2, "mutually exclusive"},
		{[]string{"key", "extra"}, 2, "usage: wg-agent key"},
		{[]string{"key", "--interface", "-x", "--config-dir", t.TempDir()}, 1, "invalid interface name"},
		{[]string{"pubkey", "--config-dir", t.TempDir()}, 1, "private.key"},
	}
	for _, c := range cases {
		var out bytes.Buffer
		code := cli(context.Background(), c.args, &out)
		if code != c.code || !strings.Contains(out.String(), c.contains) {
			t.Errorf("%v: code %d, output %q; want code %d containing %q", c.args, code, out.String(), c.code, c.contains)
		}
	}
}

func TestKeyThenPubkey(t *testing.T) {
	dir := t.TempDir()
	var gen, pub bytes.Buffer
	if code := cli(context.Background(), []string{"key", "--config-dir", dir}, &gen); code != 0 {
		t.Fatalf("key: code %d, %s", code, gen.String())
	}
	if code := cli(context.Background(), []string{"pubkey", "--config-dir", dir}, &pub); code != 0 {
		t.Fatalf("pubkey: code %d, %s", code, pub.String())
	}
	if gen.String() != pub.String() || len(strings.TrimSpace(pub.String())) != 44 {
		t.Fatalf("key printed %q, pubkey printed %q", gen.String(), pub.String())
	}
}
