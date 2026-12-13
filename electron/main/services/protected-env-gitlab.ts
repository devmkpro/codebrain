import { createGitLabClient, GitLabError, normalizeGitLabUrl, validateToken, type FetchLike } from "./git-digest/gitlab-client";

export interface GitLabCheck {
  name: string;
  urlName: string;
}

export async function useProtectedGitLabToken(input: GitLabCheck, ports: {
  read(): Record<string, string>;
  approve(endpoint: string): Promise<boolean>;
  fetch?: FetchLike;
}) {
  const { name, urlName } = input;
  if (!/^GITLAB(?:_[A-Z0-9]+)*_TOKEN$/.test(name) || name.length > 128 ||
      urlName !== name.replace(/_TOKEN$/, "_URL")) return { result: "invalid_configuration" };
  const read = () => {
    const env = ports.read();
    if (!Object.hasOwn(env, name) || !Object.hasOwn(env, urlName)) return null;
    const raw = env[urlName].trim();
    if (/[\s\\?#@]/.test(raw) || raw.length > 512) return null;
    const address = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:\/|$)/i.test(raw) ? "https://" + raw : raw;
    if (!/^https:\/\//i.test(address)) return null;
    try {
      return { raw, base: normalizeGitLabUrl(address), token: validateToken(env[name]) };
    } catch {
      return null;
    }
  };
  const config = read();
  if (!config) return { result: "invalid_configuration" };
  if (!await ports.approve(config.base + "/api/v4/user")) return { result: "denied" };
  const current = read();
  if (!current || current.raw !== config.raw || current.token !== config.token) return { result: "changed" };
  try {
    await createGitLabClient(current.base, current.token, ports.fetch).currentUser();
    return { result: "accepted" };
  } catch (error) {
    if (error instanceof GitLabError && error.status === 401) return { result: "rejected" };
    if (error instanceof GitLabError && error.status === 403) return { result: "forbidden" };
    return { result: "unavailable" };
  }
}
