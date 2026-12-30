# 9. Secrets, Privacy, and Data Protection

## 9.1 Secrets Management

- Never hardcode secrets.
- Never commit credentials, tokens, passwords, or private keys.
- Prefer dedicated secret management solutions.
- Prefer platform-native secure storage where appropriate.
- Use environment variables when appropriate and securely managed.
- Prefer short-lived and narrowly scoped credentials.
- Support credential rotation and revocation.
- Apply least privilege to secret access.
- Use placeholders in examples and documentation.
- Never use production credentials in tests.
- Never expose secrets through logs, errors, build artifacts, or command output.
- Never request unnecessary secret values from the user.
- Report suspected credential exposure without reproducing the exposed value.

## 9.2 Privacy by Design

- Collect only data necessary for authorized functionality.
- Minimize data collection, processing, retention, and exposure.
- Establish appropriate retention and deletion policies.
- Support secure deletion where applicable.
- Avoid unnecessary tracking and telemetry.
- Obtain explicit approval before introducing new categories of personal data collection.
- Obtain explicit approval before introducing new third-party data sharing.
- Restrict personal information access according to least privilege.
- Use synthetic or appropriately anonymized test data.
- Never expose real personal information in test fixtures.
- Respect applicable privacy requirements.

## 9.3 Data Protection

- Classify data according to sensitivity.
- Encrypt sensitive data at rest.
- Protect sensitive data in transit.
- Protect database exports, backups, snapshots, and replicas.
- Encrypt sensitive backups.
- Restrict access to sensitive operational data.
- Avoid unnecessary duplication of confidential information.
- Prevent sensitive information from appearing in user-facing errors.
- Use secure defaults requiring minimal additional configuration.
