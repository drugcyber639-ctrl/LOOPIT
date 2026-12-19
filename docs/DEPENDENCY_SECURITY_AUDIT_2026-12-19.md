# LOOPIT dependency security audit

**Audit source:** `npm audit --json` against the committed `package-lock.json` on 2026-12-19 using Node.js 22/npm in GitHub Actions. This is dependency advisory inventory, not evidence that an exploit has occurred.

## Summary

- **26 advisory findings:** 20 moderate, 6 high, 0 critical.
- **Affected package nodes:** 26 packages in the npm audit report, including three direct dependencies and transitive build/runtime dependencies.
- **Direct vulnerable dependencies:** `expo@54.0.38` (moderate), `expo-router@6.0.24` (high), and `react-native@0.81.5` (moderate).
- **High-severity transitive nodes:** `decode-uri-component`, `image-size`, `postcss`, `query-string`, and `tar`, plus the aggregate high finding on direct `expo-router`.
- No critical findings were reported.

The audit's `fixAvailable` suggestions include a downgrade to Expo 52.0.49, a large Expo Router jump to 58.1.1, and React Native 0.89.1. Those are not automatically safe changes for an Expo SDK 54 / React Native 0.81.5 application. No `npm audit fix --force` was used.

## Affected packages and severity

The package list below is taken from the audit report. Severity is npm's aggregate package severity; where a package has several advisories, npm may report more than one underlying GHSA.

| Package | Severity | Dependency type / observed path |
|---|---|---|
| `@expo/cli` | Moderate | Transitive Expo CLI |
| `@expo/fingerprint` | Moderate | Transitive Expo tooling |
| `@expo/metro-config` | Moderate | Transitive Metro config |
| `@jest/transform` | Moderate | Transitive test transform |
| `@react-native/babel-plugin-codegen` | Moderate | Transitive React Native codegen |
| `@react-native/babel-preset` | Moderate | Transitive React Native Babel |
| `@react-native/codegen` | Moderate | Transitive React Native codegen |
| `@react-native/community-cli-plugin` | Moderate | Transitive React Native CLI |
| `@react-native/dev-middleware` | Moderate | Transitive Metro/dev middleware |
| `babel-jest` | Moderate | Transitive test tooling |
| `babel-plugin-istanbul` | Moderate | Transitive test coverage |
| `babel-preset-expo` | Moderate | Transitive Expo build tooling |
| `chromium-edge-launcher` | Moderate | Transitive browser tooling |
| `decode-uri-component` | High | Transitive `query-string` parser |
| `expo` | Moderate | Direct |
| `expo-router` | High | Direct; vulnerable query-string and semver dependency paths |
| `glob` | Moderate | Transitive file matching |
| `image-size` | High | Transitive image metadata parser |
| `minimatch` | Moderate | Transitive glob matching |
| `postcss` | High | Transitive CSS processing |
| `query-string` | High | Transitive Expo Router query parsing |
| `react-native` | Moderate | Direct |
| `rimraf` | Moderate | Transitive filesystem cleanup |
| `semver` | Moderate | Transitive version range parser |
| `tar` | High | Transitive archive extraction |
| `test-exclude` | Moderate | Transitive coverage tooling |

## Installed versions confirmed in the lockfile

- Direct framework packages: `expo@54.0.38`, `expo-router@6.0.24`, `react-native@0.81.5`.
- High-risk transitive nodes: `decode-uri-component@0.2.2`, `image-size@1.2.1`, `postcss@8.4.49`, `query-string@7.1.3`, `tar@7.5.24`.
- Additional affected nodes: `glob@7.2.3` and `glob@13.0.7`, `minimatch@10.2.6`, `rimraf@3.0.2`, and nested `expo-router/node_modules/semver@7.6.3`. The lock also contains safe parallel nodes such as `postcss@8.5.35`, `minimatch@11.0.18`, and root `semver@7.8.6`; the vulnerable nested copies still matter.
- Root `package.json` already declares overrides for PostCSS and selected Expo Router transitive dependencies, but the committed lockfile still contains vulnerable older nested copies. The lockfile must be regenerated and checked in before those overrides can be relied upon.

## Exploitability assessment

Presence in the dependency graph is not proof that an attacker can reach a vulnerable code path. The following is a conservative exposure assessment based on package purpose and the advisory descriptions.

### High

