import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { copyProtectedFile } from "./protected-env-file";

let root: string;
const input = { name: "SOURCE", localPath: ".env", destination: "TARGET" };
const ports = () => ({
  workspace: () => root,
  approve: vi.fn(async () => true),
  read: () => "fixture-123",
});
beforeEach(() => { root = fs.mkdtempSync(path.resolve(".local-copy-test-")); });
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

it("updates aliases, preserves comments, BOM and CRLF and returns only metadata", async () => {
  const file = path.join(root, ".env");
  fs.writeFileSync(file, '\uFEFFexport TARGET="a#b" # keep\r\nOTHER=1\r\nTARGET=old');
  const p = ports();
  expect(await copyProtectedFile(input, p)).toEqual({ created: false, format: "env" });
  expect(p.approve).toHaveBeenCalledWith(fs.realpathSync(file), "TARGET", true, false);
  expect(fs.readFileSync(file, "utf8")).toBe("\uFEFFexport TARGET=fixture-123 # keep\r\nOTHER=1\r\nTARGET=fixture-123");
  expect(fs.readdirSync(root)).toEqual([".env"]);
});
it("creates and appends once", async () => {
  await copyProtectedFile({ name: "FIRST", localPath: ".env" }, ports());
  await copyProtectedFile(input, ports());
  await copyProtectedFile(input, ports());
  expect(fs.readFileSync(path.join(root, ".env"), "utf8")).toBe("FIRST=fixture-123\nTARGET=fixture-123\n");
});
it("writes a dedicated raw file verbatim", async () => {
  const file = path.join(root, "key.txt");
  fs.writeFileSync(file, "old");
  await copyProtectedFile({ name: "SOURCE", localPath: file, format: "raw" }, { ...ports(), read: () => "test\nfixture" });
  expect(fs.readFileSync(file, "utf8")).toBe("test\nfixture");
});
it("accepts an absolute destination in another project only after approval", async () => {
  const workspace = fs.mkdirSync(path.join(root, "source"), { recursive: true })!;
  const file = path.join(root, ".env.finder");
  const approve = vi.fn(async () => false);
  const p = { ...ports(), workspace: () => workspace, approve };
  await expect(copyProtectedFile({ ...input, localPath: file }, p)).rejects.toMatchObject({ code: "APPROVAL_DENIED" });
  expect(fs.existsSync(file)).toBe(false);
  expect(approve).toHaveBeenCalledWith(file, "TARGET", false, true);
  approve.mockResolvedValueOnce(true);
  expect(await copyProtectedFile({ ...input, localPath: file }, p)).toEqual({ created: true, format: "env" });
  expect(fs.readFileSync(file, "utf8")).toBe("TARGET=fixture-123\n");
});
it("supports an absolute raw destination without a workspace and refuses linked folders", async () => {
  const file = path.join(root, "key.txt");
  const p = { ...ports(), workspace: () => undefined };
  await copyProtectedFile({ name: "SOURCE", localPath: file, format: "raw" }, p);
  expect(p.approve).toHaveBeenCalledWith(file, undefined, false, true);
  p.approve.mockClear();
  const alias = path.join(root, "linked");
  fs.symlinkSync(root, alias, process.platform === "win32" ? "junction" : "dir");
  await expect(copyProtectedFile({ ...input, localPath: path.join(alias, ".env") }, p)).rejects.toMatchObject({ code: "INVALID_REQUEST" });
  expect(p.approve).not.toHaveBeenCalled();
});
it("does not write after cancellation or rotation", async () => {
  await expect(copyProtectedFile(input, { ...ports(), approve: async () => false })).rejects.toMatchObject({ code: "APPROVAL_DENIED" });
  await expect(copyProtectedFile(input, { ...ports(), read: vi.fn().mockReturnValueOnce("one").mockReturnValue("two") })).rejects.toMatchObject({ code: "ACCESS_CHANGED" });
  expect(fs.readdirSync(root)).toEqual([]);
});
it("refuses changed files and hard links", async () => {
  const file = path.join(root, ".env");
  await expect(copyProtectedFile(input, { ...ports(), approve: async () => {
    fs.writeFileSync(file, "concurrent");
    return true;
  } })).rejects.toMatchObject({ code: "ACCESS_CHANGED" });
  fs.linkSync(file, path.join(root, "link"));
  await expect(copyProtectedFile(input, ports())).rejects.toMatchObject({ code: "INVALID_REQUEST" });
  expect(fs.readFileSync(file, "utf8")).toBe("concurrent");
});
it("rejects multiline env injection and raw .env replacement", async () => {
  await expect(copyProtectedFile(input, { ...ports(), read: () => "x\nOTHER=x" })).rejects.toMatchObject({ code: "SECRET_FORMAT_UNSUPPORTED" });
  await expect(copyProtectedFile({ name: "SOURCE", localPath: ".env", format: "raw" }, ports())).rejects.toMatchObject({ code: "INVALID_REQUEST" });
});
it.each(["../escape", ".env:stream", "NUL", "file\nname"])("blocks unsafe path %s before approval", async localPath => {
  const p = ports();
  await expect(copyProtectedFile({ ...input, localPath }, p)).rejects.toMatchObject({ code: "INVALID_REQUEST" });
  expect(p.approve).not.toHaveBeenCalled();
});
