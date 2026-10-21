type SingleInstanceApp = {
  quit(): void;
  requestSingleInstanceLock(): boolean;
};

// A second process must stop before it can open the database or register IPC.
export function acquireSingleInstanceLock(app: SingleInstanceApp): boolean {
  if (app.requestSingleInstanceLock()) return true;
  app.quit();
  return false;
}

type ExistingWindow = {
  isMinimized(): boolean;
  restore(): void;
  focus(): void;
};

// The second process quits without showing anything, so the primary brings
// its window forward; otherwise launching Catch again looks like a no-op.
export function showExistingWindow(window: ExistingWindow | undefined): void {
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.focus();
}
