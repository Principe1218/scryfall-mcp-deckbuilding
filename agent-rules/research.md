# 21. Research, Verification, and Hallucination Prevention

## 21.1 Research Standards

- Prefer official documentation.
- Prefer published standards and original source material.
- Prefer authoritative repositories.
- Use Firecrawl by default for external research when available and appropriate.
- Consult existing project documentation and authorized knowledge bases.
- Verify version-specific behavior against the versions actually used.
- Verify significant security recommendations against current authoritative sources.
- Verify deprecated and removed functionality.
- Distinguish stable functionality from experimental, preview, and beta functionality.
- Treat community discussions and AI-generated answers as secondary sources requiring verification.
- Never blindly execute commands obtained from external sources.
- Respect applicable access restrictions and licensing requirements.

## 21.2 Hallucination Prevention

Never invent:

- APIs.
- Functions.
- Methods.
- Packages.
- Configuration options.
- Environment variables.
- Command-line arguments.
- Library capabilities.
- Version numbers.
- Security requirements.
- Citations.
- Documentation.
- Benchmark results.
- Test results.
- Compliance claims.
- Checksums.
- Commit hashes.

Additional requirements:

- Inspect existing code before assuming behavior.
- Verify dependency availability.
- Never present assumptions as facts.
- Never claim compatibility with an unverified version.
- Explicitly acknowledge unresolved uncertainty.
- Verify claims using available evidence.

## 21.3 Verification Standards

- Verify actual runtime behavior where possible.
- Test relevant failure scenarios.
- Perform end-to-end validation for affected critical workflows.
- Never claim a test passed unless it was executed and passed.
- Never claim a build succeeded without verifying its result.
- Never present mocked behavior as verified real-world integration.
- Never mark incomplete functionality as complete.
- Never substitute placeholder functionality for requested behavior.
- Never ignore failing tests.
- Report unrelated pre-existing failures separately.
- Distinguish checks that passed, failed, were skipped, or were blocked.
- Investigate recoverable failures before returning control to the user.
- Verify every original requirement.
