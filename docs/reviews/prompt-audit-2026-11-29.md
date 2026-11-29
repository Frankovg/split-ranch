# Prompt audit: Claude Code configuration (2026-11-29)

## Applied (2026-11-29, at the user's request)

Removed skills were moved to `~/.claude/backups/prompt-audit-2026-11-29/`, not deleted outright.

| Item | Change |
|---|---|
| H1, H2, M1 | Applied to `CLAUDE.md`: README claim dropped, migrations sentence corrected, alembic command now takes `-x url=<local-db-url>` (`alembic.ini` sets no `sqlalchemy.url`, so `-x url` is honoured). |
| M2 | Project copy `.claude/skills/react-native-nitro-google-signin/` removed (it *was* tracked by git; the earlier "untracked" note was wrong). The pnpm link stays. |
| F2 | `~/.claude/skills/react-native-nitro-google-signin` symlink removed. Its target in `~/.agents/skills/` no longer existed, so the link was already broken. |
| H3 | `~/.claude/skills/senior-fullstack/` removed. |
| M3, M4, F4 | `find-skills` rewritten: intent-based description, outcome-based search section, install in the project by default, `-g` only on request, confirmation prompt kept. |
| M5, F5 | `react-best-practices`: version history removed, FID replaced by INP. |
| F1 | `~/.claude/CLAUDE.md` quote rule now defers to the project's formatter. |
| F3 | Vendored `.claude/skills/vercel-react-native-skills/CLAUDE.md` deleted. `npx skills update` will restore it. |
| egm plugin | Not edited: plugin files live in the plugin cache and are replaced on update. Raise it with the plugin author. |

## Assumptions

- **Scope.** The Claude Code configuration that loads into sessions in this project:
  - project: `CLAUDE.md`, the skills under `.claude/skills/` (`SKILL.md`, the reference files and a nested `CLAUDE.md`)
  - user level (these load in **every project**): `~/.claude/CLAUDE.md` and `~/.claude/skills/*`
  - installed plugins `egm` and `modern-web-guidance`: reported on, no edits proposed
- **Not found:** `CLAUDE.local.md`, `AGENTS.md`, `.claude/CLAUDE.md`, rules/commands/agents/output-styles folders (project or user), ancestor-directory instruction files, a managed-policy `CLAUDE.md`, `@` imports.
- **Reported by path, not read** (symlinks that leave the scanned tree):
  - `~/.claude/skills/customization-migrator` → `~/.agents/skills/customization-migrator`
  - `~/.claude/skills/issue-fixer` → `~/.agents/skills/issue-fixer`
  - `~/.claude/skills/react-native-nitro-google-signin` → `~/.agents/skills/react-native-nitro-google-signin`
  - `.claude/skills/pnpm-react-native-nitro-google-signin-…` → `node_modules/react-native-nitro-google-signin/skills/…`. Only compared byte-for-byte with the project copy.
- **Not read, as the request asked:** settings files, `.mcp.json`, `~/.claude.json`, credentials. The auto-memory directory was not listed in the request, so it was not audited.
- **Vendored skills.** `fastapi`, `supabase`, `supabase-postgres-best-practices`, `uv` and `vercel-react-native-skills` are installed by the skills CLI and pinned by hash in `skills-lock.json`. A local edit would drift from that lock and be overwritten by `npx skills update`. So findings in them are `flag`, to fix upstream.
- **Target model:** Claude Opus 5.5 (`claude-opus-5-5`), the model running this session. None of the in-scope files pins its own model.

## Summary

The project's own `CLAUDE.md` has no dated prompt patterns. It has no pressure language, no step scripts and no fossils. Its problems are **stale facts**, which the repository itself contradicts:

1. It says the root README "still says planning only". The README describes the implemented API and app, and `git log -S` finds that phrase in no version of `README.md`.
2. It says `migrations/sql` is used by migrations 0002 and 0005's downgrade. Commit `9b6a90f` ("removes old migrations", 2026-11-16) deleted both; the versions folder now starts at 0005. The sentence also ends in a dangling fragment ("…, never by the app.").
3. Its Commands block shows `uv run alembic upgrade head` with no URL, while its own Database paragraph says never to do exactly that, because the default is the cloud database.

