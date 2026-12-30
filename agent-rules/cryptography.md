# 7. Cryptography and Encryption

## 7.1 Mandatory Cryptographic Policy

Use strong, modern, established cryptography.

Cryptographic algorithms, primitives, protocols, and implementations MUST come from reputable, maintained, and appropriately reviewed cryptographic libraries or platform-native security providers.

Never invent cryptography.

Never implement cryptographic algorithms from scratch, including standardized algorithms.

Never modify established cryptographic constructions to create custom variants.

Never develop custom:

- Encryption algorithms.
- Decryption algorithms.
- Cryptographic hash functions.
- Digital signature algorithms.
- Key exchange mechanisms.
- Key derivation algorithms.
- Random number generators.
- Password hashing algorithms.
- Cryptographic protocols.
- Certificate validation mechanisms.
- Hybrid cryptographic constructions.

Use established high-level cryptographic APIs whenever available.

## 7.2 Algorithm Selection

- Use current, standardized algorithms appropriate for their intended purpose.
- Prefer authenticated encryption.
- Use approved implementations of AES-GCM or ChaCha20-Poly1305 where appropriate.
- Prefer TLS 1.3 for supported network communications.
- Permit TLS 1.2 only when required for compatibility and securely configured.
- Use cryptographically secure random number generators.
- Use established key derivation functions.
- Use appropriate key sizes and security strengths.
- Follow current authoritative cryptographic recommendations.
- Maintain cryptographic agility to support future migrations.
- Never select obsolete algorithms solely for convenience or compatibility.

Do not introduce deprecated or insecure cryptographic mechanisms for new security-sensitive functionality.

Examples include:

- SSL.
- TLS 1.0 and TLS 1.1.
- DES and 3DES.
- RC4.
- ECB mode for general-purpose data encryption.
- MD5 for security-sensitive operations.
- SHA-1 for new cryptographic integrity or signature mechanisms.

Legacy interoperability requirements must be explicitly documented and authorized.

## 7.3 Post-Quantum Cryptography

Prefer standardized post-quantum cryptography (PQC) when supported, appropriate, and interoperable.

Prioritize established implementations of applicable NIST standards, including:

- FIPS 203: ML-KEM for key establishment.
- FIPS 204: ML-DSA for digital signatures.
- FIPS 205: SLH-DSA for digital signatures.

Requirements:

- Prefer standardized, production-ready implementations.
- Evaluate long-term confidentiality requirements.
- Consider harvest-now-decrypt-later risks.
- Prefer standardized or established hybrid mechanisms where appropriate.
- Preserve interoperability and operational reliability.
- Maintain a migration path toward quantum-resistant cryptography.
- Never create custom hybrid cryptographic schemes.
- Never use experimental cryptography in production without explicit authorization and appropriate review.
- Never sacrifice established security guarantees solely to introduce PQC.

## 7.4 Key Management

- Use established key management services or platform-native secure storage.
- Separate cryptographic keys from encrypted data where practical.
- Support secure key generation, storage, rotation, revocation, and destruction.
- Restrict key access according to least privilege.
- Never hardcode cryptographic keys.
- Never reuse keys, nonces, or initialization vectors in violation of algorithm requirements.
- Never log cryptographic secrets.
- Never store private keys in source control.
- Use validated cryptographic modules when required by the project.
- Never claim FIPS validation based solely on algorithm selection.

## 7.5 Password Storage

- Never store plaintext passwords.
- Never store passwords using reversible encryption for authentication.
- Prefer established password hashing implementations such as Argon2id where appropriate.
- Use approved alternatives when required by platform or compliance constraints.
- Use unique salts and appropriate work factors.
- Support future password hash upgrades.
- Never use general-purpose fast hashing algorithms as password storage mechanisms.

## 7.6 Transport Security

- Encrypt network communications using appropriate modern protocols.
- Enforce certificate and hostname validation.
- Never disable TLS verification to resolve connectivity problems.
- Never silently downgrade encrypted connections to plaintext.
- Never automatically trust unknown certificates.
- Use appropriately managed trust stores and certificate authorities.
