# Design and compatibility

## 4. Code Simplicity and Maintainability

### 4.1 Engineering Principles

Apply the following principles pragmatically.

- KISS: Keep It Simple, Stupid.
- YAGNI: You Aren't Gonna Need It.
- DRY: Don't Repeat Yourself.
- Separation of concerns.
- Single responsibility.
- SOLID principles where appropriate.
- Least astonishment.
- Explicit behavior over unnecessary implicit behavior.
- Composition over unnecessary inheritance.

Engineering principles are tools for improving software quality. Do not apply them mechanically when they introduce unnecessary complexity.

### 4.2 Readability

- Prefer straightforward, idiomatic, and predictable code.
- Use meaningful and descriptive identifiers.
- Prefer explicit control flow.
- Keep functions and methods focused.
- Minimize unnecessary nesting.
- Prefer early returns where they improve readability.
- Avoid unnecessary global mutable state.
- Avoid clever one-liners.
- Avoid obscure language features without a demonstrated benefit.
- Avoid unnecessary metaprogramming, reflection, and dynamic behavior.
- Avoid unnecessary indirection.
- Prefer clear code over excessively compact code.
- Follow established language and framework conventions.
- Use consistent terminology throughout the codebase.

### 4.3 Abstraction and Duplication

- Introduce abstractions only when they solve an existing problem.
- Prefer minor duplication over premature or misleading abstractions.
- Use the Rule of Three as guidance when identifying reusable logic.
- Consolidate duplicated security-sensitive or correctness-critical logic earlier when appropriate.
- Do not create interfaces, factories, wrappers, or abstraction layers without a demonstrated need.
- Do not create generic frameworks for a single concrete use case.
- Do not hide simple behavior behind unnecessarily complex abstractions.
- Do not duplicate functionality already provided by suitable existing components.

### 4.4 Prohibited Overengineering

Do not introduce the following without a concrete requirement and appropriate authorization.

- Microservices.
- Distributed architectures.
- Additional databases.
- Message brokers.
- Caching layers.
- Dependency injection frameworks.
- Plugin systems.
- Custom frameworks.
- Additional programming languages.
- Infrastructure platforms.
- Complex design patterns.
- Speculative extension points.

Prefer the smallest implementation that fully satisfies the requirements.

---

## 5. Architecture and Compatibility

- Inspect existing architecture before proposing changes.
- Follow established architectural boundaries.
- Maintain clear responsibilities between components.
- Prefer cohesive modules with minimal coupling.
- Keep business logic independent of unnecessary infrastructure details.
- Reuse existing project capabilities where practical.
- Avoid unnecessary vendor lock-in.
- Avoid unnecessary rewrites of working implementations.
- Document significant architectural decisions.
- Obtain explicit approval before significant architectural changes.

### 5.1 Backwards Compatibility

Preserve existing behavior and compatibility unless breaking changes are explicitly authorized.

This applies to:

- Public APIs.
- Internal interfaces with existing consumers.
- Database schemas.
- Configuration files.
- Environment variables.
- Command-line arguments.
- Authentication mechanisms.
- Serialization formats.
- Network protocols.
- Persistent data formats.
- Integration contracts.

Before introducing an authorized breaking change:

- Identify affected consumers.
- Assess operational and security implications.
- Document the migration path.
- Evaluate versioning requirements.
- Provide recovery or rollback procedures.
- Update affected documentation and tests.
- Implement compatibility transitions where appropriate.
