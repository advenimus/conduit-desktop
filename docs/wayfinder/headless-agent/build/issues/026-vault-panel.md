# 026: Vault panel

**What to build:** Design decision needed from the owner first: The final name of the vault panel ("Vaults" in the mockups), and how a long vault name such as "Birchwood Clinic" fits instead of being cut short. (Decision D3 in the build README.) The vault panel shows one section per vault with its name, a lock icon and a trust badge slot. Locked vaults stay listed, greyed, with Unlock. One search box covers every open vault and says when locked vaults were skipped.

**Blocked by:** 014 (Expand: the renderer vault store holds several open vaults), 016 (Migrate: open several vaults at once (sync slot and leases)), 025 (New shell layout)

**Status:** needs-owner-decision

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: one section per vault; locked vaults greyed with Unlock; each search hit names its vault; results say when locked vaults were skipped.
- [ ] Live suite `smoke`: passes.
- [ ] Several personal vaults each get their own section.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
