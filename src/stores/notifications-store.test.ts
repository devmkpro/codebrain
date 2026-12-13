import { afterEach, expect, it, vi } from "vitest";
import { useNotificationsStore } from "./notifications-store";

afterEach(() => { useNotificationsStore.setState({ notifications: [], unreadCount: 0 }); delete (window as any).codeBrainApp; });
it("keeps local unread notifications in the count after fetching persisted ones", async () => {
  (window as any).codeBrainApp = { notifications: { list: vi.fn(async () => ({ ok: true, notifications: [{ id: "db1", title: "Saved", read: 0 }] })), count: vi.fn(async () => ({ ok: true, count: 1 })) } };
  useNotificationsStore.getState().push("Local");
  await useNotificationsStore.getState().fetchFromDB();
  expect(useNotificationsStore.getState().unreadCount).toBe(2);
});
it("does not count local unread notifications discarded at the display limit", () => {
  for (let i = 0; i < 101; i++) useNotificationsStore.getState().push(String(i));
  expect(useNotificationsStore.getState().notifications).toHaveLength(100);
  expect(useNotificationsStore.getState().unreadCount).toBe(100);
});
