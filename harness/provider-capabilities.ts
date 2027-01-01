export const ARK_ROUTE = "volcengine-agent-plan/glm-5.3-flash";
export const ARK_PROVIDER = "volcengine-agent-plan";
export const ARK_MODEL = "glm-5.3-flash";
export const CLAUDE_RESET_ISO = "2027-01-05T15:00:00+07:00";
export const CLAUDE_RESET_MS = Date.parse(CLAUDE_RESET_ISO);
export const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:+/-]*$/;

export const GENERIC_PROVIDERS = [
  "minimax-cn-coding-plan",
  "openkodo",
  "kimi-code-plan-cn",
  "openai",
] as const;

export const GENERIC_PROVIDER_SET: ReadonlySet<string> = new Set(GENERIC_PROVIDERS);

export const CONSOLE_PROVIDERS = ["opencode-go", "opencode"] as const;

export const BUILTIN_PROVIDER_SET: ReadonlySet<string> = new Set([
  "opencode-go",
  "opencode",
  "openai",
  "minimax-cn-coding-plan",
  "kimi-for-coding",
  "kimi-code-plan-cn",
]);

export function isBannedMiniMaxM3(model: string): boolean {
  const normalized = model.toLowerCase().replaceAll("_", "-");
  return normalized === "minimax-m3" || normalized === "minimaxm3";
}

export function isClaudeModel(model: string): boolean {
  return /claude/i.test(model);
}

export function isGenericProvider(provider: string): boolean {
  return GENERIC_PROVIDER_SET.has(provider);
}

export function isSupportedRouteProvider(route: string): boolean {
  const base = route.split("#")[0];
  const separator = base.indexOf("/");
  if (separator < 1 || separator === base.length - 1) return false;
  const provider = base.slice(0, separator);
  const model = base.slice(separator + 1);
  if (provider === ARK_PROVIDER) return base === ARK_ROUTE;
  if (provider === "opencode-go" || provider === "opencode") return true;
  return isGenericProvider(provider);
}
