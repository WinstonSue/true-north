/** Prepare the disposable npm-project view used by an unpackaged Electron shell. */
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync, } from 'node:fs';
import { dirname, join } from 'node:path';
import { createDevelopmentProjectMetadata } from "../src/project-manager.js";
import { DESKTOP_RUNTIME_FILE } from "../src/runtime-tree.js";
import { desktopTargetPlatform } from './desktop-build-paths.mjs';
function readManifest(path) {
    return JSON.parse(readFileSync(path, 'utf8'));
}
function removeOwnedPath(path) {
    let stat;
    try {
        stat = lstatSync(path);
    }
    catch (error) {
        if (error.code === 'ENOENT')
            return;
        throw error;
    }
    if (stat.isSymbolicLink()) {
        unlinkSync(path);
        return;
    }
    if (stat.isDirectory()) {
        rmSync(path, { recursive: true });
        return;
    }
    unlinkSync(path);
}
function linkDirectory(source, destination) {
    mkdirSync(dirname(destination), { recursive: true });
    symlinkSync(realpathSync(source), destination, process.platform === 'win32' ? 'junction' : 'dir');
}
function mirrorDependencyLinks(sourceRoot, destinationRoot) {
    const names = [];
    for (const entry of readdirSync(sourceRoot, { withFileTypes: true })) {
        if (entry.name === '.bin')
            continue;
        const source = join(sourceRoot, entry.name);
        if (entry.name.startsWith('@') && (entry.isDirectory() || entry.isSymbolicLink())) {
            mkdirSync(join(destinationRoot, entry.name), { recursive: true });
            for (const scoped of readdirSync(source, { withFileTypes: true })) {
                if (!scoped.isDirectory() && !scoped.isSymbolicLink())
                    continue;
                linkDirectory(join(source, scoped.name), join(destinationRoot, entry.name, scoped.name));
                names.push(`${entry.name}/${scoped.name}`);
            }
            continue;
        }
        if (entry.isDirectory() || entry.isSymbolicLink()) {
            linkDirectory(source, join(destinationRoot, entry.name));
            names.push(entry.name);
        }
    }
    return names;
}
/** Configured workspace plugins must resolve from the profile even when pnpm does not hoist them. */
function mirrorWorkspaceDependencies(roots, destinationRoot) {
    const names = [];
    const visited = new Set();
    const visit = (directory) => {
        const source = realpathSync(directory);
        if (visited.has(source))
            return;
        visited.add(source);
        const manifest = readManifest(join(source, 'package.json'));
        for (const [name, specifier] of Object.entries(manifest.dependencies ?? {})) {
            if (!specifier.startsWith('workspace:'))
                continue;
            const dependency = join(source, 'node_modules', ...name.split('/'));
            if (!existsSync(dependency)) {
                throw new Error(`desktop development: ${name} is missing from ${source}; run pnpm install`);
            }
            const destination = join(destinationRoot, ...name.split('/'));
            removeOwnedPath(destination);
            linkDirectory(dependency, destination);
            names.push(name);
            visit(dependency);
        }
    };
    for (const directory of roots)
        visit(directory);
    return names;
}
/**
 * Replace one disposable project with links to the current built workspace.
 * @param options - Project destination, CLI package, release identity, and build target.
 * @returns the absolute project directory supplied by the caller.
 */
export function prepareDevelopmentProject(options) {
    const cliManifest = readManifest(join(options.cliDir, 'package.json'));
    if (cliManifest.name !== '@deepseek-ai/dsh' || cliManifest.version !== options.release.version) {
        throw new Error(`desktop development: apps/cli must be @deepseek-ai/dsh@${options.release.version}, found `
            + `${String(cliManifest.name)}@${String(cliManifest.version)}`);
    }
    if (!existsSync(options.dependencyDir)) {
        throw new Error('desktop development: workspace dependency links are missing; run pnpm install');
    }
    const hostManifest = readManifest(join(options.hostDir, 'package.json'));
    if (hostManifest.name !== '@deepseek-ai/dsh-desktop-host' || hostManifest.version !== options.release.version) {
        throw new Error(`desktop development: apps/desktop-host must be @deepseek-ai/dsh-desktop-host@${options.release.version}, found `
            + `${String(hostManifest.name)}@${String(hostManifest.version)}`);
    }
    if (!existsSync(join(options.hostDir, 'lib', 'index.js'))) {
        throw new Error('desktop development: apps/desktop-host/lib/index.js is missing; run pnpm run build');
    }
    removeOwnedPath(options.projectDir);
    createDevelopmentProjectMetadata(options.projectDir, options.release);
    const destinationModules = join(options.projectDir, 'node_modules');
    mkdirSync(destinationModules, { recursive: true });
    const names = [
        ...mirrorDependencyLinks(options.dependencyDir, destinationModules),
        ...mirrorWorkspaceDependencies([options.cliDir, options.hostDir], destinationModules),
    ];
    const dshLink = join(destinationModules, '@deepseek-ai', 'dsh');
    removeOwnedPath(dshLink);
    linkDirectory(options.cliDir, dshLink);
    const hostLink = join(destinationModules, '@deepseek-ai', 'dsh-desktop-host');
    removeOwnedPath(hostLink);
    linkDirectory(options.hostDir, hostLink);
    const sharedPackages = [...new Set([...names, '@deepseek-ai/dsh', '@deepseek-ai/dsh-desktop-host'])].flatMap((name) => {
        const manifest = readManifest(join(destinationModules, name, 'package.json'));
        return typeof manifest.version === 'string' ? [{ name, version: manifest.version, path: `node_modules/${name}` }] : [];
    });
    const runtime = { schemaVersion: 1, release: options.release,
        ...desktopTargetPlatform(options.target), sharedPackages, files: [] };
    writeFileSync(join(options.projectDir, DESKTOP_RUNTIME_FILE), `${JSON.stringify(runtime, undefined, 2)}\n`);
    return options.projectDir;
}
//# sourceMappingURL=development-project.js.map