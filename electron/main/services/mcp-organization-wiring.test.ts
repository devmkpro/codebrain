import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import ts from "typescript";

describe("desktop MCP organization wiring", () => {
  it("provides all organization methods to the MCP bridge", () => {
    const source = readFileSync("electron/main/services/mcp.ts", "utf8");
    const ast = ts.createSourceFile("mcp.ts", source, ts.ScriptTarget.Latest, true);
    let keys: string[] = [];
    function visit(node: import("typescript").Node) {
      if (ts.isFunctionDeclaration(node) && node.name?.text === "buildMcpBridge") {
        const ret = node.body?.statements.find(ts.isReturnStatement);
        if (ret?.expression && ts.isObjectLiteralExpression(ret.expression)) keys = ret.expression.properties.map((p) => p.name?.getText(ast) ?? "");
      }
      ts.forEachChild(node, visit);
    }
    visit(ast);
    expect(keys).toEqual(expect.arrayContaining(["configurationCatalog", "savedAgentsList", "savedAgentCreate", "savedAgentUpdate", "teamLayoutGet", "teamLayoutMutate", "configureAgentAccess"]));
  });
});
