---
id: "TD-01MABTKVBHFMJ0NACC3S3X81KA"
title: "baori/deploy exports no ready runner of the installed deploy program"
kind: "follow-up"
severity: "low"
status: "open"
files:
  - "packages/baori/src/cli/program/find.ts"
found_in:
  change: "01MABJ7D9PDBRCZ313HMTZZXD8"
  issue: null
  stage: "development"
found_by: "paqad-development"
session: "d486dc60-e860-4670-bd9e-b315c13e8353"
created_at: "2026-12-21T08:13:45.602Z"
reopened_at: null
issue: null
closed_reason: null
---

## What

## What is wrong

`baori/deploy` exports the deploy steps, but not a ready function that finds and runs the installed deploy program. `baori deploy` uses `runDeployProgram` in `packages/baori/src/cli/program/find.ts`, which is not exported. A caller of `baori/deploy`, such as Egret, has to bring its own runner.

## Fix

Rule on the public name, export the runner from `baori/deploy` with its refusals, and document it in `packages/baori/api.md`.
