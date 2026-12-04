// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Checks that Electron and the prebuilt native modules of every platform we
// ship don't need a newer OS than package.json declares.

import { execFile as execFileCallback } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { unzipSync } from 'fflate';
import * as YAML from 'js-yaml';
import * as semver from 'semver';
import { Parser } from 'tar';
import packageJson from '../../../package.json' with { type: 'json' };

type Platform = 'darwin' | 'win32' | 'linux';
type Arch = 'x64' | 'arm64';
type Target = Readonly<{
  platform: Platform;
  arch: Arch;
}>;
type FileMap = ReadonlyMap<string, Buffer<ArrayBuffer>>;
type LockedPackage = Readonly<{
  version: string;
  integrity: string;
  tarball: string;
}>;
type MinimumVersions = Readonly<{
  darwin: string;
  glibc: string;
}>;
type NativeModulePattern = Readonly<{
  name: string;
  pathPattern: string;
}>;

/** Subset of pnpm-lock.yaml */
type Lockfile = Readonly<{
  importers: Readonly<Record<string, LockfileImporter>>;
  packages: Readonly<
    Record<
      string,
      Readonly<{
        resolution?: Readonly<{
          integrity?: string;
          tarball?: string;
        }>;
      }>
    >
  >;
}>;
type LockfileDependencies = Readonly<
  Record<
    string,
    Readonly<{
      version: string;
    }>
  >
>;
type LockfileImporter = Readonly<{
  dependencies?: LockfileDependencies;
  devDependencies?: LockfileDependencies;
  optionalDependencies?: LockfileDependencies;
}>;

/** Subset of package.json */
type PackageJson = Readonly<{
  build: Readonly<{
    mac: Readonly<{
      releaseInfo: Readonly<{
        vendor: Readonly<{
          minOSVersion: string;
        }>;
      }>;
    }>;
    deb: Readonly<{
      depends: ReadonlyArray<string>;
    }>;
    files: ReadonlyArray<unknown>;
  }>;
}>;

const ROOT_DIR = join(import.meta.dirname, '..', '..', '..');
const execFile = promisify(execFileCallback);

const DOWNLOAD_TIMEOUT_MS = 2 * 60 * 1000;

/** `build.files` patterns that only match prebuilds for platforms we don't ship */
const UNSHIPPED_PATTERNS = new Set([
  // Platforms without a @signalapp/libsignal-client-<platform> package
  '@signalapp/libsignal-client/prebuilds/${platform}-${arch}/*.node', // oxlint-disable-line eslint/no-template-curly-in-string
]);

const ALL_TARGETS: ReadonlyArray<Target> = [
  { platform: 'darwin', arch: 'arm64' },
  { platform: 'darwin', arch: 'x64' },
  { platform: 'win32', arch: 'arm64' },
  { platform: 'win32', arch: 'x64' },
  { platform: 'linux', arch: 'arm64' },
  { platform: 'linux', arch: 'x64' },
];

// See https://en.wikipedia.org/wiki/Darwin_(operating_system)#Darwin_20_onwards
const MACOS_TO_DARWIN_VERSIONS = new Map([
  ['11.0', '20.1.0'],
  ['11.1', '20.2.0'],
  ['11.2', '20.3.0'],
  ['11.3', '20.4.0'],
  ['11.4', '20.5.0'],
  ['12.0', '21.0.1'],
  ['12.0.1', '21.1.0'],
  ['12.1', '21.2.0'],
  ['12.2', '21.3.0'],
  ['12.3', '21.4.0'],
  ['12.4', '21.5.0'],
  ['12.5', '21.6.0'],
  ['13.0', '22.1.0'],
  ['13.1', '22.2.0'],
  ['13.2', '22.3.0'],
  ['13.3', '22.4.0'],
  ['13.4', '22.5.0'],
  ['13.5', '22.6.0'],
  ['14.0', '23.0.0'],
  ['14.1', '23.1.0'],
  ['14.2', '23.2.0'],
  ['14.3', '23.3.0'],
  ['14.4', '23.4.0'],
  ['14.5', '23.5.0'],
  ['15.0', '24.0.0'],
  ['26.0', '25.0.0'],
]);

