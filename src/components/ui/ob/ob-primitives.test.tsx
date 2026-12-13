import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActionMenu } from "./ActionMenu";
import { Avatar, avatarInitials } from "./Avatar";
import { Badge } from "./Badge";
import { Button } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog";
import { Dialog } from "./Dialog";
import { IconButton } from "./IconButton";
import { ScrollArea } from "./ScrollArea";
import { Select } from "./Select";
import { SettingsPanel, SettingsRow } from "./SettingsPanel";
import { SlidingTabs, SlidingTabsContent, SlidingTabsContentSlot } from "./SlidingTabs";
import { Switch, SwitchField } from "./Switch";
import { Field, Input, TextField } from "./TextField";
import { Toaster, ToastProvider, useToast } from "./Toast";
import { Tooltip } from "./Tooltip";

/* Um teste de renderização por primitiva. O que ele prova: a marcação e as
   classes `.ui-*` que o CSS portado do OpenBot desenha continuam as mesmas, e
   a interação básica (clicar, escolher, alternar) chega ao callback. */

afterEach(cleanup);

describe("Button", () => {
  it("usa as classes de variante e tamanho do OpenBot", () => {
    render(<Button variant="destructive" size="sm">Excluir</Button>);
    const button = screen.getByRole("button", { name: "Excluir" });
    expect(button.className).toContain("ui-button");
    expect(button.className).toContain("ui-button-variant-destructive");
    expect(button.className).toContain("ui-button-size-sm");
    expect(button.dataset.slot).toBe("button");
  });

  it("carregando, mostra o spinner e não dispara o clique", () => {
    const onClick = vi.fn();
    render(<Button loading loadingLabel="Salvando" onClick={onClick}>Salvar</Button>);
    const button = screen.getByRole("button", { name: /Salvando/ });
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.querySelector(".ui-spinner")).not.toBeNull();
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe("IconButton", () => {
  it("exige nome acessível e marca o botão como de ícone", () => {
    render(
      <IconButton label="Fechar" hideTooltip>
        <span aria-hidden="true">x</span>
      </IconButton>,
    );
    const button = screen.getByRole("button", { name: "Fechar" });
    expect(button.className).toContain("ui-icon-button");
    expect(button.className).toContain("ui-button-size-icon-sm");
  });
});

describe("Tooltip", () => {
  it("mostra o conteúdo no foco e esconde no blur", async () => {
    render(
      <Tooltip content="Roda a missão" openDelay={0} closeDelay={0}>
        <button type="button">Rodar</button>
      </Tooltip>,
    );
    const trigger = screen.getByRole("button", { name: "Rodar" });
    fireEvent.focus(trigger);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.className).toContain("ui-tooltip");
    expect(tooltip.dataset.placement).toBe("top");
    expect(trigger.getAttribute("aria-describedby")).toBe(tooltip.id);
    fireEvent.blur(trigger);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });
});

describe("Dialog", () => {
  it("renderiza a superfície do OpenBot e fecha no Escape", () => {
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose} label="Preferências">
        <p>Conteúdo</p>
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog", { name: "Preferências" });
    expect(dialog.className).toContain("ui-dialog-content");
    expect(dialog.parentElement?.className).toContain("ui-dialog-overlay");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("fechado, não renderiza nada", () => {
    render(
      <Dialog open={false} onClose={() => {}} label="Preferências">
        <p>Conteúdo</p>
      </Dialog>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("ConfirmDialog", () => {
  it("pergunta com tom destrutivo e confirma", () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        open
        onCancel={() => {}}
        onConfirm={onConfirm}
        title="Apagar o pane?"
        description="O terminal é encerrado."
        confirmLabel="Apagar"
      />,
    );
    const dialog = screen.getByRole("alertdialog", { name: "Apagar o pane?" });
    expect(dialog.className).toContain("ui-confirm-dialog");
    expect(dialog.dataset.tone).toBe("destructive");
    expect(dialog.querySelector(".ui-confirm-dialog-description")?.textContent).toBe("O terminal é encerrado.");
    fireEvent.click(screen.getByRole("button", { name: "Apagar" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe("Switch", () => {
  it("alterna e expõe o estado no data-checked", () => {
    const onCheckedChange = vi.fn();
    const { container } = render(<Switch aria-label="Som" onCheckedChange={onCheckedChange} />);
    const root = container.querySelector(".ui-switch") as HTMLElement;
    expect(root.dataset.checked).toBeUndefined();
    fireEvent.click(screen.getByRole("switch", { name: "Som" }));
    expect(onCheckedChange).toHaveBeenCalledWith(true);
    expect((container.querySelector(".ui-switch") as HTMLElement).dataset.checked).toBe("");
  });

  it("no campo, o rótulo aponta para o controle", () => {
    render(<SwitchField label="Notificar" description="Avisa quando terminar" />);
    const input = screen.getByRole("switch", { name: "Notificar" });
    expect(input.className).toBe("ui-switch-input");
    expect(screen.getByText("Avisa quando terminar").className).toBe("ui-switch-description");
  });
});

describe("Select", () => {
  it("abre a listbox e devolve a opção escolhida", () => {
    const onChange = vi.fn();
    render(
      <Select
        aria-label="Provedor"
        value="claude"
        onChange={onChange}
        options={[
          { value: "claude", label: "Claude" },
          { value: "codex", label: "Codex" },
        ]}
      />,
    );
    const trigger = screen.getByRole("button", { name: "Provedor" });
    expect(trigger.className).toContain("ui-select-trigger");
    fireEvent.click(trigger);
    const listbox = screen.getByRole("listbox", { name: "Provedor" });
    expect(listbox.className).toBe("ui-select-listbox");
    const options = screen.getAllByRole("option");
    expect(options[0]?.getAttribute("aria-selected")).toBe("true");
    fireEvent.click(options[1] as HTMLElement);
    expect(onChange).toHaveBeenCalledWith("codex");
  });

  it("opção desligada mostra o motivo e não pode ser escolhida", () => {
    const onChange = vi.fn();
    render(
      <Select
        aria-label="CLI"
        value={null}
        onChange={onChange}
        options={[{ value: "kiro", label: "Kiro", disabled: true, reason: "Não instalado" }]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "CLI" }));
    const option = screen.getByRole("option", { name: /Kiro/ });
    expect(option.textContent).toContain("Não instalado");
    expect(option.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(option);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("TextField", () => {
  it("campo de uma linha nasce sem corretor; texto longo mantém o do navegador", () => {
    render(
      <>
        <Input aria-label="Caminho" />
        <Input aria-label="Frase" spellCheck />
      </>,
    );
    expect(screen.getByLabelText("Caminho").getAttribute("spellcheck")).toBe("false");
    expect(screen.getByLabelText("Frase").getAttribute("spellcheck")).toBe("true");
  });

  it("liga rótulo, descrição e erro ao input", () => {
    render(<TextField label="Nome" description="Como aparece na lista" input={{ defaultValue: "pane-1" }} />);
    const input = screen.getByLabelText(/Nome/);
    expect(input.className).toBe("ui-input");
    expect(input.getAttribute("aria-describedby")).toBe(screen.getByText("Como aparece na lista").id);
  });

  it("com erro, marca o campo como inválido", () => {
    const { container } = render(
      <Field label="Caminho" error="Pasta não encontrada">
        <Input />
      </Field>,
    );
    expect((container.querySelector(".ui-field") as HTMLElement).dataset.invalid).toBe("");
    expect(screen.getByLabelText("Caminho").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").className).toBe("ui-field-error");
  });
});

describe("SlidingTabs", () => {
  it("marca a aba ativa e troca no clique", () => {
    const onChange = vi.fn();
    const { container } = render(
      <SlidingTabs
        label="Seções"
        value="missoes"
        onChange={onChange}
        items={[
          { value: "missoes", label: "Missões" },
          { value: "panes", label: "Panes" },
        ]}
      >
        <SlidingTabsContentSlot>
          <SlidingTabsContent value="missoes" active="missoes">
            lista
          </SlidingTabsContent>
        </SlidingTabsContentSlot>
      </SlidingTabs>,
    );
    expect((container.querySelector(".ui-sliding-tabs") as HTMLElement).getAttribute("role")).toBe("tablist");
    expect(container.querySelector(".ui-sliding-tabs-pill")).not.toBeNull();
    expect(screen.getByRole("tab", { name: "Missões" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tabpanel").dataset.selected).toBe("");
    fireEvent.click(screen.getByRole("tab", { name: "Panes" }));
    expect(onChange).toHaveBeenCalledWith("panes");
  });
});

describe("Badge", () => {
  it("usa o prefixo z-badge do OpenBot", () => {
    render(<Badge variant="success-light" role="status">rodando</Badge>);
    const badge = screen.getByRole("status");
    expect(badge.className).toBe("z-badge z-badge-variant-success-light");
    expect(badge.dataset.variant).toBe("success-light");
  });
});

describe("Avatar", () => {
  it("cai nas iniciais quando não há imagem", () => {
    render(<Avatar name="Maria Silva" />);
    expect(screen.getByTitle("Maria Silva").textContent).toBe("MS");
    expect(avatarInitials({ email: "ana@example.com" })).toBe("AN");
  });
});

describe("ActionMenu", () => {
  it("abre o menu e chama a ação escolhida", () => {
    const onSelect = vi.fn();
    render(
      <ActionMenu
        label="Ações do pane"
        trigger={<Button>Ações</Button>}
        items={[
          { id: "run", label: "Rodar", onSelect },
          { id: "kill", label: "Encerrar", danger: true },
        ]}
      />,
    );
    const trigger = screen.getByRole("button", { name: "Ações" });
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    fireEvent.click(trigger);
    const menu = screen.getByRole("menu", { name: "Ações do pane" });
    expect(menu.className).toContain("ui-action-menu");
    expect(screen.getByRole("menuitem", { name: "Encerrar" }).className).toContain("ui-action-menu-danger");
    fireEvent.click(screen.getByRole("menuitem", { name: "Rodar" }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("ScrollArea", () => {
  it("renderiza a viewport e as duas bordas", () => {
    const { container } = render(
      <ScrollArea label="Histórico">
        <p>linha</p>
      </ScrollArea>,
    );
    expect((container.querySelector(".scroll-edges") as HTMLElement).dataset.axis).toBe("y");
    expect(screen.getByLabelText("Histórico").className).toBe("scroll-edges-view");
    expect(container.querySelectorAll(".scroll-edges-edge")).toHaveLength(2);
  });
});

describe("SettingsPanel", () => {
  it("monta cabeçalho, conteúdo e linha navegável", () => {
    const onClick = vi.fn();
    const { container } = render(
      <SettingsPanel title="Preferências" onClose={() => {}}>
        <SettingsRow label="Tema" value="Escuro" onClick={onClick} />
      </SettingsPanel>,
    );
    expect(container.querySelector(".settings-panel-header h2")?.textContent).toBe("Preferências");
    expect(container.querySelector(".settings-panel-content")).not.toBeNull();
    const row = screen.getByRole("button", { name: /Tema/ });
    expect(row.className).toBe("settings-link");
    fireEvent.click(row);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe("Toast", () => {
  it("empilha o toast pedido pelo hook", async () => {
    function Trigger(): React.ReactElement {
      const { toast } = useToast();
      return (
        <Button onClick={() => toast({ title: "Pane encerrado", type: "success" })}>Avisar</Button>
      );
    }
    const { container } = render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Avisar" }));
    const toast = await screen.findByText("Pane encerrado");
    expect(toast.getAttribute("data-title")).toBe("");
    expect((container.querySelector("[data-sonner-toast]") as HTMLElement).dataset.type).toBe("success");
    expect(container.querySelector(".ui-toaster")?.className).toContain("ui-toaster-closeable");
  });

  it("a pilha isolada fecha pelo botão", () => {
    const onDismiss = vi.fn();
    render(<Toaster entries={[{ id: "t1", title: "Erro ao salvar", type: "error" }]} onDismiss={onDismiss} />);
    expect(screen.getByRole("alert")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    expect(onDismiss).toHaveBeenCalledWith("t1");
  });
});
