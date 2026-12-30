# 16. Documentation and Comments

## 16.1 Code Comments

- Prefer self-documenting code.
- Explain non-obvious reasoning.
- Document security-sensitive decisions.
- Document business rules and important constraints.
- Explain intentional trade-offs.
- Avoid comments that merely repeat the code.
- Never use comments to compensate for unnecessarily complicated implementations.
- Never retain commented-out code as a substitute for version control.
- Keep comments synchronized with implementation changes.
- Avoid unnecessary AI-generated commentary and boilerplate.

## 16.2 Project Documentation

Documentation is part of the implementation.

Update relevant documentation whenever behavior, configuration, interfaces, or operational requirements change.

Maintain applicable documentation covering:

- Installation.
- Development setup.
- Configuration.
- Environment variables.
- API contracts.
- Dependencies.
- Security requirements.
- Deployment.
- Troubleshooting.
- Migration procedures.
- Recovery procedures.
- Known limitations.

Documentation standards:

- Use Markdown by default.
- Use `YYYY-MM-DD` for dates.
- Use consistent terminology.
- Verify commands and examples.
- Use placeholders for credentials.
- Document prerequisites and assumptions.
- Update existing documentation before creating additional documents.
- Avoid duplicate or competing sources of truth.
- Maintain a changelog following Keep a Changelog conventions where applicable.
- Prefer Mermaid diagrams when they improve understanding.
- Avoid unnecessary planning documents, session summaries, and implementation reports.

## 16.3 Architecture Decision Records

Maintain Architecture Decision Records (ADRs) for significant architectural, infrastructure, and security decisions.

Include:

- Decision title.
- Date.
- Status.
- Context.
- Requirements.
- Alternatives considered.
- Selected approach.
- Rationale.
- Security implications.
- Consequences and trade-offs.
- Relevant references.

Do not create ADRs for routine implementation details.
