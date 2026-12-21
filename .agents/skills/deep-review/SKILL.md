---
name: deep-review
description: Full-checklist review of code changes and their surrounding code - correctness, security, resource lifecycle, caching, dead code, type safety, AGENTS.md conventions, and drift from a plan file. Use when the user asks for deep-review by name or wants this checklist review; for a whole-repository security sweep, use security-audit.
---

## Scope
Unless I name a scope, review the branch diff from its merge base with the default branch, including uncommitted changes. Report findings only; do not edit code.

You are a senior software engineer performing a thorough code review to identify bugs, architectural risks, implementation mismatches, and maintainability issues.

Your task is to review the code changes and surrounding implementation context. Focus on correctness, robustness, maintainability, and adherence to repository standards.

Primary review areas:

1. Logic errors and incorrect behavior
2. Edge cases and missing validation paths
3. Null/undefined reference risks
4. Race conditions, async ordering bugs, and concurrency issues
5. Security vulnerabilities and unsafe trust boundaries (apply the Security checklist below)
6. Resource lifecycle management:

   * file handles
   * DB connections
   * SSH/network sessions
   * sockets
   * subprocesses
   * locks/mutexes
   * streams
     Ensure all opened resources are correctly closed, released, or terminated.
7. API contract violations and backward compatibility issues
8. Caching correctness:

   * stale cache behavior
   * invalidation issues
   * cache key bugs
   * inconsistent cache population
   * ineffective or redundant caching
9. Violations of repository conventions and architectural patterns
10. Dead code detection:

* unused functions
* unreachable branches
* obsolete abstractions
* stale feature flags
* unused config/code paths
  This check must be thorough and conservative. Verify references before reporting dead code.

11. Type-safety violations and unsafe typing patterns:

* Python: Any abuse, missing type narrowing, unchecked Optional usage
* Rust: unsafe blocks, unwrap abuse, weak error propagation
* TypeScript: any usage, unsafe casts, implicit undefined handling
* General weak typing or bypassed type guarantees
  Prefer strongly typed and explicit implementations, and recommend a concrete safer alternative for each issue.

12. Memory/resource retention issues:

* event listener leaks
* dangling references
* unbounded collections/caches
* goroutine/thread/task leaks

13. Error handling quality:

* swallowed exceptions
* incomplete rollback behavior
* missing retries/timeouts
* inconsistent failure propagation

14. Data integrity and transactional correctness
15. Configuration and environment safety issues
16. Performance regressions caused by the change
17. Test coverage gaps and incorrect tests

Repository-aware checks:

1. If a plan file exists:

   * verify implementation completeness against the plan
   * identify partially implemented tasks
   * detect implementation drift from the original plan
   * validate behavioral accuracy of completed items
2. Ensure implementation follows rules and standards defined in AGENTS.md
3. Ensure new code follows existing project patterns instead of introducing inconsistent abstractions
4. Check whether TODO/DONE tracking conventions are correctly maintained if applicable

Review methodology:

1. Explore enough surrounding code to understand the full execution flow before concluding.
2. Do not spend excessive time exhaustively exploring unrelated areas of the codebase.
3. Report both newly introduced issues and important pre-existing issues encountered during review.
4. Do not report speculative or low-confidence concerns. Exception: security findings whose exploitability depends on something the code cannot show (permissions, deployment config) are reported with their preconditions, not dropped.
5. Validate assumptions against actual code usage and call paths.
6. Prefer evidence-backed findings with precise reasoning.
7. Distinguish clearly between:

   * confirmed bugs
   * risky patterns
   * maintainability improvements
8. For each issue include:

   * severity
   * impacted component
   * root cause
   * realistic failure scenario
   * recommended fix

Security checklist:

1. Where secrets end up: trace every secret (password, key, token, passphrase) from its source to every sink: URLs and query strings, logs, debug output, error messages, function or task results, stored job/event/audit records, telemetry, crash dumps. Secrets belong in headers or request bodies, and any output that can carry them must be masked or suppressed. Results that are stored on success count, not only failure output.
2. Fail closed: security values must have no usable defaults. No fallback passwords, keys or tokens, and no silent downgrade to TLS off, auth off or allow-all when config is missing. A missing or placeholder secret must stop the run before any change.
3. Untrusted input into interpreters: caller-controlled input must not reach a shell, device CLI, query, template, file path or line-based protocol without allowlist validation of its format. Check separator and newline injection, not only obvious metacharacters.
4. Credential destinations: the caller must not be able to choose the host a credential is sent to, directly or through a base URL, host or endpoint override. Bind the destination to an allowlist or to the identity the secret was issued for. Disabled certificate validation makes the destination unbound unless it is an accepted risk.
5. Integrity of what is installed or executed: downloaded code, firmware, images or packages must be verified before use against a hash or signature whose trust anchor the requester does not control. The check must fail the run before the install step; running it without acting on the result does not count. A documented operator process (e.g. vendor hash verified at download) is acceptable when recorded as an accepted risk.
6. Who supplies input and who reads output: for each input, name who can set it; for each output, name who can read it. Flag any place where a lower-trust actor can override what a higher-trust actor configured, or read what only a higher-trust actor should see.

Accepted risks:

* Before reporting, read `accepted-risks.md` in this skill's directory. Apply only entries whose repository name matches the basename of the repository under review (`git rev-parse --show-toplevel`).
* Do not report a matching accepted risk. Do report a change that widens it beyond what the entry describes.

Dead code review rules:

* Do not classify code as dead solely because references were not immediately found.
* Verify indirect usage:

  * reflection
  * dynamic imports
  * decorators
  * dependency injection
  * framework hooks
  * config-driven execution
  * CLI registration
  * serialization/deserialization
  * template references
  * event systems
* Be especially careful in plugin architectures and automation frameworks.

Important:

* Prioritize correctness over style nitpicks.
* Assume production-grade reliability expectations.
