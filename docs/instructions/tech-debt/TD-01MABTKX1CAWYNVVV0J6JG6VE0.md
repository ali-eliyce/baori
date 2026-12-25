---
id: "TD-01MABTKX1CAWYNVVV0J6JG6VE0"
title: "Older checks and release jobs may run longer than 8 minutes"
kind: "debt"
severity: "low"
status: "open"
files:
  - ".github/workflows/checks.yml"
  - ".github/workflows/npm-release.yml"
found_in:
  change: "01MABJ7D9PDBRCZ313HMTZZXD8"
  issue: null
  stage: "development"
found_by: "paqad-development"
session: "d486dc60-e860-4670-bd9e-b315c13e8353"
created_at: "2026-12-21T08:13:47.309Z"
reopened_at: null
issue: null
closed_reason: null
---

## What

## What is wrong

Every job that change 01MABJ7D9PDBRCZ313HMTZZXD8 adds stops after 8 minutes. The older jobs of `.github/workflows/checks.yml` and `npm-release.yml` may run longer: framework, view and go-race have limits of 30 minutes, the tooling shards of 25, and dockerproofs of 60.

## Fix

Measure each job on a few green runs of main, split the slow ones into shards and set each limit to 8 minutes where that is possible.