The worst user-level problem is `~/.claude/skills/senior-fullstack`, an **unfilled template**:
- Its three scripts are the same stub (`# Main logic here`) and always report "0 findings, success".
- `code_quality_analyzer.py --analyze` is not a defined invocation.
- Its references are placeholders ("Scenario 1", "Benefit 1").
- Its broad description ("analyzing code quality, implementing design patterns…") lets it load in any project, where a stub "analysis" can look like a clean result.

**Counts:**

| Group | Findings |
|---|---|
| Group 1 (dated prompt text) | 1 |
| Group 2 (brittle config files) | 7 proposed edits + 5 flags |
| Group 3 (tool descriptions) | not applicable (no tool definitions in scope) |
| Group 4 (request config) | not applicable (no request-building code in scope) |

Group 1g (who owns the code) does not apply, because the target is not Fable 5.2 or Mythos 5.2.

## Findings

### High confidence

**H1. `CLAUDE.md:7`**
- **Evidence:** "(the root README still says "planning only", but the API and mobile app are implemented; …)"
- **Pattern:** Group 2, volatile specifics. The repository contradicts the claim.
- **Why obsolete:** `README.md` now introduces the API, the mobile app and the domain package, and `git log -S"planning only" -- README.md` finds no version containing the phrase. The parenthesis warns the model about a contradiction that does not exist.
- **Action:** `rewrite`, keeping the part that is still true (the docs are the spec). Proposed only.

**H2. `CLAUDE.md:51`**
- **Evidence:** "`migrations/sql` is only used by old migrations (0002 and 0005's downgrade); 0006 rebuilt the schema and refuses to run on non-empty tables, never by the app."
- **Pattern:** Group 2, volatile specifics. The repository contradicts the claim.
- **Why obsolete:** `apps/api/migrations/sql` does not exist, and no 0002 migration remains (`9b6a90f` deleted them). "never by the app" is left over from an earlier edit. The 0006 part is still true: `_require_empty` exists and `test_0006_refuses_non_empty_tables` covers it.
- **Action:** `rewrite`. Proposed only.

**H3. `~/.claude/skills/senior-fullstack/` (whole skill; affects all projects)**
- **Evidence:**
  - `SKILL.md:183`: `python scripts/code_quality_analyzer.py --analyze`
  - `SKILL.md:44-46`: "### 2. Project Scaffolder / Comprehensive analysis and optimization tool."
  - `SKILL.md:133`: "# Use the analyzer script / python scripts/project_scaffolder.py ."
  - In the scripts: `analyze()` sets `findings = []` under `# Main logic here`.
  - `references/tech_stack_guide.md`: "Scenario 1 / Benefit 1".
- **Pattern:** Group 2, volatile specifics (commands and flags that are not defined, or do something other than what is described), plus Group 1c padding (generic virtues: "Write clear code", "Keep it simple").
- **Why obsolete:**
  - The skill's own files contradict every capability it advertises.
  - argparse defines a required positional `target` and `--verbose/--json/--output`, so `--analyze` fails.
  - The three scripts differ only in their class name.
  - Its broad trigger overlaps `code-reviewer` and loads it into unrelated work.
- **Action:** `remove` the skill directory. If you want a fullstack skill, write one from your real stack later. Proposed only.

### Medium confidence

**M1. `CLAUDE.md:38` against `CLAUDE.md:51`**
- **Evidence:** line 38 has `uv run alembic upgrade head   # also: downgrade -1, check`. Line 51 says "Never run the alembic CLI without an explicit local URL: its default is the cloud database."
- **Pattern:** Group 2, instructions that contradict each other (within one file).
- **Why obsolete:** By blame, line 51 (`127af47`, 2026-11-19) is newer than the Commands block. A model that copies the listed command runs a migration against the cloud database. `migrations/env.py:38-40` accepts the URL as `-x url=…`, so the command can carry it. The rewrite tightens the command to match the safety rule and loosens nothing.
- **Action:** `rewrite` line 38. Proposed only: confirm that `-x url=` is the form you use locally.

