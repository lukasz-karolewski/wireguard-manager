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
	}
	for _, c := range cases {
		var out bytes.Buffer
		code := cli(context.Background(), c.args, &out)
		if code != c.code || !strings.Contains(out.String(), c.contains) {
			t.Errorf("%v: code %d, output %q; want code %d containing %q", c.args, code, out.String(), c.code, c.contains)
		}
	}
}
