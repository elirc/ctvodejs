# Local Agent Skills

`@ctvodejs/skills` implements the first read-only slice of the Agent Skills
format: metadata discovery, validation, deterministic precedence, and explicit
instruction loading. The format follows the official
[Agent Skills specification](https://agentskills.io/specification).

## Progressive-disclosure boundary

Discovery and activation are intentionally different operations:

| Operation | Reads | Returns | Context impact |
| --- | --- | --- | --- |
| `discoverSkills` | At most 64 KiB from each direct-child `SKILL.md` | Validated name, description, paths, and optional frontmatter | Advertise metadata only |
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

## Review checklist

When extending this package, identify every filesystem read:

- Does discovery still read only direct `SKILL.md` metadata?
- Is a full-body or resource read gated by an explicit activation request?
- Can a symlink, junction, or changed file escape its declared root?
- Does one invalid or duplicate skill leave deterministic results for others?

Skill execution, resources, automatic matching, installation, and permission
grants remain separate migration slices.
