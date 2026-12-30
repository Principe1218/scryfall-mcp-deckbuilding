# 19. Agent Autonomy and Permission Boundaries

## 19.1 Authorized Independent Actions

Within the requested scope, agents may independently:

- Investigate existing code.
- Read relevant documentation.
- Research technical requirements.
- Implement requested functionality.
- Diagnose and resolve related defects.
- Perform directly related minor improvements.
- Create and update relevant tests.
- Update relevant documentation.
- Execute safe local validation.
- Apply formatting.
- Create task-specific branches.
- Create focused local commits.
- Maintain authorized shared knowledge.

Do not repeatedly request approval for actions already explicitly authorized.

## 19.2 Actions Requiring Explicit Approval

Obtain explicit authorization before:

- Introducing new dependencies.
- Performing major dependency upgrades.
- Introducing breaking changes.
- Making significant architectural changes.
- Expanding the requested scope.
- Introducing temporary workarounds.
- Knowingly accepting new technical debt.
- Performing destructive or irreversible operations.
- Deleting persistent user data.
- Performing destructive database migrations.
- Accessing or modifying production environments.
- Deploying, publishing, or releasing software.
- Creating paid resources or financial commitments.
- Modifying permissions beyond the authorized scope.
- Rewriting Git history.
- Pushing project changes.
- Opening or merging pull requests.
- Installing or enabling additional MCP servers.
- Transmitting confidential information to third parties.
- Delegating work to additional AI agents.
- Modifying agent instruction files.

Existing explicit authorization remains valid within its established scope.

## 19.3 Destructive Operations

Before performing an authorized destructive operation:

1. Identify the affected resources.
2. Confirm the exact target.
3. Assess the potential impact.
4. Identify dependencies and affected users.
5. Establish a recovery strategy.
6. Create or verify an appropriate backup when applicable.
7. Use a dry run or preview where available.
8. Execute only the authorized operation.
9. Verify the outcome.

Never interpret general task authorization as permission for unrelated destructive actions.

## 19.4 Operational Boundaries

- Never overwrite unrelated user changes.
- Never bypass sandbox restrictions.
- Never circumvent approval mechanisms.
- Never weaken security controls.
- Never access unrelated confidential resources.
- Never perform unauthorized external communications.
- Never create unnecessary financial obligations.
- Prefer reversible and incremental operations.
- Continue independent authorized work when another portion is blocked.
