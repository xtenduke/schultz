export interface GitHubIssue {
  number: number;
  title: string;
  body: string | null;
  authorLogin: string;
  labels: string[];
}

export interface GitHubPr {
  number: number;
  title: string;
  headBranch: string;
}

export interface GitHubComment {
  id: number;
  body: string;
  authorLogin: string;
}
