import { AccessVaultError } from "./access-vault";

const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

export interface ProtectedEnvComparison {
  left: string;
  right: string;
}

/** The caller receives only the result of the explicitly approved comparison. */
export async function compareProtectedEnvironment(
  input: ProtectedEnvComparison,
  ports: {
    read: () => Record<string, string>;
    approve: (names: ProtectedEnvComparison) => Promise<boolean>;
  },
): Promise<{ ok: true; equal: boolean }> {
  const { left, right } = input ?? {};
  if (typeof left !== "string" || typeof right !== "string" || !NAME.test(left) || !NAME.test(right) || left === right) {
    throw new AccessVaultError("INVALID_REQUEST", "Informe dois nomes de variáveis diferentes e válidos.");
  }

  const initial = ports.read();
  if (!Object.hasOwn(initial, left) || !Object.hasOwn(initial, right)) {
    throw new AccessVaultError("SECRET_UNAVAILABLE", "As duas variáveis precisam estar salvas no cofre.");
  }
  if (!await ports.approve({ left, right })) throw new AccessVaultError("APPROVAL_DENIED", "A comparação não foi autorizada.");

  const current = ports.read();
  if (!Object.hasOwn(current, left) || !Object.hasOwn(current, right)
    || current[left] !== initial[left] || current[right] !== initial[right]) {
    throw new AccessVaultError("SECRET_CHANGED", "As variáveis mudaram durante a aprovação. Solicite a comparação novamente.");
  }
  return { ok: true, equal: current[left] === current[right] };
}
