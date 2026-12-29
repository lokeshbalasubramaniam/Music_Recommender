---
name: module-approval
description: Require explicit user permission before implementing each Resonance project module defined in MODULES.md. Use for module implementation or refactoring, not ordinary questions, read-only reviews, or requested planning and policy edits.
---

# Module approval

Apply this workflow to numbered modules in this repository's `MODULES.md`.

## Before implementation

1. Read the selected module and inspect its existing files without changing them.
2. Present a concrete proposal: module number and title, intended changes, affected files, completion checks, and any unresolved prerequisite.
3. Obtain explicit permission for that module before editing application code, installing dependencies, starting module-related services, or performing external actions.
4. If permission is missing, ask: "May I start Module N: [title] with the scope above?" Explain that this project skill requires approval before each module. Link this `SKILL.md` and quote the relevant requirement when asking.
5. Wait for the answer. Silence, elapsed time, and approval of a different module are not permission.

## Interpret authorization narrowly

- An explicit instruction such as "Start Module 2" authorizes that module's documented scope. State the scope and proceed; do not ask for the same permission again.
- A reply such as "yes" authorizes the module only when it clearly answers a pending approval question for that module.
- A general request to build the project or continue does not authorize every remaining module. Ask which module is approved if that is unclear.
- Permission covers routine fixes and verification needed to finish the approved scope. Request additional permission only if work materially expands beyond it.
- If the user explicitly authorizes several named modules together, respect that authorization; do not infer approval of unnamed modules.
- A request to create or update this workflow authorizes the policy/documentation edit, not implementation of any project module.

## Complete one approved scope

Implement the approved module, run its relevant completion checks, and report the outcome and remaining limitations. Update its checklist only when supported by evidence. Stop at the approved boundary. Before starting any unapproved module, present its proposal and obtain separate permission.

Do not apply this approval gate to ordinary explanations, read-only inspection, or explicitly requested plan and policy edits. Existing source code and earlier broad implementation permission do not bypass a new module's approval gate.
