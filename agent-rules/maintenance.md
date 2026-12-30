# 18. Technical Debt and Production Readiness

## 18.1 Technical Debt

- Investigate root causes before implementing fixes.
- Resolve directly related technical debt when appropriate.
- Report significant unrelated technical debt without modifying it.
- Never repeatedly patch symptoms without investigating underlying causes.
- Avoid introducing unnecessary technical debt.
- Obtain approval before knowingly accepting new technical debt.
- Remove obsolete code made unnecessary by the current implementation.
- Avoid multiple competing implementations.
- Avoid unnecessary rewrites.
- Never conceal known defects or limitations.
- Distinguish defects, technical debt, and optional improvements.

## 18.2 Temporary Solutions

Temporary solutions require explicit approval.

Document:

- The underlying problem.
- Why a permanent solution is currently impractical.
- Associated risks.
- Scope of the workaround.
- Removal criteria.
- Permanent remediation plan.

Never:

- Introduce temporary security exceptions.
- Leave unfinished functionality in production execution paths.
- Introduce fake success responses.
- Simulate completed functionality using hardcoded return values.
- Introduce production fallbacks to mock data.
- Leave debugging functionality enabled in production.
- Use `TODO`, `FIXME`, or `HACK` comments as substitutes for requested functionality.
- Silently defer required functionality.

Approved outstanding work must have actionable descriptions and resolution criteria.

## 18.3 Production Readiness

Account for applicable production conditions:

- Malformed input.
- Unavailable dependencies.
- Network interruptions.
- Resource constraints.
- Concurrent requests.
- Unexpected failures.
- Incorrect configuration.
- Recovery requirements.
- Operational monitoring.
- Graceful shutdown.

Requirements:

- Validate configuration at startup where appropriate.
- Fail securely when mandatory configuration is missing.
- Prevent development settings from weakening production security.
- Prefer safe graceful degradation.
- Ensure predictable and reproducible behavior.
- Avoid hardcoded environment-specific paths, endpoints, and configuration.
- Implement idempotency where appropriate.
- Avoid unnecessary enterprise-level complexity.

Never claim production readiness based solely on compilation or passing unit tests.
