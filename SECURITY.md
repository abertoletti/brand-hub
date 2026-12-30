# Security Policy

## Supported versions

Only the latest version of the `main` branch receives security fixes.

## Reporting a vulnerability

Open an [issue](https://github.com/abertoletti/brand-hub/issues/new) that only says you found a security problem, with no detail about it. The maintainer answers there and agrees on a private way to receive the report. Do not share details in public, in issues or pull requests, until a fix is available.

In the private report please include:

- A clear description of the vulnerability and its impact
- Steps to reproduce it, with a proof of concept where possible
- The version or commit you tested

Do not access, change or delete data that is not yours, and do not degrade the service while testing.

## Out of scope

- Third-party dependencies, unless the way Brand Folio uses them can be exploited
- Misconfigured self-hosted instances (exposed database, missing TLS, weak secrets)
- Denial of service, brute force, social engineering and physical access
- Missing hardening with no demonstrated impact
