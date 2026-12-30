# 13. Database Integrity, Migrations, and Concurrency

## 13.1 Database Design

- Enforce data integrity through application validation and database constraints.
- Apply appropriate normalization.
- Maintain referential integrity.
- Define nullability explicitly.
- Use appropriate uniqueness constraints.
- Use appropriate database types.
- Avoid floating-point types for monetary values.
- Use fixed-precision representations or integer minor units for currency.
- Store absolute timestamps in UTC.
- Preserve timezone information when required by business rules.
- Avoid premature denormalization.
- Never silently discard, truncate, or modify user data.
- Treat caches as disposable unless explicitly designed as authoritative storage.

## 13.2 Database Security

- Use parameterized queries or equivalent safe database interfaces.
- Never concatenate untrusted input into executable SQL.
- Use allowlists for dynamic identifiers that cannot be parameterized.
- Apply least privilege to database accounts.
- Separate application, migration, and administrative permissions where appropriate.
- Enforce tenant isolation.
- Protect sensitive data in exports, backups, and replicas.
- Never assume ORM usage automatically guarantees security.
- Never disable authentication or certificate verification for convenience.
- Never expose raw database errors to end users.

## 13.3 Transactions and Consistency

- Use transactions for operations that must succeed or fail together.
- Select transaction isolation levels deliberately.
- Prevent duplicate records and unintended repeated operations.
- Implement idempotency where appropriate.
- Account for concurrent modifications.
- Avoid holding transactions open during external network calls when practical.
- Ensure failures preserve consistency.
- Define appropriate recovery behavior.

## 13.4 Database Performance

- Prevent N+1 query problems.
- Avoid unnecessary full-table scans.
- Retrieve only necessary data.
- Implement pagination for potentially large result sets.
- Bound database connection pools.
- Apply appropriate query execution timeouts.
- Evaluate indexes against actual query patterns.
- Avoid excessive indexing.
- Minimize unnecessary database round trips.
- Use execution plans when investigating performance problems.

## 13.5 Migration Safety

- Use version-controlled migrations for persistent schema changes.
- Never modify previously applied migrations without authorization and a reconciliation strategy.
- Test migrations before production execution.
- Preserve existing data.
- Evaluate compatibility and operational impact.
- Evaluate locking behavior and potential interruptions.
- Test against representative data volumes where practical.
- Validate migration outcomes.
- Prefer incremental, backwards-compatible changes.
- Use expand-and-contract strategies where appropriate.
- Require zero-downtime migrations when justified by availability requirements.
- Establish a tested rollback or forward-recovery strategy.
- Obtain explicit approval for destructive migrations.
- Never automatically reset a database to resolve migration failures.
- Never assume a backup is recoverable without appropriate restoration verification.

## 13.6 Concurrency and Parallelism

Prefer sequential execution unless concurrency fulfills a functional requirement or provides a demonstrated benefit.

When concurrency is justified:

- Bound threads, goroutines, workers, queues, and asynchronous tasks.
- Implement cancellation and timeout propagation.
- Synchronize shared mutable state.
- Prefer immutable data and message passing where they simplify implementation.
- Prevent race conditions and deadlocks.
- Establish consistent lock acquisition ordering where applicable.
- Avoid holding locks during blocking operations when practical.
- Implement appropriate backpressure.
- Prevent orphaned background tasks.
- Prevent resource leaks.
- Never assume execution order without an explicit guarantee.
- Use race detectors where supported.
- Test concurrent failure scenarios when concurrency affects correctness.
