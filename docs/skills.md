# Local Agent Skills

`@ctvodejs/skills` implements metadata discovery, validation, deterministic
precedence, safe prompt advertisement, and explicit instruction loading. The
format follows the official
[Agent Skills specification](https://agentskills.io/specification).

## Progressive-disclosure boundary

Discovery and activation are intentionally different operations:

| Operation | Reads | Returns | Context impact |
| --- | --- | --- | --- |
| `discoverSkills` | At most 64 KiB from each direct-child `SKILL.md` | Validated name, description, paths, and optional frontmatter | Advertise metadata only |
| `renderSkillCatalog` | Already-discovered metadata | Escaped names, descriptions, and scopes | Let the model select without exposing paths or bodies |
| `read_skill` | One exact discovered name | The selected Markdown instructions | Activate only the selected skill in the tool continuation |
| `loadSkill` | The selected `SKILL.md` | Metadata plus Markdown instructions | Admit one skill's instructions |

Discovery does not traverse scripts, references, assets, nested directories,
symbolic links, or junctions. One malformed skill becomes a path-specific
diagnostic; its valid siblings remain available. Missing roots are treated as
empty so a repository does not need to create `.agents/skills`.

Callers provide roots with an explicit scope and numeric precedence. Higher
precedence replaces a duplicate skill name from a lower-precedence root. Equal
precedence is deterministic: the lexically earlier root wins and the other path
is reported as a duplicate.

## CLI metadata check

```powershell
pnpm --filter ctvodejs start -- skills-list
pnpm --filter ctvodejs start -- skills-list C:\path\to\skills
```

The default root is `.agents/skills` beneath the current directory. Each valid
skill is emitted as one JSON line containing its name, description, scope, and
directory path. Instruction bodies are never printed. Invalid manifests go to
stderr and make the command exit nonzero.

## Agent activation demo

```powershell
pnpm --filter ctvodejs start -- agent-skill-demo
```

The offline demo exercises the complete progressive-disclosure path:

1. Discover and validate metadata without loading instruction bodies.
2. Escape and advertise only name, description, and scope in the system prompt.
3. Let the scripted model select the exact advertised name through `read_skill`.
4. Revalidate filesystem containment, load that body, and return it as a linked
   tool result for the next model request.

Descriptions are untrusted selection hints. Prompt delimiters and XML escaping
keep description text from creating new catalog structure, while an explicit
warning tells the model never to treat metadata as instructions. `read_skill`
accepts an enum of discovered names rather than a path, so callers cannot use it
as an arbitrary file reader. Unknown names, stale filesystem entries, and
cancellation are returned through the existing structured tool outcomes.

This advertise → select → activate trace is also a useful review heuristic: if
an instruction body appears before the tool call, progressive disclosure has
been broken.

## Review checklist

When extending this package, identify every filesystem read:

- Does discovery still read only direct `SKILL.md` metadata?
- Is a full-body or resource read gated by an explicit activation request?
- Can a symlink, junction, or changed file escape its declared root?
- Does one invalid or duplicate skill leave deterministic results for others?

Skill scripts, resources, automatic matching, installation, and permission
grants remain separate migration slices.
