package update

import (
	"cmp"
	"regexp"
	"strconv"
)

var versionRE = regexp.MustCompile(`^agent-v(\d{1,9})\.(\d{1,9})\.(\d{1,9})$`)

type version struct{ major, minor, patch int }

// parseVersion parses a release tag such as agent-v0.1.2.
func parseVersion(tag string) (version, bool) {
	m := versionRE.FindStringSubmatch(tag)
	if m == nil {
		return version{}, false
	}
	var n [3]int
	for i := range n {
		n[i], _ = strconv.Atoi(m[i+1]) // at most 9 digits, so it can't overflow
	}
	return version{n[0], n[1], n[2]}, true
}

// isUpgrade reports whether an agent on version from may move to version to by
// itself: strictly newer, and within the same major version.
func isUpgrade(from, to version) bool {
	return from.major == to.major &&
		cmp.Or(cmp.Compare(to.minor, from.minor), cmp.Compare(to.patch, from.patch)) > 0
}
