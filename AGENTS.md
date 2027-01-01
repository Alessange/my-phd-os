# My PhD OS

## Simplicity review

For every feature, interface change or release, run a separate read-only agent as a simplicity reviewer before shipping. Give it the user's goal, the proposed changes and the existing workflows. Ask it to walk through the app as a user, including the current build as well as the changed feature.

- Look for duplicate actions, competing entry points, settings that could be inferred, and screens that could be merged. Prefer one obvious action in context. Preserve keyboard access and distinct workflows.
- Ask for the smallest practical change, the user benefit, and what could become harder. A finding that the current design should stay is valid.
- Apply safe simplifications in the same change. Preserve data, privacy, existing integrations and user choices. Get the user's approval before dropping a capability or discarding data.
- Verify the affected paths in the smallest supported window, including the collapsed sidebar where relevant. Run focused regression tests and the full test suite before release. Keep real records, private addresses and credentials out of fixtures, screenshots and commits.
- In the handoff, briefly report what was simplified or why the current paths were retained. Mention any important pending decision. If a separate agent is unavailable, do a second read-only pass and disclose that limitation.

Keep product copy and public release notes in English. Use the user's preferred language for conversation.