1. **`postcss` — arbitrary file read / source-map disclosure and CSS output XSS.** The high advisories concern attacker-controlled `sourceMappingURL` comments causing path traversal and disclosure of local source-map files. This is primarily a build/development processing risk when untrusted CSS is processed with source maps; it is not automatically a remotely reachable production endpoint. Current vulnerable locked copy: 8.4.49. Advisories: [GHSA-6g55-p6wh-862q](https://github.com/advisories/GHSA-6g55-p6wh-862q), [GHSA-r28c-9q8g-f849](https://github.com/advisories/GHSA-r28c-9q8g-f849).
2. **`image-size` — parser denial of service.** Crafted ICNS/JXL/HEIF inputs can trigger infinite loops. This is relevant anywhere the Expo toolchain parses attacker-supplied image metadata (for example, an asset processed during a build); actual reachability in LOOPIT runtime code has not been established. Current locked copy: 1.2.1. Advisories: [GHSA-5p2g-fcmc-qvqq](https://github.com/advisories/GHSA-5p2g-fcmc-qvqq), [GHSA-w3rx-r6r6-pgpr](https://github.com/advisories/GHSA-w3rx-r6r6-pgpr).
3. **`tar` — archive extraction path traversal, symlink escape, and resource exhaustion.** This is primarily install/build/packaging exposure if an attacker can influence an archive being extracted in CI or developer tooling. Current locked copy: 7.5.24. Multiple advisories affect versions before 8.0.2, including [GHSA-7c32-79xj-j3jp](https://github.com/advisories/GHSA-7c32-79xj-j3jp) and [GHSA-mhqm-9wj8-w7r4](https://github.com/advisories/GHSA-mhqm-9wj8-w7r4).
4. **`query-string` / `decode-uri-component` and direct `expo-router` — malformed query parsing denial of service.** The vulnerable decoder can consume excessive CPU on malformed percent-encoded input. Because Expo Router parses route query values, this has a plausible runtime input surface; exploitability still depends on whether attacker-controlled URLs/query strings reach the vulnerable parser. Current locked copies: query-string 7.1.3 and decode-uri-component 0.2.2. Advisory: [GHSA-qr28-fpjm-wq7f](https://github.com/advisories/GHSA-qr28-fpjm-wq7f).

### Moderate

- **`glob` / `minimatch`:** excessive matching work and incorrect escaping / ignore-pattern behavior. Most exposure is developer tooling and build file matching; untrusted glob patterns could raise CPU/logic risk. The lock contains older glob 7.2.3 and 13.0.7 and minimatch 10.2.6.
- **`semver`:** regular-expression denial of service in range parsing. Build/CLI tooling is the primary surface. The vulnerable nested Expo Router copy is 7.6.3; the root copy is already 7.8.6. Advisory: [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6).
- **Expo CLI, Metro, React Native codegen, Babel/Jest, Chromium launcher, rimraf and test-exclude:** transitive toolchain exposure during development, CI, builds, or test execution. These do not by themselves establish a production app vulnerability, but a compromised or attacker-influenced build input can affect the supply chain.

## Remediation path

1. Regenerate the lockfile so existing root overrides actually take effect. Verify the resulting resolved copies of PostCSS, semver and decode-uri-component, and run `npm ci` from the regenerated lock.
2. Apply `npm audit fix` without `--force` and review the lockfile diff. Keep this as a separate commit and run the full API, synthetic PostgreSQL, mobile typecheck/lint, and web build suite.
3. Do not accept npm's suggested Expo 52 downgrade. Do not jump Expo Router to 58 or React Native to 0.89 independently of the Expo SDK compatibility matrix.
4. Evaluate `image-size` 2.x and `tar` 8.0.2 in isolation. These are major-version transitions; inspect their parent dependency ranges and exercise all image/archive paths before adding targeted overrides or upgrading parents.
5. Resolve remaining glob/minimatch and Expo/React Native advisories through a coordinated Expo SDK upgrade, not a forced transitive override that can silently break older API consumers.
6. Keep dev servers and build workers isolated from untrusted inputs, use clean ephemeral CI runners, and avoid processing user-supplied archives/images as build assets.

## Verification state

- The committed lockfile still has the 26 findings at this audit snapshot.
- A CI-only, non-mutating `npm audit fix --dry-run` preview has been added to report which changes npm considers compatible. Its output must be reviewed before making a dependency change.
- No dependency has yet been upgraded in this audit commit. No `--force` upgrade, production change, or deploy has been performed.
