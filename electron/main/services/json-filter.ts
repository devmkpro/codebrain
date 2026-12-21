/** Recorte de um JSON grande antes de entregá-lo ao agente. */

const OPERATORS = ["eq", "ne", "contains", "gt", "gte", "lt", "lte", "exists"] as const;
type Operator = typeof OPERATORS[number];
type Scalar = string | number | boolean | null;

export interface JsonCondition { field: string; op?: Operator; value?: Scalar }
export interface JsonFilter {
  /** Caminho com pontos. `*` percorre uma lista ou os valores de um objeto. */
  path?: string;
  /** Todas precisam valer. */
  where?: JsonCondition[];
  /** Caminhos que ficam em cada item. */
  fields?: string[];
  limit?: number;
  offset?: number;
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const isPath = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 300 && !value.split(".").includes("");
const isScalar = (value: unknown) => value === null || ["string", "number", "boolean"].includes(typeof value);
const isCount = (value: unknown, min: number, max: number) => value === undefined || (Number.isInteger(value) && Number(value) >= min && Number(value) <= max);

/** Motivo da recusa, ou null quando o filtro é válido. */
export function jsonFilterError(filter: unknown): string | null {
  if (!isObject(filter)) return "filter precisa ser um objeto.";
  if (filter.path !== undefined && !isPath(filter.path)) return "path inválido. Exemplo: data.items ou data.ativos.*";
  if (filter.fields !== undefined && (!Array.isArray(filter.fields) || !filter.fields.length || filter.fields.length > 40 || !filter.fields.every(isPath))) return "fields precisa ter de 1 a 40 caminhos.";
  if (filter.where !== undefined && (!Array.isArray(filter.where) || filter.where.length > 20 || !filter.where.every((item) =>
    isObject(item) && isPath(item.field) && (item.op === undefined || OPERATORS.includes(item.op as Operator)) &&
    (item.op === "exists" || (item.value !== undefined && isScalar(item.value)))))) return `where aceita até 20 condições { field, op, value }. op: ${OPERATORS.join(", ")}.`;
  if (!isCount(filter.limit, 1, 10_000) || !isCount(filter.offset, 0, 1_000_000)) return "limit vai de 1 a 10000 e offset começa em 0.";
  return null;
}

function child(value: unknown, key: string): unknown {
  if (Array.isArray(value)) return /^\d+$/.test(key) ? value[Number(key)] : undefined;
  return isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined;
}

function children(value: unknown): Array<[string | null, unknown]> {
  if (Array.isArray(value)) return value.map((item) => [null, item]);
  return isObject(value) ? Object.entries(value) : [];
}

interface Row { keys: string[]; value: unknown }

function walk(root: unknown, segments: readonly string[]): Row[] {
  let rows: Row[] = [{ keys: [], value: root }];
  for (const segment of segments) {
    rows = rows.flatMap((row) => segment === "*"
      ? children(row.value).map(([key, value]) => ({ keys: key === null ? row.keys : [...row.keys, key], value }))
      : (({ keys, value }) => value === undefined ? [] : [{ keys, value }])({ keys: row.keys, value: child(row.value, segment) }));
  }
  return rows;
}

function matches(row: Row, { field, op = "eq", value: expected }: JsonCondition): boolean {
  const found = field === "$key" ? row.keys : walk(row.value, field.split(".")).map((item) => item.value);
  if (op === "exists") return found.some((value) => value !== null) !== (expected === false);
  if (op === "ne") return found.every((value) => value !== expected);
  return found.some((value) => {
    if (op === "eq") return value === expected;
    if (op === "contains") return Array.isArray(value) ? value.includes(expected) : typeof value === "string" && value.toLowerCase().includes(String(expected).toLowerCase());
    if (typeof value !== typeof expected || (typeof value !== "number" && typeof value !== "string")) return false;
    const [left, right] = [value, expected as typeof value];
    return op === "gt" ? left > right : op === "gte" ? left >= right : op === "lt" ? left < right : left <= right;
  });
}

function pick(row: Row, fields: readonly string[] | undefined): unknown {
  const key = row.keys.length ? { $key: row.keys.join(".") } : {};
  if (!fields) return row.keys.length ? (isObject(row.value) ? { ...key, ...row.value } : { ...key, value: row.value }) : row.value;
  return {
    ...key,
    ...Object.fromEntries(fields.filter((field) => field !== "$key").map((field) => {
      const found = walk(row.value, field.split(".")).map((item) => item.value);
      return [field, field.split(".").includes("*") ? found : found[0] ?? null];
    })),
  };
}

export function filterJson(root: unknown, filter: JsonFilter): { found: number; matched: number; items: unknown[] } {
  let rows = walk(root, filter.path ? filter.path.split(".") : []);
  // Uma lista no fim do caminho já é o conjunto de itens.
  if (rows.length === 1 && Array.isArray(rows[0].value)) rows = rows[0].value.map((value) => ({ keys: rows[0].keys, value }));
  const kept = rows.filter((row) => (filter.where ?? []).every((condition) => matches(row, condition)));
  const offset = filter.offset ?? 0;
  return {
    found: rows.length, matched: kept.length,
    items: kept.slice(offset, filter.limit === undefined ? undefined : offset + filter.limit).map((row) => pick(row, filter.fields)),
  };
}

function shape(value: unknown, depth: number): unknown {
  if (Array.isArray(value)) return { $list: value.length, ...(value.length && depth > 0 ? { "*": shape(value[0], depth - 1) } : {}) };
  if (!isObject(value)) return value === null ? "null" : typeof value;
  const entries = Object.entries(value);
  if (depth <= 0) return { $keys: entries.length };
  // Muitas chaves com objetos dentro: é um mapa por id, não um registro.
  if (entries.length > 12 && entries.every(([, item]) => typeof item === "object" && item !== null)) {
    return { $keys: entries.length, $sample: entries.slice(0, 5).map(([key]) => key.slice(0, 80)), "*": shape(entries[0][1], depth - 1) };
  }
  return Object.fromEntries([
    ...entries.slice(0, 60).map(([key, item]) => [key.slice(0, 120), shape(item, depth - 1)]),
    ...(entries.length > 60 ? [["$more", entries.length - 60]] : []),
  ]);
}

/** Só nomes e tipos, para o agente montar o filtro sem ver os dados todos. */
export function jsonOutline(value: unknown, maxChars = 12_000): unknown {
  for (let depth = 9; depth > 0; depth -= 1) {
    const outline = shape(value, depth);
    if (JSON.stringify(outline).length <= maxChars) return outline;
  }
  return shape(value, 0);
}
