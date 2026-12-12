# AGENTS.md

Rules for modifying the `job-autofill` Chrome/Brave extension.

## Generalize Error-Driven Changes (EN/ES)

Whenever a change or improvement comes from a real-world failure, generalize from the single report to the full **bilingual (`en`/`es`) family**:

- Target the underlying field, question intent, or control pattern rather than patching a single literal string.
- Cover the reported edge case plus sibling phrasings, alternative question wordings, and answer/option synonyms in **both English and Spanish**.
- Check for false-positive collisions with adjacent field types (e.g., street name vs. person name, phone extension vs. phone number).
- Add or update regression tests in `tests/engine.test.js` covering both languages, expected option/control formats, and negative guards.

## Privacy and Synthetic Data

Use clearly synthetic placeholders (e.g., `Alex`, `example.com`, `600123456`, `Acme Analytics`) in code, tests, comments, logs, and `README.md`, and keep `DEFAULT_PROFILE` empty of personal values. Never place real personal data (names, emails, phone numbers, addresses, profile URLs, employment details, or credentials) in any tracked file, comment, log, or commit.

## Versioning (Semantic Versioning / SemVer)

Extension versions in `manifest.json` (`version`) follow **Semantic Versioning (SemVer)** in `MAJOR.MINOR.PATCH` format:

- `PATCH` (`x.y.Z`): bug fixes, edge-case coverage, synonym/pattern expansions, and internal refactors.
- `MINOR` (`x.Y.0`): backward-compatible features, new ATS/control support, or new optional profile fields.
- `MAJOR` (`X.0.0`): breaking changes to profile schema, storage keys, or manifest permissions.

## Extension Release Steps

After completing any change to the extension, finish every step below before reporting done:

1. Run `node --test tests/engine.test.js` and verify every test passes.
2. Audit `git diff` to confirm bilingual (`en`/`es`) coverage and confirm zero real personal data appears anywhere.
3. Bump `version` in `manifest.json` following SemVer.
4. Stage, commit (plain ASCII message), and push to the remote tracking branch.
