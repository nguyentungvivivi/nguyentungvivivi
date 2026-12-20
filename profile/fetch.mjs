import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(__dirname, 'config.json');
const OUT_DIR = path.join(__dirname, 'data');
const OUT_PATH = path.join(OUT_DIR, 'github.json');

const PROFILE_QUERY = `
query($login: String!) {
  user(login: $login) {
    login
    name
    followers {
      totalCount
    }
    repositories(ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
      totalCount
    }
    pullRequests {
      totalCount
    }
    issues {
      totalCount
    }
    contributionsCollection {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      restrictedContributionsCount
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
            contributionLevel
            weekday
          }
        }
      }
    }
  }
}
`;

const REPOS_QUERY = `
query($login: String!, $cursor: String) {
  user(login: $login) {
    repositories(
      first: 100
      after: $cursor
      ownerAffiliations: OWNER
      isFork: false
      privacy: PUBLIC
      orderBy: { field: STARGAZERS, direction: DESC }
    ) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        name
        stargazerCount
        forkCount
        primaryLanguage {
          name
          color
        }
        languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node {
              name
              color
            }
          }
        }
      }
    }
  }
}
`;

async function graphql(token, query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'profile-cards-fetcher',
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub GraphQL HTTP ${res.status}: ${body.slice(0, 300)}`);
  }

  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(`GitHub GraphQL errors: ${JSON.stringify(json.errors)}`);
  }
  return json.data;
}

const LEVEL_MAP = {
  NONE: 0,
  FIRST_QUARTILE: 1,
  SECOND_QUARTILE: 2,
  THIRD_QUARTILE: 3,
  FOURTH_QUARTILE: 4,
};

async function main() {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (!token) {
    console.log(
      'No GITHUB_TOKEN found — skipping GitHub API fetch (exit 0). Cards will use existing profile/data/github.json or labeled sample data.'
    );
    return;
  }

  const config = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));
  const username = config.username;
  if (!username) {
    throw new Error('Missing "username" in profile/config.json');
  }

  console.log(`Fetching GitHub data for @${username}...`);
  const profileData = await graphql(token, PROFILE_QUERY, { login: username });
  const user = profileData.user;
  if (!user) {
    throw new Error(`GitHub user "${username}" not found.`);
  }

  // Paginate all owned non-fork public repos for stars & language sizes
  const allRepos = [];
  let cursor = null;
  let hasNextPage = true;
  while (hasNextPage) {
    const page = await graphql(token, REPOS_QUERY, { login: username, cursor });
    const conn = page.user.repositories;
    allRepos.push(...conn.nodes);
    hasNextPage = conn.pageInfo.hasNextPage;
    cursor = conn.pageInfo.endCursor;
  }

  let stars = 0;
  const langMap = new Map();
  for (const repo of allRepos) {
    stars += repo.stargazerCount || 0;
    for (const edge of repo.languages?.edges || []) {
      const { name, color } = edge.node;
      const prev = langMap.get(name) || { name, color: color || '#E1141A', size: 0 };
      prev.size += edge.size || 0;
      if (color) prev.color = color;
      langMap.set(name, prev);
    }
  }

  const totalLangBytes = [...langMap.values()].reduce((acc, l) => acc + l.size, 0);
  const languages = [...langMap.values()]
    .sort((a, b) => b.size - a.size)
    .map((l) => ({
      name: l.name,
      color: l.color,
      size: l.size,
      percent: totalLangBytes > 0 ? Number(((l.size / totalLangBytes) * 100).toFixed(2)) : 0,
    }));

  const cc = user.contributionsCollection;
  const rawWeeks = cc.contributionCalendar?.weeks || [];
  const days = [];
  for (const w of rawWeeks) {
    for (const d of w.contributionDays || []) {
      days.push({
        date: d.date,
        count: d.contributionCount,
        level: LEVEL_MAP[d.contributionLevel] ?? 0,
        weekday: d.weekday,
      });
    }
  }

  const payload = {
    source: 'github-graphql',
    fetchedAt: new Date().toISOString(),
    username: user.login,
    name: user.name || user.login,
    stats: {
      commits: (cc.totalCommitContributions || 0) + (cc.restrictedContributionsCount || 0),
      pullRequests: Math.max(user.pullRequests?.totalCount || 0, cc.totalPullRequestContributions || 0),
      issues: Math.max(user.issues?.totalCount || 0, cc.totalIssueContributions || 0),
      stars,
      repos: user.repositories?.totalCount ?? allRepos.length,
      followers: user.followers?.totalCount || 0,
    },
    languages,
    totalLangBytes,
    calendar: {
      totalContributions: cc.contributionCalendar?.totalContributions ?? days.reduce((s, d) => s + d.count, 0),
      days,
    },
  };

  await fs.mkdir(OUT_DIR, { recursive: true });
  await fs.writeFile(OUT_PATH, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  console.log(
    `Saved ${path.relative(ROOT, OUT_PATH)} — ${payload.calendar.totalContributions} contributions, ${payload.stats.repos} repos, ${payload.stats.stars} stars, ${languages.length} languages.`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
