import { readFileSync, writeFileSync, copyFileSync, existsSync } from 'fs';
import path from 'path';

const targetVersion = process.env.npm_package_version;

const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
const { minAppVersion } = manifest;
manifest.version = targetVersion;
writeFileSync('manifest.json', `${JSON.stringify(manifest, null, 2)}\n`);

const versions = JSON.parse(readFileSync('versions.json', 'utf8'));
versions[targetVersion] = minAppVersion;
writeFileSync('versions.json', `${JSON.stringify(versions, null, 2)}\n`);

const devEnvDir =
  process.env.OBSIDIAN_DEV_VAULT ||
  path.resolve(
    process.cwd(),
    '../FCR/plugin-full-calendar/obsidian-dev-vault/.obsidian/plugins/TeXcore'
  );

if (existsSync(devEnvDir)) {
  try {
    copyFileSync('manifest.json', path.join(devEnvDir, 'manifest.json'));
  } catch (e) {
    console.warn('Could not copy manifest.json during version bump:', e.message);
  }
}
