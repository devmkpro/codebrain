export async function copyProtectedLocal(input: { source: string; destination: string }, ports: {
  read(): Record<string, string>;
  approve(input: { source: string; destination: string }): Promise<boolean>;
  copy(source: string, destination: string, expectedSource: string): void;
}): Promise<{ ok: true }> {
  const valid = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
  if (!input || typeof input.source !== "string" || typeof input.destination !== "string" || !valid.test(input.source) || !valid.test(input.destination) || input.source === input.destination) throw new Error("Invalid request");
  const env = ports.read();
  if (!Object.prototype.hasOwnProperty.call(env, input.source) || Object.prototype.hasOwnProperty.call(env, input.destination)) throw new Error("Invalid source or destination");
  if (!await ports.approve(input)) throw new Error("Approval denied");
  ports.copy(input.source, input.destination, env[input.source]);
  return { ok: true };
}
