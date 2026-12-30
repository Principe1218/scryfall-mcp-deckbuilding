# 14. Infrastructure, Containers, and Deployment

## 14.1 Infrastructure as Code

- Prefer version-controlled Infrastructure as Code.
- Validate infrastructure definitions.
- Preview changes before applying them.
- Identify unexpected destruction, replacement, and cost increases.
- Protect against configuration drift.
- Maintain reproducible environments.
- Protect infrastructure state files.
- Never commit sensitive state files or execution plans.
- Prefer immutable infrastructure where practical.
- Prefer existing infrastructure over additional platforms.
- Require explicit authorization before creating billable resources.
- Avoid unnecessary orchestration and distributed infrastructure.

## 14.2 Infrastructure Security

- Apply secure-by-default configurations.
- Enforce least privilege.
- Disable unnecessary services, ports, and protocols.
- Restrict administrative access.
- Separate environments according to trust boundaries.
- Never expose internal services publicly without authorization.
- Apply network segmentation where appropriate.
- Minimize externally accessible components.
- Protect management interfaces.
- Review configuration changes for security implications.

## 14.3 Container Security

- Use trusted, maintained, minimal base images.
- Pin images to immutable SHA-256 digests.
- Prefer multi-stage builds.
- Run application processes as non-root by default.
- Prefer rootless runtimes where supported and appropriate.
- Never use privileged containers without explicit authorization and documented necessity.
- Drop unnecessary Linux capabilities.
- Prevent privilege escalation where supported.
- Prefer read-only root filesystems where practical.
- Designate required writable paths explicitly.
- Never embed secrets in images, build arguments, or image layers.
- Use secure build-time secret injection.
- Maintain appropriate `.dockerignore` files.
- Avoid unnecessary packages and build tools in runtime images.
- Never mount container runtime sockets without explicit authorization and justification.
- Avoid unnecessary host networking and filesystem mounts.
- Apply appropriate CPU, memory, process, and storage limits.
- Use supported runtime protections such as seccomp, AppArmor, and SELinux.
- Scan container images for vulnerabilities.
- Rebuild and rescan images when addressing vulnerabilities.
- Never assume a minimal or distroless image is inherently secure.

## 14.4 Network Security

- Minimize exposed network interfaces and ports.
- Bind services to the most restrictive compatible interface.
- Encrypt communications.
- Enforce certificate and hostname validation.
- Restrict outbound access where practical.
- Enforce network trust boundaries.
- Avoid unrestricted CORS configurations.
- Apply appropriate resource limits and timeouts.
- Never assume internal traffic is trustworthy.
- Never introduce undocumented external network dependencies.
- Respect disconnected and air-gapped environments.
- Avoid runtime internet dependencies when offline operation is required.

## 14.5 Deployment Safety

- Never deploy, publish, or release without explicit authorization.
- Verify the target account, environment, region, and cluster.
- Validate configuration before deployment.
- Verify required secrets securely.
- Verify artifact integrity and provenance.
- Prefer promoting previously tested artifacts.
- Establish recovery procedures before production changes.
- Account for database compatibility during rollback.
- Prevent conflicting concurrent deployments.
- Perform appropriate post-deployment health and functional checks.
- Never automatically delete persistent data or volumes during redeployment.
- Document operational prerequisites and recovery procedures.
- Use advanced deployment strategies when justified by availability requirements.