**M2. `.claude/skills/react-native-nitro-google-signin/` (project, untracked)**
- **Evidence:**
  - this copy, untracked
  - `.claude/skills/pnpm-react-native-nitro-google-signin-react-native-nitro-google-signin` → `node_modules/…`, added by pnpm per `.claude/skills/.gitignore`
  - `~/.claude/skills/react-native-nitro-google-signin` → `~/.agents/…`
- **Pattern:** Group 2, information should live in one place. These copies will disagree once the package moves past 2.3.1.
- **Why obsolete:** Today the project copy is byte-identical to the pnpm-linked one. Both show up in every session's skill list with the same description, which costs tokens and splits routing between two names. The pnpm link follows the installed package version; the copy does not, so after the next upgrade the two will disagree.
- **Action:** `remove` the untracked project copy and keep the pnpm link. The user-level symlink is a third copy, but its fix is outside the project (see F2). Proposed only.

**M3. `~/.claude/skills/find-skills/SKILL.md:3, 12-19` (affects all projects)**
- **Evidence:** description: 'when they ask questions like "how do I do X", "find a skill for X", "is there a skill that can..."'. Body: "Asks "how do I do X" where X might be a common task…", "Asks "can you do X"…".
- **Pattern:** Group 2, trigger-case enumeration.
- **Why obsolete:** "how do I do X" and "can you do X" describe most requests, so the skill is a routing candidate on ordinary questions. The list of example phrasings duplicates the description.
- **Action:** `rewrite` the description to the intent ("the user asks to find, compare or install a skill, or wants a capability the session does not have") and delete the "When to Use This Skill" list.

**M4. `~/.claude/skills/find-skills/SKILL.md:33-103` (affects all projects)**
- **Evidence:** "### Step 1: Understand What They Need … ### Step 6: Offer to Install", including "1. The domain … 2. The specific task … 3. Whether this is a common enough task".
- **Pattern:** Group 1c, step choreography for a judgment task. Also Group 2 volatile specifics: install counts written into the text ("100K+ installs each", "(185K installs)").
- **Why obsolete:** Current models plan this kind of search themselves. The parts only the author knows are the commands, the quality bar (install count, source, stars) and the leaderboard URL. The fixed install counts go stale.
- **Action:** `rewrite` as outcome plus constraints; keep the commands and the quality bar.

**M5. `~/.claude/skills/react-best-practices/SKILL.md:205-210` (affects all projects)**
- **Evidence:** "## Version history / **v0.1.0** (January 2026) / - Initial release from Vercel Engineering". The frontmatter says `version: 1.0.0`.
- **Pattern:** Group 2, history narratives. The text also contradicts its own frontmatter.
- **Why obsolete:** Release history does not tell the model how to act, and here it disagrees with the metadata.
- **Action:** `remove`.

### Flags (no edit proposed)

