/** Instalação de atualização em andamento: nada novo pode abrir até o app fechar. */
let installing = false;

export function setUpdateInstalling(value: boolean): void { installing = value; }
export function isUpdateInstalling(): boolean { return installing; }
