# Krab

Build controls with `@ui-sdk/svelte`. Keep trips usable offline. Never send phone or drop coordinates to map providers. Use only fictional trip data in evidence. Request CodeRabbit only when asked.

| Rule                                       | Enforcement or review                                                               |
| ------------------------------------------ | ----------------------------------------------------------------------------------- |
| Oxlint, `@shadcn/lint` and Oxfmt           | `bun run ci:fast`, then `bun run ci`                                                |
| Prove each behavior at its boundary        | [Verification map](.agents/skills/verify-krab/features/README.md) and `$test-audit` |
| Before preparing or reviewing UI refactors | [UI review](.agents/skills/review-krab-ui/SKILL.md)                                 |
| Comments and suppressions                  | `$no-comments`                                                                      |
| Setup, release and recovery                | [Operations](OPERATIONS.md)                                                         |
