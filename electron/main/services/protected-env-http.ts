import { lookup } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import { AccessVaultError } from "./access-vault";

const AUTH_HEADERS = ["bearer", "x-api-key", "api-key", "private-token"] as const;
type AuthHeader = typeof AUTH_HEADERS[number];
export interface ProtectedHttpInput {
  name: string;
  url: string;
  auth?: AuthHeader;
  /** Cabeçalho próprio da API (ex.: X-Enterprise-Token); recebe o valor puro. */
  header?: string;
}

const HEADER_NAME = /^[A-Za-z][A-Za-z0-9-]{1,63}$/;
// Cabeçalhos que mudam o transporte ou o destino nunca levam a credencial.
const RESERVED_HEADERS = new Set(["host", "connection", "content-length", "transfer-encoding", "te", "trailer", "upgrade", "expect", "keep-alive", "proxy-authorization", "proxy-connection", "cookie"]);

export function customHeaderName(value: unknown): string | null {
  if (typeof value !== "string" || !HEADER_NAME.test(value)) return null;
  const name = value.toLowerCase();
  return RESERVED_HEADERS.has(name) || name.startsWith("sec-") || name.startsWith("proxy-") ? null : name;
}

const MAX_RESPONSE_BYTES = 128 * 1024;
const MAX_REQUEST_MS = 15_000;
const blocked = new BlockList();
for (const [prefix, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) blocked.addSubnet(prefix, bits);

export function isPublicApiAddress(address: string): boolean {
  return isIP(address) === 4 && !blocked.check(address);
}

function publicLookup(hostname: string, _options: unknown, callback: (error: NodeJS.ErrnoException | null, address: string, family: number) => void) {
  lookup(hostname, { family: 4, all: true }, (error, addresses) => {
    if (error || !addresses.length || addresses.some(({ address }) => !isPublicApiAddress(address))) {
      callback(Object.assign(new Error("Public API address unavailable"), { code: "API_ADDRESS_UNAVAILABLE" }), "", 4);
    } else {
      callback(null, addresses[0].address, 4);
    }
  });
}

interface HttpResponse { status: number; body?: string }

function getApiResponse(url: URL, header: string, credential: string): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new AccessVaultError("API_UNAVAILABLE", "A API não respondeu em HTTPS ou não possui endereço público disponível."));
    const req = request(url, {
      method: "GET", agent: false, family: 4, lookup: publicLookup, rejectUnauthorized: true,
      headers: { accept: "application/json, text/plain", "user-agent": "Codebrain", [header]: credential },
    }, (response) => {
      const status = response.statusCode ?? 0;
      if (status < 200 || status >= 300) {
        resolve({ status });
        response.destroy();
        return;
      }
      const type = response.headers["content-type"]?.split(";")[0].trim().toLowerCase();
      if (status !== 204 && type !== "application/json" && !type?.endsWith("+json") && type !== "text/plain") {
        reject(new AccessVaultError("API_RESPONSE_TYPE", "A ferramenta aceita respostas JSON ou texto simples."));
        response.destroy();
        return;
      }
      let size = 0;
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_RESPONSE_BYTES) {
          reject(new AccessVaultError("API_RESPONSE_TOO_LARGE", "A resposta excedeu 128 KiB. Use filtros ou paginação."));
          response.destroy();
        } else chunks.push(chunk);
      });
      response.on("end", () => resolve({ status, body: Buffer.concat(chunks).toString("utf8") }));
      response.on("error", fail);
      response.on("aborted", fail);
    });
    const timeout = setTimeout(() => { fail(); req.destroy(); }, MAX_REQUEST_MS);
    req.once("close", () => clearTimeout(timeout));
    req.on("error", fail);
    req.end();
  });
}

function protectedValue(env: Record<string, string>, name: string): string {
  const value = Object.hasOwn(env, name) ? env[name] : "";
  if (!/^[\x21-\x7e]{1,4096}$/.test(value)) {
    throw new AccessVaultError("API_SECRET_UNAVAILABLE", "Variável protegida inexistente ou incompatível com um cabeçalho HTTP.");
  }
  return value;
}

function hideCredential(text: string, secret: string): string {
  const variants = new Set([secret, JSON.stringify(secret).slice(1, -1), encodeURIComponent(secret), Buffer.from(secret).toString("base64")]);
  for (const variant of variants) text = text.replaceAll(variant, "[protegido]");
  return text;
}

function parseEndpoint(url: string): URL | null {
  if (typeof url !== "string" || url.length > 1400 || /[\s\\\x00-\x1f\x7f]/.test(url)) return null;
  try { return new URL(url); }
  catch { return null; }
}

export async function useProtectedHttp(input: ProtectedHttpInput, ports: {
  read(): Record<string, string>;
  approve(destination: string, header: string): Promise<boolean>;
  authorized?(): void;
  mask(text: string): Promise<string>;
  get?: typeof getApiResponse;
}) {
  const { name, url, auth = "bearer" } = input;
  const custom = input.header === undefined ? null : customHeaderName(input.header);
  if (input.header !== undefined && (!custom || input.auth !== undefined)) {
    throw new AccessVaultError("API_INVALID_HEADER", "Use header com um nome de cabeçalho simples (ex.: X-Enterprise-Token), sem auth junto. Host, Cookie, Proxy-* e cabeçalhos de transporte não são aceitos.");
  }
  const endpoint = parseEndpoint(url);
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name) || !AUTH_HEADERS.includes(auth) ||
      !endpoint || endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.port ||
      endpoint.hash || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/i.test(endpoint.hostname)) {
    throw new AccessVaultError("API_INVALID_REQUEST", "Use o nome da variável e uma URL HTTPS pública sem credenciais, porta personalizada ou fragmento.");
  }
  const token = protectedValue(ports.read(), name);
  if (hideCredential(endpoint.href, token) !== endpoint.href) {
    throw new AccessVaultError("API_INVALID_REQUEST", "Use a credencial apenas no cabeçalho gerenciado pelo Codebrain.");
  }
  const header = custom ?? (auth === "bearer" ? "authorization" : auth);
  if (!await ports.approve(endpoint.href, header)) throw new AccessVaultError("APPROVAL_DENIED", "Consulta não autorizada.");
  if (protectedValue(ports.read(), name) !== token) {
    throw new AccessVaultError("CONFIG_CHANGED", "A variável mudou durante a aprovação. Solicite a consulta novamente.");
  }
  ports.authorized?.();
  const response = await (ports.get ?? getApiResponse)(endpoint, header, !custom && auth === "bearer" ? `Bearer ${token}` : token);
  if (response.body === undefined) return { status: response.status };
  let text = response.body;
  try { text = JSON.stringify(JSON.parse(text)); } catch { /* Keep text/plain responses. */ }
  return { status: response.status, body: await ports.mask(hideCredential(text, token)) };
}
