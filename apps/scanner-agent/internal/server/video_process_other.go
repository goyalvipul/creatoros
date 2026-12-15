//go:build !windows

package server

import "os/exec"

func killVideoTree(cmd *exec.Cmd) {
	if cmd.Process != nil {
		_ = cmd.Process.Kill()
	}
}
