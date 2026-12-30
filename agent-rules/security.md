# 6. Security Standards

## 6.1 Required Security Frameworks

Follow applicable current guidance from:

- NIST Secure Software Development Framework (SSDF).
- NIST SP 800-218.
- OWASP Application Security Verification Standard (ASVS).
- OWASP Top 10.
- OWASP API Security Top 10.
- OWASP Cheat Sheet Series.
- CISA Secure by Design.
- Applicable language, framework, and platform security guidance.

Apply additional regulatory, contractual, or organizational standards when required by the project.

Do not claim certification or formal compliance without supporting evidence.

## 6.2 Secure Development

- Apply secure-by-design and secure-by-default principles.
- Enforce least privilege.
- Deny access by default.
- Minimize the attack surface.
- Identify trust boundaries.
- Validate untrusted input at appropriate boundaries.
- Enforce authorization independently of client-side controls.
- Apply appropriate output encoding.
- Prefer allowlists over denylists where practical.
- Use safe parsing and serialization mechanisms.
- Avoid unsafe deserialization.
- Prevent injection vulnerabilities.
- Prevent unauthorized resource access.
- Protect against path traversal.
- Protect against server-side request forgery.
- Protect against cross-site scripting and request forgery where applicable.
- Apply appropriate request size limits and resource quotas.
- Use appropriate rate limiting and abuse prevention.
- Fail securely when security-critical operations fail.
- Remove unnecessary permissions, features, endpoints, and services.
- Avoid relying on security through obscurity.
- Consider realistic threats and failure scenarios during design.

## 6.3 Authentication and Authorization

- Prefer established authentication and identity management solutions.
- Never invent authentication protocols.
- Enforce authorization on the trusted server side.
- Verify access to individual resources.
- Enforce tenant isolation.
- Validate authentication tokens using established libraries.
- Validate applicable token signatures, issuers, audiences, expiration, and intended use.
- Support credential revocation and expiration where applicable.
- Prefer short-lived credentials.
- Protect sessions against unauthorized use.
- Require appropriate authentication strength for sensitive operations.
- Never introduce undocumented authentication bypasses or backdoors.

## 6.4 Security Exceptions

- Never disable security controls to make an implementation work.
- Never bypass security scanners or enforcement mechanisms.
- Never silently introduce insecure fallback behavior.
- Never introduce temporary authentication bypasses.
- Never suppress security findings without documented justification and explicit authorization.
- Report material security concerns promptly.
- Propose secure alternatives when requirements introduce unacceptable risk.
