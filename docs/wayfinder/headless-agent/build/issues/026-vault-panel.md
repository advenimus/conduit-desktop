# 026: Vault panel

**What to build:** Owner decision D3 (2026-12-03): the vault panel is named "Vaults". A long vault name wraps to a second line and is cut short only after two lines, with the full name shown on hover. The vault panel can be dragged wider. The vault panel shows one section per vault with its name, a lock icon and a trust badge slot. Locked vaults stay listed, greyed, with Unlock. One search box covers every open vault and says when locked vaults were skipped.

**Blocked by:** 014 (Expand: the renderer vault store holds several open vaults), 016 (Migrate: open several vaults at once (sync slot and leases)), 025 (New shell layout)

**Status:** done (built and tested)

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: one section per vault; locked vaults greyed with Unlock; each search hit names its vault; results say when locked vaults were skipped.
- [x] Live suite `smoke`: passes.
- [x] Several personal vaults each get their own section.
- [x] Merged to the private integration branch, tests green, type check and build pass.
