export interface GitHubIssue {
  number: number;
  title: string;
  body: string | null;
  authorLogin: string;
  labels: string[];
}
