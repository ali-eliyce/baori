---
id: "TD-01MAC3K1AAA39YTJT3Q4S04R8E"
title: "The guard calls itself 0.1.0 in every release"
kind: "debt"
severity: "low"
status: "open"
files:
  - "runtime/cmd/guard/main.go"
  - "runtime/internal/server/agent.go"
found_in:
  change: "01MABJ7D9PDBRCZ313HMTZZXD8"
  issue: null
  stage: "development"
found_by: "paqad-development"
session: "d486dc60-e860-4670-bd9e-b315c13e8353"
created_at: "2026-12-21T10:50:36.154Z"
reopened_at: null
issue: null
closed_reason: null
---

## What

## What is wrong

`runtime/cmd/guard/main.go` holds `const version = "0.1.0"`, and `runtime/internal/server/agent.go` holds `const guardVersion = "0.1.0"`. So the guard in the 0.1.2 packages calls itself 0.1.0 in `guard version`, in its usage text and in what its MCP server says it is. The check before each start reads the sha256 and the version of the package, not these constants, so nothing starts wrongly. A person who reports a fault names the wrong version.

This is older than the change that found it.

## Fix

Keep the version in one place and set it at the release build, or let the chain and the release check refuse a constant that differs from the common version. The programs of one commit must still have the same bytes on every machine.
