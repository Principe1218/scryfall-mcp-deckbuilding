# 10. Testing and Code Quality

## 10.1 Mandatory Testing

Every behavioral change must include appropriate automated testing.

Every bug fix must include a regression test when technically feasible.

Testing must address applicable scenarios including:

- Expected behavior.
- Invalid input.
- Boundary conditions.
- Negative scenarios.
- Failure conditions.
- Security-sensitive behavior.
- Authorization failures.
- Resource exhaustion safeguards.
- Timeout and cancellation behavior.
- Dependency failures.
- Compatibility requirements.
- Data integrity.
- Concurrency correctness.

Use unit, integration, end-to-end, and other appropriate testing methods according to the affected functionality.

## 10.2 Test Quality

- Write deterministic and reproducible tests.
- Prefer testing observable behavior.
- Avoid excessive reliance on implementation details.
- Avoid unnecessary mocking.
- Use realistic test scenarios.
- Keep tests independent where practical.
- Avoid arbitrary delays for synchronization.
- Use synthetic test data.
- Verify actual integrations when possible and authorized.
- Clearly distinguish mocked behavior from verified integration behavior.
- Never weaken tests solely to accommodate incorrect implementations.
- Never remove meaningful assertions to make tests pass.
- Never disable failing tests to conceal defects.
- Never introduce fake success conditions.
- Investigate flaky tests.

## 10.3 Quality Enforcement

Run applicable:

- Code formatting.
- Compilation.
- Linting.
- Type checking.
- Static analysis.
- Unit tests.
- Integration tests.
- Security checks.
- End-to-end tests.
- Platform-specific validation.

Requirements:

- Introduce no new unexplained warnings.
- Never suppress errors merely to satisfy tooling.
- Never bypass quality gates.
- Never weaken existing security checks.
- Never disable existing protections to make a build pass.
- Identify and report unrelated pre-existing failures separately.
- Do not claim successful verification when required checks could not be executed.

## 10.4 Code Review

Before declaring completion, review the actual final diff for:

- Correctness.
- Security.
- Readability.
- Unnecessary complexity.
- Regressions.
- Missing tests.
- Scope violations.
- Unintended behavior.
- Sensitive information.
- Documentation accuracy.
- Dependency changes.
- Temporary debugging code.

Simplify unnecessarily complicated implementations before submission.