**F1. `~/.claude/CLAUDE.md:7` against the project's Python formatting**
- **Evidence:** "Always use single quotes (`'`) instead of double quotes (`"`) for strings, imports and JSX attributes, unless double quotes are required…"
- **Pattern:** Group 2, instructions that contradict each other.
- **Why it's flagged:** The rule is not limited to any language. `apps/api` uses `ruff format` with the default double-quote style, and CI enforces it (`uv run ruff format --check .`). In `apps/mobile`, `.prettierrc` sets `singleQuote: true` and agrees with the rule. Fixing this would mean editing a user-level file because of this project.
- **Your decision:** either limit the rule to JS/TS, or add "unless the project's formatter enforces another style".

**F2. `~/.claude/skills/react-native-nitro-google-signin` (symlink to `~/.agents/…`)**
- **Why it's flagged:** It is the third copy of the M2 skill and loads in every project. Removing it is a user-level change prompted by this project. Your call: keep it if other projects use the package.

**F3. `.claude/skills/vercel-react-native-skills/CLAUDE.md` (2,897 lines, vendored)**
- **Why it's flagged:** It is a compiled copy of the skill's `rules/*.md`. A nested `CLAUDE.md` loads when Claude reads files in its directory, so opening a single rule file also pulls in the whole 2,897-line copy.
- **Pattern:** Group 2, information should live in one place.
- **Why no edit:** The skill is pinned in `skills-lock.json`, and `npx skills update` would restore the file. Raise it upstream, or accept it.

**F4. `~/.claude/skills/find-skills/SKILL.md:97-103`**
- **Evidence:** "`npx skills add <owner/repo@skill> -g -y` … `-y` skips confirmation prompts."
- **Why it's flagged:** This installs third-party skill code with prompts suppressed. `-g` also conflicts with how this project installs skills (project-local, pinned in `skills-lock.json`). A safety concern, not a dated pattern; the user decides.

**F5. `~/.claude/skills/react-best-practices/SKILL.md:164, 172`**
- **Evidence:** "Verify improvements with metrics (LCP, TTI, FID)", "First Input Delay (FID)".
- **Why it's flagged:** FID was replaced by INP as a Core Web Vital. This is outside-world knowledge, not something the repository contradicts, so it is low confidence. Separately, this web/Next.js skill sits next to the React Native skill in a React Native project; that is an overlap, not a conflict.

### Checked and kept (not findings)

- **`~/.claude/skills/code-reviewer/SKILL.md:3`, "You MUST use this when asked to review code".** This is routing text, which may carry calibrated urgency (keep-list 6). The body is plain, reasoned and verification-centred.
- **`~/.claude/CLAUDE.md`: the git prohibition and the Context7 rule.** The git rule is a real safety constraint and carries its own scope. The Context7 rule is a user preference with a clear trigger.
- **`~/.claude/skills/frontend-design/SKILL.md`.** Its list of named default styles to avoid is the form that works on Opus 5.5 (Group 1e exception). Keep it.
- **Vendored skill descriptions** ("Use when doing ANY task involving Supabase", "Load this skill BEFORE…"). These are trigger text (keep-list 6).
- **The rest of project `CLAUDE.md`.** Every other path, script and claim checked out against the repository:
  - root, mobile, domain and api-client scripts
  - all named source paths
  - "10 tables" matches the 10 `__tablename__`s
  - CI's `alembic check` and single-head check run inside pytest (`tests/integration/test_migrations.py`)
  - `infra/render.yaml` runs `alembic upgrade head`
  - `tokens.test.ts` exists
  - every `src/components/ui` file has a `// Source:` header
  - Expo SDK 58

### Installed plugins (report only)

- **`egm` 0.1.1.** Its skills use heavy emphasis: `egm-bootstrap` has 14 `CRITICAL`/`MUST` markers, `egm-review` 11 and `egm-draft` 10. For example, "## Execution Constraints (CRITICAL)", and "(CRITICAL: After requesting approval, you MUST wait…)" (`egm-bootstrap/SKILL.md:123`). `egm-review/SKILL.md:62`, "**Banned Apologies**: You MUST NOT output polite apologies", is an output-style prohibition with no stated reason. These are Groups 1a and 1e. On Opus 5.5, the marker density makes the gates over-apply and makes the output rigid. That is worth raising with the plugin author. Its 17–101-line agent definitions are clean.
- **`modern-web-guidance` 0.0.194.** Low emphasis (2–3 markers per skill). Nothing to report.

## Proposed diff

One finding per hunk. Hunks under `~/.claude` affect **all projects**. Every hunk here is a Group 2 stale-fact or conflict edit, or touches a user-level file, so all are proposed for you to confirm. None has been applied.

### H1: `CLAUDE.md` line 7

```diff
-Splitranch: Android-first app for shared expenses in groups (flat, trip, couple…) with one running balance per group and no periods, plus an offline "Quick splits" tool. Monorepo: pnpm workspaces (JS/TS) + uv (Python). Design docs live in `docs/00`–`13` (the root README still says "planning only", but the API and mobile app are implemented; docs are the spec for business rules, data model and API). Code comments and log messages must be in English; UI strings go through i18n keys only.
+Splitranch: Android-first app for shared expenses in groups (flat, trip, couple…) with one running balance per group and no periods, plus an offline "Quick splits" tool. Monorepo: pnpm workspaces (JS/TS) + uv (Python). Design docs live in `docs/00`–`13` and are the spec for business rules, data model and API. Code comments and log messages must be in English; UI strings go through i18n keys only.
```

### M1: `CLAUDE.md` line 38

```diff
-uv run alembic upgrade head                 # also: downgrade -1, check
+uv run alembic -x url=<local-db-url> upgrade head   # also: downgrade -1, check; never without a local URL
```

### H2: `CLAUDE.md` line 51 (only the changed sentence shown)

```diff
-… RLS enabled with no policies. There is no job queue or worker; `migrations/sql` is only used by old migrations (0002 and 0005's downgrade); 0006 rebuilt the schema and refuses to run on non-empty tables, never by the app. API uses the transaction pooler …
+… RLS enabled with no policies. There is no job queue or worker. Migrations start at the 0005 baseline; 0006 rebuilt the schema and refuses to run on non-empty tables. API uses the transaction pooler …
```

### M2: remove the duplicate nitro skill copy (project, untracked)

```diff
-.claude/skills/react-native-nitro-google-signin/SKILL.md
-.claude/skills/react-native-nitro-google-signin/examples.md
-.claude/skills/react-native-nitro-google-signin/reference.md
```

(The pnpm-managed `.claude/skills/pnpm-react-native-nitro-google-signin-…` link stays.)

### H3: remove `~/.claude/skills/senior-fullstack/` (all projects)

```diff
-~/.claude/skills/senior-fullstack/SKILL.md
-~/.claude/skills/senior-fullstack/scripts/code_quality_analyzer.py
-~/.claude/skills/senior-fullstack/scripts/fullstack_scaffolder.py
-~/.claude/skills/senior-fullstack/scripts/project_scaffolder.py
-~/.claude/skills/senior-fullstack/references/architecture_patterns.md
-~/.claude/skills/senior-fullstack/references/development_workflows.md
-~/.claude/skills/senior-fullstack/references/tech_stack_guide.md
```

### M3: `~/.claude/skills/find-skills/SKILL.md`, description and trigger list (all projects)

```diff
 ---
 name: find-skills
-description: Helps users discover and install agent skills when they ask questions like "how do I do X", "find a skill for X", "is there a skill that can...", or express interest in extending capabilities. This skill should be used when the user is looking for functionality that might exist as an installable skill.
+description: Find, compare and install agent skills from the open skills ecosystem (skills.sh, `npx skills`). Use when the user asks for a skill, asks whether one exists, or wants to add a capability the current session lacks. Not for answering ordinary how-to questions.
 ---
 
 # Find Skills
 
 This skill helps you discover and install skills from the open agent skills ecosystem.
 
-## When to Use This Skill
-
-Use this skill when the user:
-
-- Asks "how do I do X" where X might be a common task with an existing skill
-- Says "find a skill for X" or "is there a skill for X"
-- Asks "can you do X" where X is a specialized capability
-- Expresses interest in extending agent capabilities
-- Wants to search for tools, templates, or workflows
-- Mentions they wish they had help with a specific domain (design, testing, deployment, etc.)
-
 ## What is the Skills CLI?
```

### M4: `~/.claude/skills/find-skills/SKILL.md`, Steps 1–6 (all projects)

```diff
-## How to Help Users Find Skills
-
-### Step 1: Understand What They Need
-… (lines 35-103: Steps 1–6, the leaderboard examples with install counts, the example response)
+## Finding a skill
+
+Work out the domain and task the user needs a skill for, then check the [skills.sh leaderboard](https://skills.sh/) and run `npx skills find <specific keywords> [--owner <owner>]`.
+
+Recommend only skills you have checked: prefer 1K+ installs, a reputable source (for example `vercel-labs`, `anthropics`, `microsoft`), and a source repository with 100+ stars; say when a candidate falls short. For each option give its name, what it does, its install count and source, the install command (`npx skills add <owner/repo@skill>`), and its skills.sh link. Install only after the user says which one.
```

(Keep the later sections, "Common Skill Categories", "Tips" and "When No Skills Are Found", as they are. F4 about `-g -y` is left to you.)

### M5: `~/.claude/skills/react-best-practices/SKILL.md` (all projects)

```diff
 - [node-lru-cache](https://github.com/isaacs/node-lru-cache)
-
-## Version history
-
-**v0.1.0** (January 2026)
-- Initial release from Vercel Engineering
-- 40+ performance rules across 8 categories
-- Comprehensive code examples and impact analysis
```
