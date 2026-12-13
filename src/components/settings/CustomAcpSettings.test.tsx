import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CustomAcpSettings } from './CustomAcpSettings';

vi.mock('../cli-login/use-cli-login', () => { const refresh = vi.fn(); return { useCliLogin: () => ({ statusFor: () => undefined, refresh }) }; });
vi.mock('../cli-login/LoginIndicator', () => ({ LoginIndicator: () => null }));
const save = vi.fn();
beforeEach(() => {
  save.mockReset().mockResolvedValue({ ok: false, error: 'handshake' });
  (window as any).codeBrainApp = { customAcp: { list: async () => [{ id: 'kiro', name: 'Kiro CLI', command: 'C:/a/kiro.exe', args: ['acp'] }], detectKiro: async () => null, save } };
});
afterEach(() => { cleanup(); delete (window as any).codeBrainApp; });

it('abre o diálogo ACP e preserva os dados se a verificação falhar', async () => {
  render(<CustomAcpSettings />);
  expect(await screen.findByText('Kiro CLI')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
  const dialog = screen.getByRole('dialog');
  expect(dialog.className).toContain('custom-provider-dialog');
  expect(dialog.parentElement?.className).toContain('cb-provider-dialog-overlay');
  expect((within(dialog).getByLabelText(/Executável/) as HTMLInputElement).value).toBe('C:/a/kiro.exe');
  fireEvent.click(within(dialog).getByRole('button', { name: /Verificar e salvar/ }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  expect(await within(dialog).findByRole('alert')).toBeTruthy();
  expect((within(dialog).getByLabelText(/Nome/) as HTMLInputElement).value).toBe('Kiro CLI');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});
