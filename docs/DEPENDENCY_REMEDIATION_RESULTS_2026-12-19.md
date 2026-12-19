# LOOPIT dependency remediation results — 2026-12-19

**Branch:** `phase2/security-supabase-foundation`  
**Lockfile commit:** `45acd6aab7428f8df79b7abf21169d1c0b314108`  
**Validation run:** GitHub Actions `50504504232` (success)

## Result

A non-force, lockfile-only npm remediation was run in CI:

`npm audit fix --package-lock-only --ignore-scripts`

No `--force`, framework downgrade, production install, or application dependency version change was used. The updated lockfile was reinstalled with `npm ci`, then the API tests, mobile TypeScript check, mobile lint, and web production build ran successfully. Only after those steps passed did CI commit the lockfile to the authorized branch.

| npm audit result | Before | After |
|---|---:|---:|
| Total package findings | 26 | 20 |
| High | 6 | 2 |
| Moderate | 20 | 18 |
| Critical | 0 | 0 |

The six package findings removed from the report were `@expo/metro-config`, `decode-uri-component`, `expo-router`, `postcss`, `query-string`, and `semver`.

## Lockfile changes

Confirmed resolved versions after remediation:

| Package | Before | After |
|---|---:|---:|
| `postcss` | 8.4.49 | 8.5.35 |
| `decode-uri-component` | 0.2.2 | 0.5.1 |
| Root `semver` | 7.8.6 | 7.8.6 |
| `expo` | 54.0.38 | 54.0.38 |
| `expo-router` | 6.0.24 | Removed from audit graph; framework version unchanged |
| `react-native` | 0.81.5 | 0.81.5 |

The lockfile diff contains 9 insertions and 130 deletions. Root overrides are now reflected in the committed lockfile.

## Remaining 20 affected packages

The post-remediation `npm audit --json` report lists exactly:

| Package | Severity |
|---|---|
| `@expo/cli` | Moderate |
| `@expo/fingerprint` | Moderate |
| `@jest/transform` | Moderate |
| `@react-native/babel-plugin-codegen` | Moderate |
| `@react-native/babel-preset` | Moderate |
| `@react-native/codegen` | Moderate |
| `@react-native/community-cli-plugin` | Moderate |
| `@react-native/dev-middleware` | Moderate |
| `babel-jest` | Moderate |
| `babel-plugin-istanbul` | Moderate |
| `babel-preset-expo` | Moderate |
| `chromium-edge-launcher` | Moderate |
| `expo` | Moderate |
| `glob` | Moderate |
| `image-size` | **High** |
| `minimatch` | Moderate |
| `react-native` | Moderate |
| `rimraf` | Moderate |
| `tar` | **High** |
| `test-exclude` | Moderate |

## Remaining high findings

1. **`image-size@1.2.1` — high severity.** The reported vulnerable range is `0.6.3 - 2.0.2`. The affected image parsers can be driven into denial-of-service conditions by malformed image data. The dependency path is in the Expo/Metro build toolchain; no remotely reachable LOOPIT API image parser was identified in this work. The parent package range pins the 1.x line, so forcing 2.x would be an unreviewed major override. Next safe step: update the compatible Expo/Metro parent package set or validate a patched compatible release before overriding.
2. **`tar@7.5.24` — high severity.** The report's vulnerable range is `<=8.0.1`; the parent dependency accepts the 7.x line. Relevant risk includes archive extraction path traversal, symlink escape, and resource exhaustion when attacker-controlled archives reach extraction. Current exposure is primarily CI/install/build tooling, not a LOOPIT API archive-upload endpoint. The patched version is in the 8.x major line; do not force an override without validating all parent consumers.

## Remaining moderate findings and exploitability

- Expo CLI, Expo fingerprint, Babel preset, React Native codegen, React Native community CLI, and dev middleware findings affect developer/CI/build tooling. They are not evidence of a remotely reachable production API vulnerability.
- `babel-jest`, `babel-plugin-istanbul`, `test-exclude`, and `chromium-edge-launcher` are test/coverage/browser tooling dependencies.
- `glob`, `minimatch`, and `rimraf` affect file matching and cleanup in the toolchain; untrusted patterns or paths can create CPU or filesystem risk in the relevant tooling context.
- `expo` and `react-native` remain direct framework dependencies with moderate advisories. Current versions are kept aligned with the repository's Expo SDK 54 / React Native 0.81 baseline. No isolated React Native major upgrade or SDK downgrade was made.

Package presence is not proof of exploitation. The repository review did not identify an exploit incident or demonstrate attacker-controlled input reaching the affected build-time code paths.

## Verification

GitHub Actions run `50504504232` completed successfully on the dependency-remediation workflow:

- `npm ci` before and after the lockfile update: passed
- API tests: **19 passed, 0 failed, 0 skipped**
- Mobile TypeScript check: passed
- Mobile lint: passed (existing warnings remain)
- Web production build: passed
- Post-remediation npm audit: **20 findings (2 high, 18 moderate, 0 critical)**

The lockfile commit was pushed only after the full workflow succeeded. The commit message includes `[skip ci]` because the workflow had already tested the exact generated lockfile contents before committing them.

## Next dependency milestone

Resolve the remaining two high findings by upgrading or replacing the parent packages that pin `image-size` and `tar`, then plan a coordinated Expo SDK / React Native update for the remaining framework and toolchain advisories. Do not apply major overrides or framework upgrades until the complete web/mobile build matrix and runtime compatibility tests pass.
