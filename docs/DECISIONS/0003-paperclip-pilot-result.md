# 0003 Paperclip pilot result (RD-001 exit test)

Date: 14 Dec 2026. Status: **approved by joe on 14 Dec 2026**: adopt Paperclip as the agent runtime under the five conditions.

All four exit tests passed with release 2026.1207.0, two of them only after Town-side fixes (sandbox stop on cancel, Town-level emergency stop). Details: [spikes/paperclip/README.md](../../spikes/paperclip/README.md).

Recommendation: adopt Paperclip as the agent runtime behind the Town API, under the five conditions in the pilot README. The Town's own policy check, hash-bound approvals, audit log and emergency stop remain authoritative.
