# 15. Git, Branching, and CI/CD

## 15.1 Git Operations

Agents may create task-specific branches and local atomic commits within the authorized scope.

Obtain explicit approval before:

- Pushing changes.
- Opening pull requests.
- Merging pull requests.
- Releasing software.
- Rewriting shared history.
- Performing destructive Git operations.

Requirements:

- Never commit directly to protected branches.
- Never overwrite or discard uncommitted user changes without authorization.
- Never stage unrelated changes.
- Never use `git add .` indiscriminately.
- Never force-push without authorization.
- Never bypass Git hooks using `--no-verify`.
- Never commit secrets, unnecessary generated artifacts, or local configuration.
- Respect `.gitignore` and `.gitattributes`.
- Inspect working tree status before modifying files.
- Preserve unrelated user work.
- Review staged changes before committing.
- Never approve your own pull requests.

## 15.2 Branch Naming

Follow existing repository conventions.

When no convention exists, prefer:

- `feat/descriptive-name`
- `fix/descriptive-name`
- `refactor/descriptive-name`
- `security/descriptive-name`
- `docs/descriptive-name`
- `test/descriptive-name`
- `chore/descriptive-name`

## 15.3 Commit Standards

Use Conventional Commits.

Examples:

- `feat(auth): add session expiration`
- `fix(api): handle missing request parameters`
- `security(deps): update vulnerable dependency`
- `refactor(storage): simplify transaction handling`
- `test(api): cover invalid request payloads`
- `docs(setup): update installation instructions`
- `ci(build): pin workflow dependencies`

Keep commits:

- Small.
- Focused.
- Atomic.
- Descriptive.
- Logically independent where practical.

Follow Semantic Versioning where applicable.

## 15.4 CI/CD Requirements

Implement and maintain applicable quality and security checks.

- Compilation and build verification.
- Formatting.
- Linting.
- Type checking.
- Static analysis.
- Automated testing.
- Dependency vulnerability analysis.
- Secret detection.
- Infrastructure scanning.
- Container scanning.
- Artifact integrity verification.
- License verification where appropriate.

Production releases must include:

- Signed release artifacts.
- Build provenance.
- Software Bill of Materials.
- Appropriate supply chain attestations.
- Artifact integrity verification.

## 15.5 CI/CD Security

- Apply least privilege to workflow permissions.
- Prefer OpenID Connect (OIDC) over long-lived deployment credentials.
- Pin external actions to immutable commit references.
- Prevent untrusted pull requests from accessing privileged credentials.
- Protect deployment environments.
- Never weaken security gates to make pipelines pass.
- Never suppress scanner findings without documented justification and approval.
- Validate pipeline configuration changes.
- Prefer reproducible builds.
- Promote the same verified artifact between environments where practical.
- Prefer isolated and ephemeral build environments where appropriate.
