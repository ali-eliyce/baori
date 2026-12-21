---
id: "TD-01MABTKYH7VMY8Q318494VDS92"
title: "The contract-oci job packs the contract again instead of using the released files"
kind: "debt"
severity: "medium"
status: "open"
files:
  - ".github/workflows/contract-pack.yml"
found_in:
  change: "01MABJ7D9PDBRCZ313HMTZZXD8"
  issue: null
  stage: "development"
found_by: "paqad-development"
session: "d486dc60-e860-4670-bd9e-b315c13e8353"
created_at: "2026-12-21T08:13:48.864Z"
reopened_at: null
issue: null
closed_reason: null
---

## What

## What is wrong

In `.github/workflows/contract-pack.yml` the `contract-oci` job packs the contract tarballs again on its own runner instead of using the files attached to the GitHub release. The uncompressed tar is the same on every machine, but the compression may differ, so the sha256 on ghcr.io could differ from the one in `pins.json`. Whether that has happened was not checked. Egret pins the files of the GitHub release, not the ones on ghcr.io.

## Fix

Hand the released files to the `contract-oci` job as an artifact, or download them from the release, and compare them with `pins.json` before the push.