const ALLOWED_DLLS = new Set([
  'advapi32.dll',
  'api-ms-win-core-handle-l1-1-0.dll',
  'api-ms-win-core-realtime-l1-1-1.dll',
  'api-ms-win-core-synch-l1-2-0.dll',
  'api-ms-win-core-winrt-error-l1-1-1.dll',
  'api-ms-win-core-winrt-l1-1-0.dll',
  'api-ms-win-core-winrt-string-l1-1-0.dll',
  'api-ms-win-power-base-l1-1-0.dll',
  'api-ms-win-shcore-scaling-l1-1-1.dll',
  'avrt.dll',
  'bcrypt.dll',
  'bcryptprimitives.dll',
  'bthprops.cpl',
  'cfgmgr32.dll',
  'comctl32.dll',
  'comdlg32.dll',
  'crypt32.dll',
  'cryptui.dll',
  'd3d11.dll',
  'd3d12.dll',
  'dbghelp.dll',
  'dcomp.dll',
  'dhcpcsvc.dll',
  'dwmapi.dll',
  'dwrite.dll',
  'dxgi.dll',
  'ffmpeg.dll',
  'fontsub.dll',
  'gdi32.dll',
  'hid.dll',
  'iphlpapi.dll',
  'kernel32.dll',
  'mf.dll',
  'mfplat.dll',
  'mfreadwrite.dll',
  'mmdevapi.dll',
  'msdmo.dll',
  'ncrypt.dll',
  'node.exe',
  'ntdll.dll',
  'ole32.dll',
  'oleacc.dll',
  'oleaut32.dll',
  'pdh.dll',
  'powrprof.dll',
  'propsys.dll',
  'psapi.dll',
  'rpcrt4.dll',
  'secur32.dll',
  'setupapi.dll',
  'shell32.dll',
  'shlwapi.dll',
  'tbs.dll',
  'uiautomationcore.dll',
  'urlmon.dll',
  'user32.dll',
  'userenv.dll',
  'uxtheme.dll',
  'version.dll',
  'wevtapi.dll',
  'winhttp.dll',
  'winmm.dll',
  'winspool.drv',
  'wintrust.dll',
  'winusb.dll',
  'ws2_32.dll',
  'wtsapi32.dll',
]);

function missingCaseError(value: never): Error {
  return new Error(`Unhandled case: ${value}`);
}

/**
 * Parses versions like `2.34` that aren't full semver.
 */
function parseVersion(version: string): semver.SemVer {
  const parsed = semver.coerce(version);
  if (parsed == null) {
    throw new Error(`Invalid version: ${version}`);
  }
  return parsed;
}

function readCString(data: Buffer<ArrayBuffer>, offset: number): string {
  const end = data.indexOf(0, offset);
  if (end === -1) {
    throw new Error('Unterminated string');
  }
  return data.toString('latin1', offset, end);
}

