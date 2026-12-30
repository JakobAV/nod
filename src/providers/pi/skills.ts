import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { loadSkills, parseFrontmatter } from '@earendil-works/pi-coding-agent';
import type { SkillLibrary } from '../../ports/agent.ts';

export function createSkillLibrary(
  directory: string | readonly string[],
  excluded: readonly string[] = [],
  skip?: (error: unknown) => void,
): SkillLibrary {
  const attempt = <T>(load: () => T) => {
    try {
      return load();
    } catch (error) {
      if (!skip) throw error;
      skip(error);
    }
  };
  const [core, ...others] = typeof directory === 'string' ? [directory] : directory;
  if (!core) throw new Error('At least one skill directory is required.');
  const roots = [
    realpathSync(core),
    ...others.flatMap((path) => attempt(() => realpathSync(path)) ?? []),
  ];
  const checkedPath = (base: string, file: string) => {
    const path = realpathSync(resolve(base, file));
    if (!path.startsWith(base + sep) || !path.endsWith('.md'))
      throw new Error('The skill file must be a Markdown file inside its skill directory.');
    if (!statSync(path).isFile()) throw new Error('The skill file must be a regular file.');
    return path;
  };
  const load = (root: string, name: string) => {
    const path = checkedPath(resolve(root, name), 'SKILL.md');
    const { skills, diagnostics } = loadSkills({
      cwd: root,
      agentDir: root,
      skillPaths: [path],
      includeDefaults: false,
    });
    if (diagnostics.length || skills[0]?.name !== name)
      throw new Error(
        `The skill metadata in ${path} is invalid: ${diagnostics.map(({ message }) => message).join('; ') || 'its name must match its folder'}.`,
      );
    return skills[0];
  };
  const skills: ReturnType<typeof load>[] = [];
  for (const root of roots)
    for (const { name } of readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .sort((a, b) => a.name.localeCompare(b.name)))
      attempt(() => {
        if (excluded.includes(name)) {
          if (root === roots[0]) return;
          throw new Error(`The app skill ${name} conflicts with a core skill.`);
        }
        const skill = load(root, name);
        const first = skills.find((other) => other.name === name);
        if (first)
          throw new Error(
            `The skill ${name} exists twice, in ${first.baseDir} and in ${skill.baseDir}.`,
          );
        skills.push(skill);
      });
  const enabled = skills.filter((skill) => !skill.disableModelInvocation);
  const byName = new Map(enabled.map((skill) => [skill.name, skill.baseDir]));
  const toolsOf = (path: string) =>
    [parseFrontmatter(readFileSync(path, 'utf8')).frontmatter.tools]
      .flat()
      .filter((tool): tool is string => typeof tool === 'string');
  const toolsByName = new Map([
    ...excluded.flatMap((name) => {
      try {
        return [[name, toolsOf(checkedPath(resolve(roots[0], name), 'SKILL.md'))] as const];
      } catch {
        return [];
      }
    }),
    ...enabled.map((skill) => [skill.name, toolsOf(skill.filePath)] as const),
  ]);
  return {
    core: excluded,
    catalog: enabled.map(({ name, description }) => ({ name, description: description.trim() })),
    read(name: string, file = 'SKILL.md') {
      const base =
        byName.get(name) ?? (excluded.includes(name) ? resolve(roots[0], name) : undefined);
      if (!base || !roots.some((root) => base.startsWith(root + sep)))
        throw new Error('Select a skill from the skill library.');
      return { name, file, content: readFileSync(checkedPath(base, file), 'utf8').trim() };
    },
    tools: (name) => toolsByName.get(name) ?? [],
  };
}
