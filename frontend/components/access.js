// Read or write access per page (core v0.1.328). Core's Access page grants each
// of MX's pages as none, read or write; administrators and developers always
// have write. canWrite(pageKey) says whether to offer edit buttons for that
// page. An older core has no levels: every page held counts as write. The
// backend enforces the same with coreApi.requirePage, so this only decides
// what to show.
import manifest from '../../module.manifest.json';

const noAccessHook = () => null;

export function useCanWrite(coreApi) {
  const useModuleAccess = (coreApi && coreApi.useModuleAccess) || noAccessHook;
  const access = useModuleAccess(manifest.id);
  return pageKey => !(access && typeof access.canWrite === 'function') || Boolean(access.canWrite(pageKey));
}
