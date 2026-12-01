/** GraphQL documents sent through `gh api graphql`. Kept small: one inbox query costs ~5 rate-limit points. */

const ITEM_FRAGMENT = `
fragment Item on Node {
  __typename
  ... on PullRequest {
    number title url isDraft createdAt updatedAt authorAssociation
    author { login avatarUrl } repository { nameWithOwner }
    labels(first: 8) { nodes { name color } }
    comments { totalCount }
    reviewDecision additions deletions changedFiles headRefName baseRefName
    commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
  }
  ... on Issue {
    number title url createdAt updatedAt authorAssociation
    author { login avatarUrl } repository { nameWithOwner }
    labels(first: 8) { nodes { name color } }
    comments { totalCount }
  }
}`;

export const INBOX_QUERY = `
query Inbox($review: String!, $mine: String!, $mentions: String!, $assigned: String!, $board: String!) {
  viewer { login }
  review: search(query: $review, type: ISSUE, first: 50) { nodes { ...Item } }
  mine: search(query: $mine, type: ISSUE, first: 50) { nodes { ...Item } }
  mentions: search(query: $mentions, type: ISSUE, first: 30) { nodes { ...Item } }
  assigned: search(query: $assigned, type: ISSUE, first: 30) { nodes { ...Item } }
  board: search(query: $board, type: ISSUE, first: 100) { issueCount nodes { ...Item } }
}
${ITEM_FRAGMENT}`;

export const REPO_QUERY = `
query RepoItems($q: String!, $owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    description url homepageUrl stargazerCount forkCount pushedAt isPrivate isFork viewerHasStarred
    watchers { totalCount }
    openIssues: issues(states: OPEN) { totalCount }
    openPullRequests: pullRequests(states: OPEN) { totalCount }
    discussions { totalCount }
    defaultBranchRef { name }
    primaryLanguage { name color }
    licenseInfo { spdxId name }
    latestRelease { tagName publishedAt url }
  }
  search(query: $q, type: ISSUE, first: 40) { issueCount nodes { ...Item } }
}
${ITEM_FRAGMENT}`;

export const DETAIL_QUERY = `
query Detail($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    viewerPermission
    issueOrPullRequest(number: $number) {
      __typename
      ... on PullRequest {
        number title url body state isDraft mergeable reviewDecision headRefName baseRefName
        additions deletions changedFiles
        files(first: 100) { totalCount nodes { path additions deletions } }
        commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: 60) { nodes {
          __typename
          ... on CheckRun { name status conclusion detailsUrl }
          ... on StatusContext { context state targetUrl }
        } } } } } }
        latestReviews(first: 20) { nodes { author { login } state submittedAt } }
        comments(last: 15) { totalCount nodes { author { login } body createdAt url } }
      }
      ... on Issue {
        number title url body state
        assignees(first: 10) { nodes { login } }
        comments(last: 15) { totalCount nodes { author { login } body createdAt url } }
      }
    }
  }
}`;

const OPEN = "is:open archived:false";

/** Turns configured scopes (`owner` or `owner/name`) into search qualifiers. */
export function scopeQualifiers(scopes: readonly string[]): string {
    return scopes
        .map((scope) => scope.trim())
        .filter(Boolean)
        .map((scope) => (scope.includes("/") ? `repo:${scope}` : `user:${scope}`))
        .join(" ");
}

export interface InboxSearches {
    review: string;
    mine: string;
    mentions: string;
    assigned: string;
    board: string;
}

/**
 * Personal searches cover all of GitHub (that is where requests come from); the board is limited
 * to the configured scopes, or to everything involving the user when no scope is set.
 */
export function inboxSearches(scopes: readonly string[]): InboxSearches {
    const qualifiers = scopeQualifiers(scopes);
    return {
        review: `${OPEN} is:pr review-requested:@me sort:updated-desc`,
        mine: `${OPEN} is:pr author:@me sort:updated-desc`,
        mentions: `${OPEN} mentions:@me sort:updated-desc`,
        assigned: `${OPEN} assignee:@me sort:updated-desc`,
        board: `${OPEN} ${qualifiers || "involves:@me"} sort:updated-desc`,
    };
}
