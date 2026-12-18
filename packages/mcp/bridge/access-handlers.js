"use strict";

/** Metadata-only access bridge. There is deliberately no secret read tool. */
function createAccessHandlers(opts = {}) {
  const unavailable = () => ({ ok: false, code: "VAULT_UNAVAILABLE", error: "Abra a Central → Acessos no aplicativo para configurar o cofre seguro." });
  async function invoke(method, input, trustedPaneId) {
    if (typeof opts[method] !== "function") return unavailable();
    try { return await (trustedPaneId ? opts[method](input, trustedPaneId) : opts[method](input)); }
    catch { return { ok: false, code: "VAULT_OPERATION_FAILED", error: "Não foi possível concluir a operação segura de acesso." }; }
  }
  return {
    accessHostList: (input) => invoke("accessHostList", input),
    accessHostSave: (input) => invoke("accessHostSave", input),
    accessSecretList: (input) => invoke("accessSecretList", input),
    accessSecretCreate: (input) => invoke("accessSecretCreate", input),
    accessSecretCopyLocal: (input, trustedPaneId) => invoke("accessSecretCopyLocal", input, trustedPaneId),
    accessSecretCopyEnv: (input) => invoke("accessSecretCopyEnv", input),
    accessSecretCopyProtected: (input) => invoke("accessSecretCopyProtected", input),
    accessSecretCompare: (input) => invoke("accessSecretCompare", input),
    accessSecretCheckGitlab: (input) => invoke("accessSecretCheckGitlab", input),
    accessSecretCheckGithub: (input) => invoke("accessSecretCheckGithub", input),
    accessSecretHttpGet: (input, trustedPaneId) => invoke("accessSecretHttpGet", input, trustedPaneId),
    accessSshOpen: (input) => invoke("accessSshOpen", input),
    accessSshDownload: (input) => invoke("accessSshDownload", input),
    accessSshTunnelOpen: (input) => invoke("accessSshTunnelOpen", input),
    accessAwsSsoLogin: (input) => invoke("accessAwsSsoLogin", input),
  };
}

module.exports = { createAccessHandlers };
