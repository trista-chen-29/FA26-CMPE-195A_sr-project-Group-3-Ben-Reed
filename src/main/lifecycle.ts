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