async function download(
  url: string,
  isValid: (data: Buffer<ArrayBuffer>) => boolean
): Promise<Buffer<ArrayBuffer>> {
  console.log(`Downloading ${url}`);
  const response = await fetch(url, {
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Failed to download ${url}: ${response.status}`);
  }
  const data = Buffer.from(await response.arrayBuffer());
  if (!isValid(data)) {
    throw new Error(`Checksum mismatch for ${url}`);
  }
  return data;
}

/**
 * @param integrity e.g. `sha512-...`
 */
function hasIntegrity(
  integrity: string
): (data: Buffer<ArrayBuffer>) => boolean {
  const [algorithm, expected] = integrity.split('-', 2);
  if (algorithm == null || expected == null) {
    throw new Error(`Invalid integrity: ${integrity}`);
  }
  return data => {
    return createHash(algorithm).update(data).digest('base64') === expected;
  };
}

/**
 * @param sha256 Hex digest
 */
function hasSha256(sha256: string): (data: Buffer<ArrayBuffer>) => boolean {
  return data => {
    return createHash('sha256').update(data).digest('hex') === sha256;
  };
}

function extractTarGz(archive: Buffer<ArrayBuffer>): FileMap {
  const files = new Map<string, Buffer<ArrayBuffer>>();
  // Parses synchronously, so every entry has ended once end() returns
  const parser = new Parser({
    strict: true,
    onReadEntry: entry => {
      if (entry.type !== 'File') {
        entry.resume();
        return;
      }
      // `tar` chunks may use SharedArrayBuffer
      // oxlint-disable-next-line typescript/no-unnecessary-type-arguments
      const chunks: Array<Buffer<ArrayBufferLike>> = [];
      entry.on('data', chunk => {
        chunks.push(chunk);
      });
      entry.on('end', () => {
        files.set(posix.normalize(entry.path), Buffer.concat(chunks));
      });
    },
  });
  parser.end(archive);
  return files;
}

function extractZipEntry(
  archive: Buffer<ArrayBuffer>,
  path: string
): Buffer<ArrayBuffer> {
  const files = unzipSync(archive, {
    filter: file => {
      return file.name === path;
    },
  });
  const data = files[path];
  if (data == null) {
    throw new Error(`Missing ${path} in zip`);
  }
  return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
}

function isRootLockfile(doc: unknown): doc is Lockfile {
  const lockfile = doc as Partial<Lockfile> | null | undefined;
  return lockfile?.importers?.['.']?.dependencies != null;
}

function parseLockfile(text: string): Lockfile {
  // pnpm-lock.yaml has a document for pnpm itself before the app's document
  const document = YAML.loadAll(text).find(isRootLockfile);
  if (document == null) {
    throw new Error('Missing root importer in pnpm-lock.yaml');
  }
  return document;
}

/**
 * Returns the root dependency's version, or else the only locked version of
 * the package, e.g. a platform package pulled in by a root dependency.
 */
function getLockedVersion(lock: Lockfile, name: string): string {
  const importer = lock.importers['.'];
  const dependency =
    importer?.dependencies?.[name] ??
    importer?.devDependencies?.[name] ??
    importer?.optionalDependencies?.[name];
  if (dependency != null) {
    // Drops the peer suffix, e.g. `45.2.1(supports-color@8.1.1)`
    return dependency.version.replace(/\(.*$/, '');
  }

  const versions: Array<string> = [];
  for (const key of Object.keys(lock.packages)) {
    if (key.startsWith(`${name}@`)) {
      versions.push(key.slice(name.length + 1));
    }
  }
  const [version, ...otherVersions] = versions;
  if (version == null) {
    throw new Error(`Missing ${name} in pnpm-lock.yaml`);
  }
  if (otherVersions.length > 0) {
    throw new Error(
      `Expected one version of ${name} in pnpm-lock.yaml, ` +
        `found ${versions.join(', ')}`
    );
  }
  return version;
}

/**
 * Returns a dependency's locked package, or null for workspace packages.
 */
function getLockedPackage(lock: Lockfile, name: string): LockedPackage | null {
  const version = getLockedVersion(lock, name);
  if (version.startsWith('link:')) {
    return null;
  }
  const resolution = lock.packages[`${name}@${version}`]?.resolution;
  if (
    resolution == null ||
    resolution.integrity == null ||
    resolution.tarball == null
  ) {
    throw new Error(`Missing resolution for ${name}@${version}`);
  }
  return {
    version,
    integrity: resolution.integrity,
    tarball: resolution.tarball,
  };
}

function getMinimumVersions(pkg: PackageJson): MinimumVersions {
  const darwin = pkg.build.mac.releaseInfo.vendor.minOSVersion;
  let glibc = null;
  for (const dependency of pkg.build.deb.depends) {
    const match = dependency.match(/^libc6 \(>= ([\d.]+)\)$/);
    if (match != null) {
      glibc = match[1];
    }
  }
  if (glibc == null) {
    throw new Error('Missing libc6 dependency in package.json');
  }
  return { darwin, glibc };
}

/**
 * Returns the `.node` patterns in `build.files`, split into the package name
 * and the path inside the package.
 */
function getNativeModulePatterns(
  pkg: PackageJson
): ReadonlyArray<NativeModulePattern> {
  const patterns: Array<NativeModulePattern> = [];
  for (const pattern of pkg.build.files) {
    if (typeof pattern !== 'string' || !pattern.endsWith('.node')) {
      continue;
    }
    const match = pattern.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)\/(.*)$/);
    if (match == null || match[1] == null || match[2] == null) {
      throw new Error(`Unexpected native module pattern: ${pattern}`);
    }
    patterns.push({ name: match[1], pathPattern: match[2] });
  }
  return patterns;
}

const lockfile = parseLockfile(
  await readFile(join(ROOT_DIR, 'pnpm-lock.yaml'), 'utf8')
);

async function downloadPackage(lockedPackage: LockedPackage): Promise<FileMap> {
  const archive = await download(
    lockedPackage.tarball,
    hasIntegrity(lockedPackage.integrity)
  );
  const files = new Map<string, Buffer<ArrayBuffer>>();
  for (const [path, data] of extractTarGz(archive)) {
    files.set(path.replace(/^package\//, ''), data);
  }

  const packageJsonFile = files.get('package.json');
  if (packageJsonFile == null) {
    throw new Error(`Missing package.json in ${lockedPackage.tarball}`);
  }
  // ringrtc's install script downloads its binaries from this pinned URL
  const config = JSON.parse(packageJsonFile.toString()).config;
  if (config?.prebuildUrl != null && config.prebuildChecksum != null) {
    const prebuildUrl = config.prebuildUrl.replace(
      '${npm_package_version}', // oxlint-disable-line eslint/no-template-curly-in-string
      lockedPackage.version
    );
    const prebuild = await download(
      prebuildUrl,
      hasSha256(config.prebuildChecksum)
    );
    for (const [path, data] of extractTarGz(prebuild)) {
      files.set(path, data);
    }
  }
  return files;
}

const packageFilesCache = new Map<string, Promise<FileMap | null>>();

/**
 * Returns the files of a root dependency, or null for workspace packages.
 */
function getPackageFiles(name: string): Promise<FileMap | null> {
  let result = packageFilesCache.get(name);
  if (result == null) {
    const lockedPackage = getLockedPackage(lockfile, name);
    if (lockedPackage == null) {
      result = Promise.resolve(null);
    } else {
      result = downloadPackage(lockedPackage);
    }
    packageFilesCache.set(name, result);
  }
  return result;
}

function getElectronExecutablePath(platform: Platform): string {
  if (platform === 'darwin') {
    return 'Electron.app/Contents/MacOS/Electron';
  }
  if (platform === 'win32') {
    return 'electron.exe';
  }
  if (platform === 'linux') {
    return 'electron';
  }
  throw missingCaseError(platform);
}

async function getElectronBinary(
  target: Target
): Promise<ReadonlyArray<[string, Buffer<ArrayBuffer>]>> {
  const lockedPackage = getLockedPackage(lockfile, 'electron');
  const files = await getPackageFiles('electron');
  if (lockedPackage == null || files == null) {
    throw new Error('Electron must be installed from npm');
  }
  const checksumsFile = files.get('checksums.json');
  if (checksumsFile == null) {
    throw new Error('Missing checksums.json in electron');
  }
  const { version } = lockedPackage;
  const zipName = `electron-v${version}-${target.platform}-${target.arch}.zip`;
  const sha256 = JSON.parse(checksumsFile.toString())[zipName];
  if (sha256 == null) {
    throw new Error(`Missing checksum for ${zipName}`);
  }
  const zip = await download(
    `https://github.com/electron/electron/releases/download/v${version}/${zipName}`,
    hasSha256(sha256)
  );
  const executablePath = getElectronExecutablePath(target.platform);
  return [
    [`${zipName}/${executablePath}`, extractZipEntry(zip, executablePath)],
  ];
}

/**
 * Patterns without `${platform}` or `${arch}` are built from source in CI.
 */
function isPrebuilt(pattern: NativeModulePattern): boolean {
  return /\$\{(platform|arch)\}/.test(pattern.pathPattern);
}

function getPathRegExp(pattern: NativeModulePattern, target: Target): RegExp {
  const path = pattern.pathPattern
    .replaceAll('${platform}', target.platform) // oxlint-disable-line eslint/no-template-curly-in-string
    .replaceAll('${arch}', target.arch) // oxlint-disable-line eslint/no-template-curly-in-string
    .replace(/[.+?^$()|[\]\\{}]/g, '\\$&')
    .replaceAll('*', '[^/]*');
  return new RegExp(`^${path}$`);
}

/**
 * Returns an error for each prebuilt pattern that matches no file on any
 * target, so a renamed prebuild directory can't make the check pass.
 */
async function checkNativeModulePatterns(): Promise<ReadonlyArray<string>> {
  const errors: Array<string> = [];
  for (const pattern of getNativeModulePatterns(packageJson)) {
    if (!isPrebuilt(pattern)) {
      console.log(`Skipping ${pattern.name}, built from source`);
      continue;
    }
    // oxlint-disable-next-line no-await-in-loop
    const files = await getPackageFiles(pattern.name);
    if (files == null) {
      errors.push(`${pattern.name} is a workspace package with prebuilds`);
      continue;
    }
    let matched = false;
    for (const target of ALL_TARGETS) {
      const pathRegExp = getPathRegExp(pattern, target);
      for (const path of files.keys()) {
        if (pathRegExp.test(path)) {
          matched = true;
        }
      }
    }
    if (matched) {
      continue;
    }
    const patternPath = `${pattern.name}/${pattern.pathPattern}`;
    if (UNSHIPPED_PATTERNS.has(patternPath)) {
      console.log(`Skipping ${patternPath}, only for unshipped platforms`);
      continue;
    }
    errors.push(`${patternPath} matches no file on any target`);
  }
  return errors;
}

/**
 * Returns the prebuilt `.node` files that `build.files` ships for the target.
 */
async function getNativeModules(
  target: Target
): Promise<ReadonlyArray<[string, Buffer<ArrayBuffer>]>> {
  const patterns: Array<NativeModulePattern> = [];
  for (const pattern of getNativeModulePatterns(packageJson)) {
    if (isPrebuilt(pattern)) {
      patterns.push(pattern);
    }
  }
  const filesByPattern = await Promise.all(
    patterns.map(pattern => {
      return getPackageFiles(pattern.name);
    })
  );

  const binaries: Array<[string, Buffer<ArrayBuffer>]> = [];
  for (const [index, pattern] of patterns.entries()) {
    const files = filesByPattern[index];
    if (files == null) {
      continue;
    }
    const pathRegExp = getPathRegExp(pattern, target);
    for (const [path, data] of files) {
      if (pathRegExp.test(path)) {
        binaries.push([`${pattern.name}/${path}`, data]);
      }
    }
  }
  return binaries;
}

/**
 * @returns One macOS version per architecture slice
 */
function getMachOMinVersions(data: Buffer<ArrayBuffer>): ReadonlyArray<string> {
  if (data.readUInt32BE(0) === 0xcafebabe) {
    const versions: Array<string> = [];
    const sliceCount = data.readUInt32BE(4);
    for (let i = 0; i < sliceCount; i += 1) {
      const entry = 8 + i * 20;
      const offset = data.readUInt32BE(entry + 8);
      const size = data.readUInt32BE(entry + 12);
      versions.push(
        ...getMachOMinVersions(data.subarray(offset, offset + size))
      );
    }
    return versions;
  }
  if (data.readUInt32LE(0) !== 0xfeedfacf) {
    throw new Error('Not a 64-bit Mach-O binary');
  }

  const LC_VERSION_MIN_MACOSX = 0x24;
  const LC_BUILD_VERSION = 0x32;
  const commandCount = data.readUInt32LE(16);
  let offset = 32;
  for (let i = 0; i < commandCount; i += 1) {
    const command = data.readUInt32LE(offset);
    let version = null;
    if (command === LC_BUILD_VERSION) {
      version = data.readUInt32LE(offset + 12);
    } else if (command === LC_VERSION_MIN_MACOSX) {
      version = data.readUInt32LE(offset + 8);
    }
    if (version != null) {
      // oxlint-disable-next-line no-bitwise
      const major = version >>> 16;
      // oxlint-disable-next-line no-bitwise
      const minor = (version >>> 8) & 0xff;
      // oxlint-disable-next-line no-bitwise
      const patch = version & 0xff;
      return [patch === 0 ? `${major}.${minor}` : `${major}.${minor}.${patch}`];
    }
    offset += data.readUInt32LE(offset + 4);
  }
  throw new Error('Missing minimum macOS version');
}

function getDarwinVersion(macosVersion: string): string | null {
  const [major, minor] = macosVersion.split('.').map(Number);
  // macOS 10.x is darwin (x + 4)
  if (major === 10 && minor != null) {
    return `${minor + 4}.0.0`;
  }
  return MACOS_TO_DARWIN_VERSIONS.get(macosVersion) ?? null;
}

function checkMacOS(
  data: Buffer<ArrayBuffer>,
  minimumDarwin: string
): ReadonlyArray<string> {
  const errors: Array<string> = [];
  for (const macosVersion of getMachOMinVersions(data)) {
    const darwinVersion = getDarwinVersion(macosVersion);
    if (darwinVersion == null) {
      errors.push(`No matching darwin version for macOS ${macosVersion}`);
    } else if (semver.lt(minimumDarwin, darwinVersion)) {
      errors.push(
        `Requires darwin ${darwinVersion} (macOS ${macosVersion}), ` +
          `but package.json has ${minimumDarwin}`
      );
    } else {
      console.log(`  requires darwin ${darwinVersion} (macOS ${macosVersion})`);
    }
  }
  return errors;
}

/**
 * See https://learn.microsoft.com/en-us/windows/win32/debug/pe-format
 */
function getPEImports(data: Buffer<ArrayBuffer>): ReadonlySet<string> {
  const peOffset = data.readUInt32LE(0x3c);
  if (data.readUInt32LE(peOffset) !== 0x00004550) {
    throw new Error('Not a PE binary');
  }
  const sectionCount = data.readUInt16LE(peOffset + 6);
  const optionalHeaderSize = data.readUInt16LE(peOffset + 20);
  const optionalHeader = peOffset + 24;
  const isPE32Plus = data.readUInt16LE(optionalHeader) === 0x20b;
  const imageBase = isPE32Plus
    ? Number(data.readBigUInt64LE(optionalHeader + 24))
    : data.readUInt32LE(optionalHeader + 28);
  const dataDirectories = optionalHeader + (isPE32Plus ? 112 : 96);
  const sectionTable = optionalHeader + optionalHeaderSize;

  function rvaToOffset(rva: number) {
    for (let i = 0; i < sectionCount; i += 1) {
      const section = sectionTable + i * 40;
      const virtualSize = data.readUInt32LE(section + 8);
      const virtualAddress = data.readUInt32LE(section + 12);
      if (rva >= virtualAddress && rva < virtualAddress + virtualSize) {
        return rva - virtualAddress + data.readUInt32LE(section + 20);
      }
    }
    throw new Error(`RVA ${rva} is outside of every section`);
  }

  const imports = new Set<string>();

  const importTable = data.readUInt32LE(dataDirectories + 8);
  if (importTable !== 0) {
    for (let entry = rvaToOffset(importTable); ; entry += 20) {
      const nameRva = data.readUInt32LE(entry + 12);
      if (nameRva === 0) {
        break;
      }
      imports.add(readCString(data, rvaToOffset(nameRva)).toLowerCase());
    }
  }

  const delayImportTable = data.readUInt32LE(dataDirectories + 13 * 8);
  if (delayImportTable !== 0) {
    for (let entry = rvaToOffset(delayImportTable); ; entry += 32) {
      // Old delay-load entries hold virtual addresses instead of RVAs
      // oxlint-disable-next-line no-bitwise
      const usesRvas = (data.readUInt32LE(entry) & 1) === 1;
      const name = data.readUInt32LE(entry + 4);
      if (name === 0) {
        break;
      }
      const nameRva = usesRvas ? name : name - imageBase;
      imports.add(readCString(data, rvaToOffset(nameRva)).toLowerCase());
    }
  }

  return imports;
}

function checkWindows(data: Buffer<ArrayBuffer>): ReadonlyArray<string> {
  const errors: Array<string> = [];
  for (const name of getPEImports(data)) {
    if (!ALLOWED_DLLS.has(name)) {
      errors.push(`Imports disallowed dll ${name}`);
    }
  }
  return errors;
}

/**
 * Returns the versions in `.gnu.version_r`, which the dynamic linker checks.
 */
function getElfVersionNeeds(data: Buffer<ArrayBuffer>): ReadonlyArray<string> {
  if (data.readUInt32BE(0) !== 0x7f454c46 || data[4] !== 2 || data[5] !== 1) {
    throw new Error('Not a 64-bit little-endian ELF binary');
  }
  const SHT_GNU_VERNEED = 0x6ffffffe;
  const sectionTable = Number(data.readBigUInt64LE(0x28));
  const sectionSize = data.readUInt16LE(0x3a);
  const sectionCount = data.readUInt16LE(0x3c);

  function getSection(index: number) {
    const header = sectionTable + index * sectionSize;
    return {
      type: data.readUInt32LE(header + 4),
      offset: Number(data.readBigUInt64LE(header + 0x18)),
      link: data.readUInt32LE(header + 0x28),
      info: data.readUInt32LE(header + 0x2c),
    };
  }

  const versions: Array<string> = [];
  for (let i = 0; i < sectionCount; i += 1) {
    const section = getSection(i);
    if (section.type !== SHT_GNU_VERNEED) {
      continue;
    }
    const strings = getSection(section.link).offset;
    let need = section.offset;
    for (let j = 0; j < section.info; j += 1) {
      const auxCount = data.readUInt16LE(need + 2);
      let aux = need + data.readUInt32LE(need + 8);
      for (let k = 0; k < auxCount; k += 1) {
        versions.push(readCString(data, strings + data.readUInt32LE(aux + 8)));
        aux += data.readUInt32LE(aux + 12);
      }
      need += data.readUInt32LE(need + 12);
    }
  }
  return versions;
}

function checkLinux(
  data: Buffer<ArrayBuffer>,
  minimumGlibc: string
): ReadonlyArray<string> {
  let requiredGlibc: semver.SemVer | null = null;
  for (const version of getElfVersionNeeds(data)) {
    const match = version.match(/^GLIBC_([\d.]+)$/);
    if (match == null || match[1] == null) {
      continue;
    }
    const glibcVersion = parseVersion(match[1]);
    if (requiredGlibc == null || semver.gt(glibcVersion, requiredGlibc)) {
      requiredGlibc = glibcVersion;
    }
  }
  if (requiredGlibc == null) {
    return ['Failed to detect glibc version'];
  }
  if (semver.lt(parseVersion(minimumGlibc), requiredGlibc)) {
    return [
      `Requires glibc ${requiredGlibc.version}, ` +
        `but package.json has libc6 >= ${minimumGlibc}`,
    ];
  }
  console.log(`  requires glibc ${requiredGlibc.version}`);
  return [];
}

function checkBinary(
  target: Target,
  data: Buffer<ArrayBuffer>,
  minimumVersions: MinimumVersions
): ReadonlyArray<string> {
  const { platform } = target;
  if (platform === 'darwin') {
    return checkMacOS(data, minimumVersions.darwin);
  }
  if (platform === 'win32') {
    return checkWindows(data);
  }
  if (platform === 'linux') {
    return checkLinux(data, minimumVersions.glibc);
  }
  throw missingCaseError(platform);
}

/**
 * Returns everything in package.json and pnpm-lock.yaml that this check
 * depends on.
 */
function getCheckedInputs(
  pkg: PackageJson,
  lock: Lockfile
): Record<string, unknown> {
  const minimumVersions = getMinimumVersions(pkg);
  const nativeModulePatterns = getNativeModulePatterns(pkg);
  const inputs: Record<string, unknown> = {
    minimumVersions,
    nativeModulePatterns,
  };

  const names = new Set(['electron']);
  for (const pattern of nativeModulePatterns) {
    names.add(pattern.name);
  }
  for (const name of names) {
    inputs[name] = getLockedPackage(lock, name) ?? 'workspace';
  }
  return inputs;
}

/**
 * @returns The names of changed inputs
 */
async function getChangedInputs(base: string): Promise<ReadonlyArray<string>> {
  async function readAtBase(path: string) {
    const { stdout } = await execFile('git', ['show', `${base}:${path}`], {
      cwd: ROOT_DIR,
      maxBuffer: 256 * 1024 * 1024,
    });
    return stdout;
  }
  const baseInputs = getCheckedInputs(
    JSON.parse(await readAtBase('package.json')),
    parseLockfile(await readAtBase('pnpm-lock.yaml'))
  );
  const headInputs = getCheckedInputs(packageJson, lockfile);

  const changed: Array<string> = [];
  const keys = new Set([
    ...Object.keys(baseInputs),
    ...Object.keys(headInputs),
  ]);
  for (const key of keys) {
    const baseValue = JSON.stringify(baseInputs[key]);
    const headValue = JSON.stringify(headInputs[key]);
    if (baseValue !== headValue) {
      changed.push(key);
    }
  }
  return changed;
}

const { values: args } = parseArgs({ options: { base: { type: 'string' } } });
if (args.base != null) {
  const changed = await getChangedInputs(args.base);
  if (changed.length === 0) {
    console.log(`Nothing this check depends on changed since ${args.base}`);
    process.exit(0);
  }
  console.log(`Changed since ${args.base}: ${changed.join(', ')}`);
}

const minimumVersions = getMinimumVersions(packageJson);
const binariesByTarget = await Promise.all(
  ALL_TARGETS.map(async target => {
    const [electron, nativeModules] = await Promise.all([
      getElectronBinary(target),
      getNativeModules(target),
    ]);
    return { target, binaries: [...electron, ...nativeModules] };
  })
);

let failureCount = 0;
for (const error of await checkNativeModulePatterns()) {
  console.error(`ERROR: ${error}`);
  failureCount += 1;
}
for (const { target, binaries } of binariesByTarget) {
  for (const [path, data] of binaries) {
    console.log(`${target.platform}-${target.arch} ${path}`);
    for (const error of checkBinary(target, data, minimumVersions)) {
      console.error(`  ERROR: ${error}`);
      failureCount += 1;
    }
  }
}
if (failureCount !== 0) {
  console.error(`${failureCount} minimum OS version check(s) failed`);
  process.exit(1);
}
