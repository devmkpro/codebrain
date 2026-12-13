/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { Puzzle } from "lucide-react";
import { useT } from "@/i18n";
import { useAgentsStore } from "../../stores/agents-store";

/* Menu do composer: "/" lista as habilidades do agente e "@" os agentes
   abertos, com as classes `mention-picker` do ComposerEditor do OpenBot. O
   composer do Codebrain é um textarea, então a escolha vira texto. */

export interface PickerAgent {
  id: string;
  name: string;
  description?: string;
  avatar: React.ReactNode;
}

interface PickerOption {
  id: string;
  name: string;
  description?: string;
  icon: React.ReactNode;
  insert: string;
}

export interface PickerQuery {
  trigger: "/" | "@";
  query: string;
  start: number;
  end: number;
}

/** O gatilho antes do cursor: "/" só no começo da mensagem; "@" depois de um espaço. */
export function pickerQuery(value: string, caret: number): PickerQuery | null {
  const before = value.slice(0, caret);
  const skill = /^\/([\w:.-]*)$/.exec(before);
  if (skill) return { trigger: "/", query: skill[1], start: 0, end: caret };
  const agent = /(^|\s)@([^\s@\\/:]*)$/.exec(before);
  return agent ? { trigger: "@", query: agent[2], start: caret - agent[2].length - 1, end: caret } : null;
}

/** Claude lê "/habilidade"; nos outros, o pedido vai por extenso. */
export function skillInvocation(cli: string | undefined, skill: string, sentence: string): string {
  if (cli === "claude" || cli === "openclaude") return `/${skill} `;
  return cli === "codex" ? `$${skill} ` : `${sentence} `;
}

function rank(query: string, ...texts: (string | undefined)[]): number {
  if (!query) return 0;
  const wanted = query.toLocaleLowerCase();
  const found = texts.map((text) => text?.toLocaleLowerCase().indexOf(wanted) ?? -1);
  if (found[0] === 0) return 0;
  return found[0] > 0 ? 1 : found.slice(1).some((at) => at >= 0) ? 2 : -1;
}

function byRank<T>(items: readonly T[], score: (item: T) => number): T[] {
  return items.map((item) => ({ item, score: score(item) })).filter((entry) => entry.score >= 0).sort((a, b) => a.score - b.score).map((entry) => entry.item);
}

export interface ComposerPickerControl {
  open: boolean;
  /** Devolve true quando a tecla foi do menu. */
  onKeyDown: (event: React.KeyboardEvent) => boolean;
  node: React.ReactNode;
  inputProps: { "aria-expanded"?: boolean; "aria-controls"?: string; "aria-activedescendant"?: string };
}

export function useComposerPicker({ query, cli, agents, onPick, onClose }: {
  query: PickerQuery | null;
  cli?: string;
  agents: readonly PickerAgent[];
  onPick: (query: PickerQuery, insert: string) => void;
  onClose: () => void;
}): ComposerPickerControl {
  const t = useT();
  const skills = useAgentsStore((state) => state.skills);
  const loadSkills = useAgentsStore((state) => state.loadSkills);
  const [active, setActive] = React.useState(0);
  const listId = React.useId();
  const list = React.useRef<HTMLDivElement>(null);
  const trigger = query?.trigger;
  React.useEffect(() => {
    if (trigger === "/") void loadSkills();
  }, [trigger, loadSkills]);
  React.useEffect(() => setActive(0), [trigger, query?.query]);

  const options = React.useMemo<PickerOption[]>(() => {
    if (!query) return [];
    if (query.trigger === "/") {
      return byRank(skills ?? [], (skill) => Math.max(rank(query.query, skill.id), rank(query.query, skill.name))).map((skill) => ({
        id: skill.id,
        name: skill.name,
        description: skill.description,
        icon: <span className="mention-picker-skill-icon" aria-hidden><Puzzle /></span>,
        insert: skillInvocation(cli, skill.id, t("composer.picker.useSkill", { name: skill.id })),
      }));
    }
    return byRank(agents, (agent) => rank(query.query, agent.name, agent.description)).map((agent) => ({
      id: agent.id, name: agent.name, description: agent.description, icon: agent.avatar, insert: `@${agent.name} `,
    }));
  }, [agents, cli, query, skills, t]);

  const emptySkills = trigger === "/" && skills !== null && options.length === 0;
  const open = Boolean(query) && (options.length > 0 || (emptySkills && !query!.query));
  const optionId = (index: number) => `${listId}-${index}`;
  React.useEffect(() => {
    if (open) list.current?.children[active]?.scrollIntoView?.({ block: "nearest" });
  }, [active, open]);

  const choose = (index: number) => {
    const option = options[index];
    if (query && option) onPick(query, option.insert);
  };

  return {
    open,
    inputProps: open && options.length ? { "aria-expanded": true, "aria-controls": listId, "aria-activedescendant": optionId(active) } : {},
    onKeyDown: (event) => {
      if (!open) return false;
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
        return true;
      }
      if (!options.length) return false;
      if (event.key === "ArrowDown") setActive((index) => (index + 1) % options.length);
      else if (event.key === "ArrowUp") setActive((index) => (index - 1 + options.length) % options.length);
      else if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") choose(active);
      else return false;
      return true;
    },
    node: open ? (
      <div className="mention-picker" style={{ "--mention-picker-rows": Math.max(1, options.length), "--mention-picker-sections": 0 } as React.CSSProperties}>
        {options.length === 0 ? (
          <p className="mention-picker-status" role="status">{t("composer.picker.noSkills")}</p>
        ) : (
          <div ref={list} id={listId} className="mention-picker-list" role="listbox" aria-label={t(trigger === "/" ? "composer.picker.skillLabel" : "composer.picker.mentionLabel")}>
            {options.map((option, index) => (
              <button
                key={option.id}
                id={optionId(index)}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={index === active}
                className={`mention-picker-option cb-mention-option${index === active ? " mention-picker-option-active" : ""}`}
                onPointerMove={() => setActive(index)}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => choose(index)}
              >
                {option.icon}
                <strong>{option.name}</strong>
                {option.description && <span className="mention-picker-description">{option.description}</span>}
              </button>
            ))}
          </div>
        )}
      </div>
    ) : null,
  };
}
