export { renderManagedInstructionBody } from '../core/protocol.js';
export type {
  InstallAdaptersOptions,
  InstallAdaptersResult,
  UninstallAdaptersResult
} from './installer/types.js';
export {
  isGitTrackedFile,
  resolveGitInfoExcludePath,
  resolveGitRepoPrefix
} from './installer/fs-guards.js';
export { installToolAdapters } from './installer/install-ops.js';
export { uninstallToolAdapters } from './installer/uninstall-ops.js';
