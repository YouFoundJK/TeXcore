import fs from 'fs';
import path from 'path';

const localesDir = path.join('src', 'i18n');
const enPath = path.join(localesDir, 'en.json');
const enJson = JSON.parse(fs.readFileSync(enPath, 'utf8'));

// Flatten JSON keys to dotted paths to check for unused keys
function flattenObject(ob) {
  const toReturn = {};
  for (const i in ob) {
    if (!Object.prototype.hasOwnProperty.call(ob, i)) continue;

    if (typeof ob[i] === 'object' && ob[i] !== null) {
      const flatObject = flattenObject(ob[i]);
      for (const x in flatObject) {
        if (!Object.prototype.hasOwnProperty.call(flatObject, x)) continue;
        toReturn[`${i}.${x}`] = flatObject[x];
      }
    } else {
      toReturn[i] = ob[i];
    }
  }
  return toReturn;
}

const flatKeys = Object.keys(flattenObject(enJson));
const keySet = new Set(flatKeys);

// Find all ts/tsx source files
function getFiles(dir, files_ = []) {
  const files = fs.readdirSync(dir);
  for (const file of files) {
    const name = path.join(dir, file);
    if (fs.statSync(name).isDirectory()) {
      getFiles(name, files_);
    } else {
      const normalized = name.replace(/\\/g, '/');
      if (
        (normalized.endsWith('.ts') || normalized.endsWith('.tsx')) &&
        !normalized.endsWith('.test.ts') &&
        !normalized.endsWith('.spec.ts') &&
        !normalized.endsWith('src/i18n/t.ts')
      ) {
        files_.push(name);
      }
    }
  }
  return files_;
}

const allFiles = getFiles(path.join('src'));

const regex = /\bt\((['"`])([^'"`]+)\1[^)]*\)/g;
const dynamicKeyPropertyRegex =
  /\b(?:titleKey|descriptionKey|labelKey|descKey|targetKey|i18nKey|translationKey)\s*:\s*(['"`])([^'"`]+)\1/g;
const foundKeys = new Set();
const missingKeys = [];

for (const file of allFiles) {
  const content = fs.readFileSync(file, 'utf8');

  // 1. Scan for static t('key') calls
  let m;
  while ((m = regex.exec(content)) !== null) {
    const key = m[2];
    if (key.includes('${')) continue;
    foundKeys.add(key);
    if (!keySet.has(key)) {
      missingKeys.push({ file, key });
    }
  }

  // 2. Detect statically-declared dynamic key mappings in objects
  while ((m = dynamicKeyPropertyRegex.exec(content)) !== null) {
    const key = m[2];
    if (key.includes('${')) continue;
    foundKeys.add(key);
    if (!keySet.has(key)) {
      missingKeys.push({ file, key });
    }
  }

  // 3. Scan for any literal keys used dynamically (e.g. as function arguments)
  for (const key of keySet) {
    if (
      content.includes(`'${key}'`) ||
      content.includes(`"${key}"`) ||
      content.includes(`\`${key}\``)
    ) {
      foundKeys.add(key);
    }
  }
}

const unusedKeys = flatKeys.filter(k => !foundKeys.has(k) && !k.includes('{{'));

function pruneObject(ob, keysToRemoveSet, currentPath = '') {
  for (const i in ob) {
    if (!Object.prototype.hasOwnProperty.call(ob, i)) continue;
    const keyPath = currentPath ? `${currentPath}.${i}` : i;
    if (typeof ob[i] === 'object' && ob[i] !== null) {
      pruneObject(ob[i], keysToRemoveSet, keyPath);
      if (Object.keys(ob[i]).length === 0) {
        delete ob[i];
      }
    } else if (keysToRemoveSet.has(keyPath)) {
      delete ob[i];
    }
  }
}

let hasErrors = false;

if (missingKeys.length > 0) {
  console.error('❌ Missing Keys in en.json:');
  for (const m of missingKeys) {
    console.error(`  - ${m.key} (used in ${m.file})`);
  }
  fs.writeFileSync('missing.json', JSON.stringify(missingKeys, null, 2) + '\n', 'utf8');
  hasErrors = true;
} else if (fs.existsSync('missing.json')) {
  fs.unlinkSync('missing.json');
}

if (unusedKeys.length > 0) {
  console.log(`\n🗑️ Found ${unusedKeys.length} unused keys. Pruning from en.json...`);
  const keysToRemoveSet = new Set(unusedKeys);
  pruneObject(enJson, keysToRemoveSet);
  fs.writeFileSync(enPath, JSON.stringify(enJson, null, 2) + '\n', 'utf8');
  console.log('✅ Pruned unused keys and safely updated en.json.');
  hasErrors = true;
} else {
  console.log('✅ No unused keys found in en.json.');
}

// Sync any additional locale files with en.json
function syncObjects(template, target) {
  let modified = false;
  for (const key in target) {
    if (!Object.prototype.hasOwnProperty.call(target, key)) continue;
    if (!Object.prototype.hasOwnProperty.call(template, key)) {
      delete target[key];
      modified = true;
    }
  }
  for (const key in template) {
    if (!Object.prototype.hasOwnProperty.call(template, key)) continue;
    if (typeof template[key] === 'object' && template[key] !== null) {
      if (typeof target[key] !== 'object' || target[key] === null) {
        target[key] = {};
        modified = true;
      }
      if (syncObjects(template[key], target[key])) {
        modified = true;
      }
    } else if (!Object.prototype.hasOwnProperty.call(target, key)) {
      target[key] = template[key];
      modified = true;
    } else if (typeof target[key] === 'object') {
      target[key] = template[key];
      modified = true;
    }
  }
  return modified;
}

const localeFiles = fs.readdirSync(localesDir).filter(f => f.endsWith('.json') && f !== 'en.json');

if (localeFiles.length > 0) {
  console.log('\n🔄 Syncing other locales with en.json...');
  for (const localeFile of localeFiles) {
    const filePath = path.join(localesDir, localeFile);
    const langJson = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const wasModified = syncObjects(enJson, langJson);
    if (wasModified) {
      fs.writeFileSync(filePath, JSON.stringify(langJson, null, 2) + '\n', 'utf8');
      console.log(`✅ Synced ${localeFile} with en.json`);
      hasErrors = true;
    } else {
      console.log(`✅ ${localeFile} is already in sync with en.json`);
    }
  }
}

if (hasErrors) {
  if (missingKeys.length > 0) {
    console.error('\n🚨 Run failed due to missing i18n keys.');
    process.exit(1);
  } else {
    console.warn(
      '\n⚠️ Run "failed" because i18n files were modified (pruned/synced). Please review and commit the changes.'
    );
    process.exit(1);
  }
}

console.log('\n✅ All i18n checks passed and files are perfectly synced.');
process.exit(0);
