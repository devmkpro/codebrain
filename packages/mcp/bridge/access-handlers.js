"use strict";

/** Metadata-only access bridge. accessSecretRead is the one exception: the app refuses it outside YOLO mode. */
function createAccessHandlers(opts = {}) {
  const unavailable = () => ({ ok: false, code: "VAULT_UNAVAILABLE", error: "Abra a Central → Acessos no aplicativo para configurar o cofre seguro." });
  async function invoke(method, input, trustedPaneId) {
    if (typeof opts[method] !== "function") return unavailable();
    try { return await (trustedPaneId ? opts[method](input, trustedPaneId) : opts[method](input)); }
    catch { return { ok: false, code: "VAULT_OPERATION_FAILED", error: "Não foi possível concluir a operação segura de acesso." }; }
  }
  return {
    accessHostList: (input, trustedPaneId) => invoke("accessHostList", input, trustedPaneId),
    accessHostSave: (input, trustedPaneId) => invoke("accessHostSave", input, trustedPaneId),
    accessSecretRead: (input, trustedPaneId) => invoke("accessSecretRead", input, trustedPaneId),
    accessSecretList: (input) => invoke("accessSecretList", input),
    accessSecretCreate: (input) => invoke("accessSecretCreate", input),
    accessSecretCopyLocal: (input, trustedPaneId) => invoke("accessSecretCopyLocal", input, trustedPaneId),
    accessSecretCopyEnv: (input, trustedPaneId) => invoke("accessSecretCopyEnv", input, trustedPaneId),
    accessSecretCopyProtected: (input, trustedPaneId) => invoke("accessSecretCopyProtected", input, trustedPaneId),
    accessSecretCompare: (input, trustedPaneId) => invoke("accessSecretCompare", input, trustedPaneId),
    accessSecretCheckGitlab: (input, trustedPaneId) => invoke("accessSecretCheckGitlab", input, trustedPaneId),
    accessSecretCheckGithub: (input, trustedPaneId) => invoke("accessSecretCheckGithub", input, trustedPaneId),
    accessSecretHttpGet: (input, trustedPaneId) => invoke("accessSecretHttpGet", input, trustedPaneId),
    accessGitlabCiVar: (input, trustedPaneId) => invoke("accessGitlabCiVar", input, trustedPaneId),
    accessSshKeygen: (input, trustedPaneId) => invoke("accessSshKeygen", input, trustedPaneId),
    accessSshOpen: (input, trustedPaneId) => invoke("accessSshOpen", input, trustedPaneId),
    accessSshDownload: (input, trustedPaneId) => invoke("accessSshDownload", input, trustedPaneId),
    accessSshUpload: (input, trustedPaneId) => invoke("accessSshUpload", input, trustedPaneId),
    accessSshTunnelOpen: (input, trustedPaneId) => invoke("accessSshTunnelOpen", input, trustedPaneId),
    accessAwsSsoLogin: (input) => invoke("accessAwsSsoLogin", input),
  };
}

module.exports = { createAccessHandlers };
