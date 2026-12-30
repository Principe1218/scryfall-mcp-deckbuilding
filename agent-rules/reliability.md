# 11. Error Handling, Logging, and Observability

## 11.1 Error Handling

- Handle errors explicitly and consistently.
- Never silently swallow errors.
- Preserve meaningful error context.
- Distinguish recoverable and unrecoverable failures.
- Fail securely.
- Leave the application in a consistent state after failure.
- Use appropriate timeouts.
- Use bounded retries.
- Apply exponential backoff and jitter where appropriate.
- Never introduce infinite retries.
- Never retry non-idempotent operations without appropriate safeguards.
- Ensure proper resource cleanup.
- Support graceful shutdown where applicable.
- Avoid empty exception handlers without documented justification.
- Avoid exceptions as ordinary control flow when simpler alternatives exist.
- Never expose internal implementation details or stack traces to end users.

## 11.2 Logging

- Prefer structured logging.
- Use appropriate severity levels.
- Include timestamps and meaningful context.
- Use correlation and request identifiers where applicable.
- Support configurable verbosity.
- Log significant security events.
- Redact sensitive information.
- Prevent log injection.
- Apply appropriate log volume controls.
- Disable unnecessary debugging output in production.
- Never log credentials, access tokens, encryption keys, or sensitive personal information.
- Avoid excessive logging.
- Prefer existing logging infrastructure.

## 11.3 Observability

Where appropriate:

- Implement meaningful health checks.
- Distinguish readiness and liveness checks.
- Track operationally useful metrics.
- Monitor errors, latency, availability, and resource consumption.
- Prefer vendor-neutral standards such as OpenTelemetry.
- Avoid unnecessary instrumentation.
- Prevent observability from becoming a significant performance burden.
- Avoid telemetry that violates privacy or confidentiality requirements.
- Obtain approval before introducing new external observability dependencies.
