import { randomUUID } from "node:crypto";

type Result = { ok: boolean; requestId?: string; connectionState?: string; paneId?: string };
type Operation = { key: string; result: Result; expires: number };

export function createSsoProgress() {
  const operations = new Map<string, Operation>();
  return async function run(key: string, requestId: string | undefined, start: (notify: () => void) => Promise<Result>, ssh = true) {
    const now = Date.now();
    for (const [id, operation] of operations) {
      if (operation.expires <= now) operations.delete(id);
    }
    if (requestId !== undefined) {
      const operation = operations.get(requestId);
      return operation?.key === key ? operation.result : { ok: false, code: "SSO_REQUEST_UNKNOWN", error: "Solicitação de login inválida ou expirada." };
    }
    for (const operation of operations.values()) {
      if (operation.key === key && operation.expires === Infinity) return operation.result;
    }
    const id = randomUUID();
    let notify!: () => void;
    const progress = new Promise<Result>(resolve => {
      notify = () => {
        const result = {
          ok: true, connectionState: "auth_required", requestId: id,
          message: ssh
            ? "Sessão AWS ausente ou expirada. O Codebrain iniciou o login SSO no navegador. Avise o usuário agora. O SSH será retomado após o login. Consulte esta mesma ferramenta com os mesmos argumentos e requestId para obter o resultado. Não inicie outro login."
            : "Login AWS SSO iniciado. Conclua a autorização no navegador. Consulte esta ferramenta com o mesmo perfil e requestId para confirmar o resultado.",
        };
        operations.set(id, { key, result, expires: Infinity });
        resolve(result);
      };
    });
    const completed = start(notify).catch(() => ({ ok: false, code: "SSO_LOGIN_FAILED", error: "Não foi possível concluir a operação AWS." })).then(result => {
      if (operations.has(id)) operations.set(id, { key, result, expires: Date.now() + 300_000 });
      return result;
    });
    return Promise.race([progress, completed]);
  };
}
