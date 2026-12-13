import { describe, expect, it } from "vitest";
import { appendScreenTail, describeCliPrompt, detectCliPrompt, menuOptions, detectLoginScreen, isPressEnterPrompt, stripCliNoise } from "./cli-screens";

const CLAUDE_LOGIN = [
  "Claude Code can be used with your Claude subscription or billed based on API usage through your Console account.",
  "",
  "Select login method:",
  "",
  " ❯ 1. Claude account with subscription · Pro, Max, Team, or Enterprise",
  "   2. Anthropic Console account · API usage billing",
  "   3. 3rd-party platform · Amazon Bedrock, Microsoft Foundry, or Vertex AI",
].join("\n");

describe("cli screens", () => {
  it("recognizes the login screens of each CLI", () => {
    expect(detectLoginScreen(CLAUDE_LOGIN)).toBe("select-method");
    expect(detectLoginScreen("Sign in with ChatGPT")).toBe("select-method");
    expect(detectLoginScreen("How would you like to authenticate for this project?")).toBe("select-method");
    expect(detectLoginScreen("Invalid API key · Please run /login")).toBe("invalid-key");
    expect(detectLoginScreen("OAuth token has expired. Please obtain a new token")).toBe("expired");
    expect(detectLoginScreen("Not logged in · Please run /login")).toBe("not-logged-in");
    expect(detectLoginScreen("Implementei o login com OAuth no backend.")).toBeNull();
  });

  it("drops login menus, banners and prompts but keeps the answer", () => {
    expect(stripCliNoise(CLAUDE_LOGIN)).toBe("");
    const reply = [
      "╭──────────────────────────────╮",
      "│ ✻ Welcome to Claude Code!    │",
      "╰──────────────────────────────╯",
      "  /help for help, /status for your current setup",
      "  cwd: C:\\proj",
      "Press Enter to continue…",
      "Pronto: corrigi o teste de datas.",
      "  ⏵⏵ bypass permissions on (shift+tab to cycle)",
    ].join("\n");
    expect(stripCliNoise(reply)).toBe("Pronto: corrigi o teste de datas.");
  });

  it("detects Press Enter and keeps a clean, bounded screen tail", () => {
    expect(isPressEnterPrompt("Security notes:\n 1. Claude can make mistakes\n 2. Due to prompt injection risks, only use it with code you trust\nPress Enter to continue…")).toBe(true);
    expect(isPressEnterPrompt("Pressione o botão")).toBe(false);
    expect(isPressEnterPrompt("✨ Update available! 0.41 -> 0.42\nPress enter to continue")).toBe(false);
    expect(isPressEnterPrompt("Do you trust the files in this folder?\n❯ 1. Yes, proceed\n  2. No, exit\nPress Enter to continue")).toBe(false);
    expect(isPressEnterPrompt("Allow this command? (y/n) Press Enter to continue")).toBe(false);
    const tail = appendScreenTail("", "\x1b[31mvermelho\x1b[0m\r\nlinha");
    expect(tail).toBe("vermelho\nlinha");
    expect(appendScreenTail("x".repeat(5_000), "fim", 100)).toHaveLength(100);
  });

  it("reads Claude Code TUI output drawn with cursor moves", () => {
    const raw = "\x1b[38;2;215;119;87mWelcome\x1b[1Cto\x1b[1CClaude\x1b[1CCode\x1b[m\r\n\x1b[5;3HSelect\x1b[1Clogin\x1b[1Cmethod:\x1b[7;3H\u276f\x1b[1C1.\x1b[1CClaude\x1b[1Caccount\x1b[1Cwith\x1b[1Csubscription";
    const tail = appendScreenTail("", raw);
    expect(tail).toContain("Welcome to Claude Code");
    expect(detectLoginScreen(tail)).toBe("select-method");
    const theme = appendScreenTail("", "Let's\x1b[1Cget\x1b[1Cstarted.\x1b[3;1HChoose\x1b[1Cthe\x1b[1Ctext\x1b[1Cstyle");
    expect(detectCliPrompt(theme)).toBe("theme");
  });

  it("recognizes CLI choice screens that the chat must not answer", () => {
    expect(detectCliPrompt("Do you trust the files in this folder?")).toBe("trust-folder");
    expect(detectCliPrompt("Please review and accept the Terms of Service to continue")).toBe("terms");
    expect(detectCliPrompt("✨ Update available! 0.41.0 -> 0.42.0")).toBe("update");
    expect(detectCliPrompt("Corrigi o bug da tela de login.")).toBeNull();
    expect(stripCliNoise("Update available! Run npm i -g\n1. Update now\n2. Skip")).toBe("");
    const long = `${"Resposta longa do agente. ".repeat(80)}\nMencionei update available no texto.`;
    expect(stripCliNoise(long)).toContain("Mencionei update available");
  });

  it("detects permission and confirm prompts at the end of the screen and describes options", () => {
    expect(detectCliPrompt("Bash(rm -rf dist)\nDo you want to proceed?\n❯ 1. Yes\n  2. No, and tell Claude what to do differently")).toBe("permission");
    expect(detectCliPrompt("Overwrite file? (y/n)")).toBe("confirm");
    expect(detectCliPrompt("Use (y/n) para confirmar." + " texto".repeat(120))).toBeNull();
    const described = describeCliPrompt("Do you trust the files in this folder?\n────────────\n❯ 1. Yes, proceed\n  2. No, exit");
    expect(described.options).toEqual(["Yes, proceed", "No, exit"]);
    expect(described.prompt).toContain("Do you trust the files in this folder?");
    expect(describeCliPrompt("Choose the text style\nDark mode").options).toBeUndefined();
  });

  it("reads boxed menus like Gemini's trust screen and keeps only the last numbered menu", () => {
    const box = [
      " │ Do you trust this folder?                                   │",
      " │ code on your behalf or change the behavior of the CLI.      │",
      " │ ● 1. Trust folder (cli-login)                               │",
      " │   2. Trust parent folder (userData)                         │",
      " │   3. Don't trust                                            │",
      " ╰─────────────────────────────────────────────────────────────╯",
    ].join("\n");
    expect(detectCliPrompt(box)).toBe("trust-folder");
    expect(menuOptions(box)).toEqual({ options: ["Trust folder (cli-login)", "Trust parent folder (userData)", "Don't trust"], cursor: 0 });
    const tips = "Tips for getting started:\n1. Ask coding questions\n2. Be specific\n\nSelect login method:\n  1. Login with Google\n❯ 2. Use Gemini API Key";
    expect(menuOptions(tips)).toEqual({ options: ["Login with Google", "Use Gemini API Key"], cursor: 1 });
  });
});
