# Krab Multiplayer TLA+ Specification

- Model and lane configs: [KrabMultiplayer.tla](KrabMultiplayer.tla) and `KrabMultiplayer.*.cfg`
- Runner and config enforcement: [scripts/check-tla.ts](../scripts/check-tla.ts) (`bun run test:tla`)
- Verification workflow, properties, code coverage map, and boundaries: [verify-krab-sync](../.agents/skills/verify-krab-sync/SKILL.md)

Each Convex mutation and IndexedDB `readModifyWrite` is modeled as one serial atomic step; deployed Convex V8 SHA-256 execution, byte/rate limits, and browser IndexedDB durability are tested separately by the unit, storage, backend, and E2E suites.
