/** Deliberate allowlist: never forward provider objects, environment or account data. */
export function configurationCatalog(clis: object, providers: any[]) {
  return {
    clis: Object.entries(clis).map(([id, value]) => ({ id, found: Boolean((value as { found?: boolean } | null)?.found) })),
    providers: providers.map((provider) => ({
      id: provider.id, label: provider.label, host: provider.host,
      models: Array.isArray(provider.models) ? provider.models.filter((model: unknown) => typeof model === "string") : [],
    })),
  };
}
