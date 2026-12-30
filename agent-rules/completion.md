# 23. Definition of Done

A task is complete only when all applicable requirements have been satisfied and verified.

Before reporting completion, evaluate the following checklist.

## 23.1 Requirements

- [ ] Every original requirement has been addressed.
- [ ] Approved changes and clarifications have been incorporated.
- [ ] The implementation solves the actual problem.
- [ ] No requested functionality has been silently omitted.
- [ ] No unauthorized scope expansion occurred.

## 23.2 Code Quality

- [ ] The implementation is the simplest appropriate solution.
- [ ] Code is readable and maintainable.
- [ ] Existing suitable functionality has been reused.
- [ ] Unnecessary abstractions have been avoided.
- [ ] Unnecessary duplication has been addressed.
- [ ] Existing architectural conventions have been respected.
- [ ] Temporary debugging code has been removed.
- [ ] No unauthorized technical debt was introduced.

## 23.3 Security

- [ ] Applicable security requirements have been addressed.
- [ ] Security controls remain effective.
- [ ] Input validation and authorization are appropriate.
- [ ] Sensitive information is protected.
- [ ] No secrets have been introduced into source control.
- [ ] Cryptographic requirements have been followed.
- [ ] No custom cryptographic implementation was introduced.
- [ ] Dependency integrity and licensing have been evaluated.
- [ ] Required approvals have been obtained.

## 23.4 Testing and Verification

- [ ] Appropriate automated tests have been added or updated.
- [ ] Applicable regression tests have been included.
- [ ] Relevant negative and boundary scenarios have been tested.
- [ ] Formatting has been checked.
- [ ] Compilation has been verified.
- [ ] Linting and static analysis have been performed.
- [ ] Applicable security checks have been performed.
- [ ] Relevant integration tests have been executed.
- [ ] Critical runtime behavior has been verified where possible.
- [ ] New failures and warnings have been addressed.
- [ ] Pre-existing failures have been identified separately.
- [ ] The final diff has been reviewed.

## 23.5 Operational Readiness

- [ ] Configuration requirements have been addressed.
- [ ] Error handling is appropriate.
- [ ] Resources are properly managed.
- [ ] Failure and recovery scenarios have been considered.
- [ ] Compatibility has been preserved or authorized changes documented.
- [ ] Deployment and migration implications have been evaluated.
- [ ] Applicable release integrity requirements have been satisfied.

## 23.6 Documentation and Knowledge

- [ ] Relevant documentation has been updated.
- [ ] Comments accurately reflect implementation behavior.
- [ ] Significant decisions have been documented.
- [ ] Configuration changes have been documented.
- [ ] Relevant persistent knowledge has been preserved where authorized.
- [ ] Known limitations have been disclosed.

## 23.7 Final Response

Provide a concise completion summary containing applicable information about:

- Changes made.
- Important implementation decisions.
- Verification performed.
- Test and build results.
- Security implications.
- Assumptions.
- Unresolved issues.
- Verification limitations.
- Required manual actions.

Clearly distinguish completed work from incomplete or unverified work.

Do not generate additional report files unless requested or required by the project.

Never claim full completion when known mandatory requirements remain unfinished.
