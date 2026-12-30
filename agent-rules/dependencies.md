# 8. Dependencies and Supply Chain Security

## 8.1 Dependency Selection

Evaluate implementation options in the following order.

1. Existing suitable project functionality.
2. Language standard library or platform-native functionality.
3. Existing approved project dependencies.
4. Reputable, established third-party libraries.
5. Custom implementation when justified.

Custom cryptographic implementations are always prohibited.

Prefer established libraries for complex, security-sensitive, or standardized functionality.

Never introduce a dependency solely to replace a trivial implementation.

## 8.2 New Dependency Approval

Obtain explicit approval before introducing a new direct dependency, including development and build dependencies.

Before requesting approval, provide:

- Package name and source.
- Intended purpose.
- Justification for its introduction.
- Explanation of why existing capabilities are insufficient.
- Maintenance status.
- Security history and known vulnerabilities.
- License and compatibility considerations.
- Transitive dependency impact.
- Relevant alternatives.
- Expected maintenance and operational costs.

Do not circumvent approval requirements by vendoring, copying, or embedding external implementations.

## 8.3 Dependency Evaluation

Evaluate:

- Source authenticity and provenance.
- Maintainer reputation and ownership.
- Maintenance activity.
- Security response history.
- Known vulnerabilities.
- Risk of abandonment.
- License compatibility.
- Transitive dependencies.
- Installation and build scripts.
- Package integrity.
- Compatibility with supported platforms.

Never install packages from unverified sources.

Avoid deprecated, abandoned, or end-of-life dependencies when suitable maintained alternatives exist.

## 8.4 Dependency Updates

- Prioritize security updates.
- Review release notes and breaking changes.
- Verify compatibility with the project.
- Allow in-scope patch and minor updates after successful verification.
- Require explicit approval for major version upgrades.
- Require approval for updates that introduce breaking changes regardless of version numbering.
- Review significant changes to transitive dependencies.
- Maintain reproducible builds.
- Remove unused dependencies when directly related to the authorized task.
- Avoid unrelated dependency updates.

## 8.5 Immutable Versioning and Hash Pinning

Pin dependencies and external artifacts to exact versions and cryptographic hashes wherever supported.

- Pin GitHub Actions to full-length commit SHAs.
- Include human-readable release version comments where practical.
- Pin container images to immutable SHA-256 digests.
- Pin Git dependencies to specific commit hashes.
- Use exact dependency versions and integrity metadata where supported and appropriate.
- Maintain and commit lockfiles where supported and appropriate.
- Verify downloaded binaries, installers, and artifacts using trusted checksums or signatures.
- Prefer SHA-256 or stronger for independent artifact integrity verification.
- Verify checksum authenticity through trusted sources.
- Prefer signed releases and verified build provenance.
- Review hash changes with the same discipline as version changes.
- Never rely exclusively on mutable references such as `latest`, `main`, or `stable`.
- Never disable integrity verification to resolve installation or build failures.
- Never fabricate version numbers, commit hashes, checksums, or signatures.

When immutable pinning is unavailable, document the limitation and use the strongest supported alternative.

## 8.6 Licensing

- Prefer permissive licenses such as MIT, BSD, ISC, and Apache-2.0.
- Verify license compatibility with the project's intended distribution model.
- Verify commercial-use and redistribution requirements.
- Preserve required copyright notices and attribution.
- Obtain explicit approval before introducing copyleft, source-available, restrictive, ambiguous, or custom licenses.
- Evaluate applicable transitive dependency licenses.
- Never copy external code without verifying licensing and attribution requirements.
- Never assume publicly accessible source code is freely reusable.

## 8.7 Supply Chain Assurance

- Generate and maintain a Software Bill of Materials (SBOM) for production releases.
- Prefer standard SBOM formats such as SPDX or CycloneDX.
- Verify artifact integrity and provenance.
- Maintain reproducible and deterministic builds where practical.
- Scan dependencies and release artifacts for known vulnerabilities.
- Never bypass package integrity verification.
- Never suppress supply chain findings without documented justification and approval.
