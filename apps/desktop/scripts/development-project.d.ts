/** Prepare the disposable npm-project view used by an unpackaged Electron shell. */
import type { DesktopRelease } from '../src/release.ts';
import type { DesktopAutoUpdateTarget } from './desktop-auto-update-environment.mjs';
/** Inputs whose locations differ between the launcher and isolated tests. */
export interface DevelopmentProjectOptions {
    /** Directory replaced with the generated development project. */
    readonly projectDir: string;
    /** Current workspace's `apps/cli` package directory. */
    readonly cliDir: string;
    /** Current workspace's private Desktop Host application directory. */
    readonly hostDir: string;
    /** pnpm's workspace-wide virtual-hoist directory. */
    readonly dependencyDir: string;
    /** Release identity written into the disposable project metadata. */
    readonly release: DesktopRelease;
    /** Build target whose prepared payload the disposable project runs against. */
    readonly target: DesktopAutoUpdateTarget;
}
/**
 * Replace one disposable project with links to the current built workspace.
 * @param options - Project destination, CLI package, release identity, and build target.
 * @returns the absolute project directory supplied by the caller.
 */
export declare function prepareDevelopmentProject(options: DevelopmentProjectOptions): string;
//# sourceMappingURL=development-project.d.ts.map