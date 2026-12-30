package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"syscall"
	"unsafe"
)

func main() {
	distribution, docker := os.LookupEnv("NOD_WSL_DISTRIBUTION")
	system := os.Getenv("SYSTEMROOT")
	if !filepath.IsAbs(system) {
		os.Exit(64)
	}
	var command *exec.Cmd
	if docker {
		if !regexp.MustCompile(`^nod-[a-f0-9]{12}$`).MatchString(distribution) {
			os.Exit(64)
		}
		command = dockerCommand(system, distribution)
	} else {
		command = shellCommand(system)
	}
	command.SysProcAttr.HideWindow = true
	command.Stdin, command.Stdout, command.Stderr = os.Stdin, os.Stdout, os.Stderr
	if error := command.Run(); error != nil {
		if exit, ok := error.(*exec.ExitError); ok {
			os.Exit(exit.ExitCode())
		}
		os.Exit(127)
	}
}

func dockerCommand(system, distribution string) *exec.Cmd {
	args := append([]string{"--distribution", distribution, "--user", "root", "--exec", "/usr/local/bin/nod-docker"}, os.Args[1:]...)
	command := exec.Command(filepath.Join(system, "System32", "wsl.exe"), args...)
	command.SysProcAttr = &syscall.SysProcAttr{}
	for _, key := range []string{"SYSTEMROOT", "USERPROFILE", "LOCALAPPDATA", "TEMP", "TMP"} {
		if value := os.Getenv(key); value != "" {
			command.Env = append(command.Env, key+"="+value)
		}
	}
	if value := os.Getenv("POSTGRES_PASSWORD"); value != "" {
		command.Env = append(command.Env, "POSTGRES_PASSWORD="+value, "WSLENV=POSTGRES_PASSWORD")
	}
	return command
}

func shellCommand(system string) *exec.Cmd {
	var line []uint16
	for next := unsafe.Pointer(syscall.GetCommandLine()); *(*uint16)(next) != 0; next = unsafe.Add(next, 2) {
		line = append(line, *(*uint16)(next))
	}
	arguments := regexp.MustCompile(`(?is)^(?:"[^"]*"|.*?)(\s+/[cd]\s.*)$`).FindStringSubmatch(syscall.UTF16ToString(line))
	if arguments == nil {
		os.Exit(64)
	}
	command := exec.Command(filepath.Join(system, "System32", "cmd.exe"))
	command.SysProcAttr = &syscall.SysProcAttr{CmdLine: "cmd.exe /d" + arguments[1]}
	return command
}
