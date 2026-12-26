// Legacy fixture storage for tests only.
export const WORKSPACE_STORAGE_KEY = 'mandi-legacy-test-workspace';
export function saveWorkspace(workspace) {
  window.localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(workspace));
  return workspace;
}
