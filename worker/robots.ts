interface Rule { allow: boolean; pattern: RegExp; length: number }

export interface Robots {
  allows(pathAndQuery: string): boolean;
  crawlDelayMs: number;
  sitemaps: string[];
}

function toPattern(path: string): RegExp {
  const anchored = path.endsWith('$');
  const body = (anchored ? path.slice(0, -1) : path)
    .split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${body}${anchored ? '$' : ''}`);
}

/** RFC 9309: grupo de nuestro agente o "*", y gana la regla más larga. */
export function parseRobots(text: string, agent: string): Robots {
  const groups: { agents: string[]; rules: Rule[]; delay: number }[] = [];
  const sitemaps: string[] = [];
  let current: (typeof groups)[number] | null = null;
  let readingAgents = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const separator = line.indexOf(':');
    if (separator < 0) continue;
    const field = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (field === 'sitemap') { sitemaps.push(value); continue; }
    if (field === 'user-agent') {
      if (!readingAgents || !current) groups.push((current = { agents: [], rules: [], delay: 0 }));
      current.agents.push(value.toLowerCase());
      readingAgents = true;
      continue;
    }
    readingAgents = false;
    if (!current) continue;
    if (field === 'crawl-delay') current.delay = Math.max(0, Number(value) || 0) * 1000;
    if ((field === 'allow' || field === 'disallow') && value) {
      current.rules.push({ allow: field === 'allow', pattern: toPattern(value), length: value.length });
    }
  }
  const own = groups.filter((g) => g.agents.some((a) => a !== '*' && agent.toLowerCase().includes(a)));
  const applicable = own.length ? own : groups.filter((g) => g.agents.includes('*'));
  const rules = applicable.flatMap((g) => g.rules).sort((a, b) => b.length - a.length || Number(b.allow) - Number(a.allow));
  return {
    allows: (path) => rules.find((rule) => rule.pattern.test(path))?.allow ?? true,
    crawlDelayMs: Math.max(0, ...applicable.map((g) => g.delay)),
    sitemaps,
  };
}
