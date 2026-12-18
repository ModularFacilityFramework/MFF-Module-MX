// Read or write access per page. Core's Access page grants each of MX's pages
// as none, read or write; administrators and developers always have write.
// canWrite(pageKey) says whether to offer edit buttons for that page. The
// backend enforces the same with coreApi.requirePage, so this only decides
// what to show.
import manifest from '../../module.manifest.json';

export function useCanWrite(coreApi) {
  const access = coreApi.useModuleAccess(manifest.id);
  return pageKey => Boolean(access.canWrite(pageKey));
}
