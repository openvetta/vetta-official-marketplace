/** GraphQL documents sent through `gh api graphql`. Kept small: one inbox query costs ~5 rate-limit points. */

const ITEM_FRAGMENT = `
fragment Item on Node {
  __typename
  ... on PullRequest {
    number title url state closedAt isDraft createdAt updatedAt authorAssociation
    author { login avatarUrl } repository { nameWithOwner }
    labels(first: 8) { nodes { name color } }
    comments { totalCount }
    reviewDecision additions deletions changedFiles headRefName baseRefName
    commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
  }
  ... on Issue {
    number title url state stateReason closedAt createdAt updatedAt authorAssociation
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

/**
 * Repository facts for the side panel and the repository view, its labels (for filters) and the
 * open PR of the folder's current branch. Lists come from REPO_SEARCH_QUERY, page by page.
 */
export const REPO_OVERVIEW_QUERY = `
query RepoOverview($owner: String!, $name: String!, $head: String!) {
  repository(owner: $owner, name: $name) {
    description url homepageUrl stargazerCount forkCount pushedAt isPrivate isFork viewerHasStarred
    watchers { totalCount }
    openIssues: issues(states: OPEN) { totalCount }
    closedIssues: issues(states: CLOSED) { totalCount }
    openPullRequests: pullRequests(states: OPEN) { totalCount }
    mergedPullRequests: pullRequests(states: MERGED) { totalCount }
    closedPullRequests: pullRequests(states: CLOSED) { totalCount }
    discussions { totalCount }
    defaultBranchRef { name }
    primaryLanguage { name color }
    licenseInfo { spdxId name }
    latestRelease { tagName publishedAt url }
    labels(first: 100, orderBy: { field: NAME, direction: ASC }) { nodes { name color } }
    branchPr: pullRequests(headRefName: $head, states: OPEN, first: 1) { nodes { ...Item } }
  }
}
${ITEM_FRAGMENT}`;

/** One page of a repository search; `$after` is the previous page's end cursor. */
export const REPO_SEARCH_QUERY = `
query RepoSearch($q: String!, $first: Int!, $after: String) {
  search(query: $q, type: ISSUE, first: $first, after: $after) {
    issueCount
    pageInfo { hasNextPage endCursor }
    nodes { ...Item }
  }
}
${ITEM_FRAGMENT}`;

export const DETAIL_QUERY = `
query Detail($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    viewerPermission
    issueOrPullRequest(number: $number) {
      __typename
      ... on PullRequest {
        number title url body state closedAt mergedAt isDraft mergeable reviewDecision headRefName baseRefName
        mergedBy { login }
        closedEvents: timelineItems(itemTypes: [CLOSED_EVENT], last: 1) { nodes { ... on ClosedEvent { actor { login } createdAt } } }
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
        number title url body state stateReason closedAt
        closedEvents: timelineItems(itemTypes: [CLOSED_EVENT], last: 1) { nodes { ... on ClosedEvent { actor { login } createdAt } } }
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
