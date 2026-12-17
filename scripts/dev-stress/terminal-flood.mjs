#!/usr/bin/env node
/**
 * Gera saída de terminal parecida com a de um CLI de agente: linhas coloridas
 * de log, um spinner redesenhado com \r e blocos de saída de comando. Usado
 * pelo teste de carga do Codebrain em modo dev. Roda até ser encerrado.
 *
 *   STRESS_LINES_PER_SEC  linhas de log por segundo (padrão 60)
 */
const RATE = Number(process.env.STRESS_LINES_PER_SEC) || 60;
const colors = [31, 32, 33, 34, 35, 36, 90];
const spinner = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
let n = 0;

function line() {
  const color = colors[n % colors.length];
  const time = new Date().toISOString().slice(11, 23);
  return `\x1b[90m${time}\x1b[0m \x1b[${color}m[worker-${n % 9}]\x1b[0m job ${n} processado em ${(Math.random() * 300).toFixed(1)} ms · fila=${Math.floor(Math.random() * 500)}`;
}

setInterval(() => {
  for (let i = 0; i < Math.max(1, Math.round(RATE / 20)); i++) {
    process.stdout.write("\r\x1b[2K" + line() + "\r\n");
    n++;
  }
  process.stdout.write(`\x1b[36m${spinner[n % spinner.length]}\x1b[0m pensando… ${n} eventos`);
  if (n % 400 < 3) {
    const block = Array.from({ length: 40 }, (_, k) => `  ${String(k).padStart(3)} │ ${"█".repeat(k % 30)}`).join("\r\n");
    process.stdout.write("\r\x1b[2K" + block + "\r\n");
  }
}, 50);
