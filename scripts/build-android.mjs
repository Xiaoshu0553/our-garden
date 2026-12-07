import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, cp, link, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = join(root, 'android');
const output = join(root, '.local', 'android');
const exe = process.platform === 'win32' ? '.exe' : '';
const keyAlias = 'cyberhome-local';
const keyPassword = 'android';

function run(label, command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit', windowsHide: true });
  if (result.error) throw new Error(`${label} 无法启动（${result.error.message}）。`);
  if (result.status !== 0) throw new Error(`${label} 失败（${result.signal ?? result.status}）。`);
}

const javaTool = name => process.env.JAVA_HOME
  ? join(resolve(process.env.JAVA_HOME), 'bin', name + exe)
  : name + exe;

async function directories(path) {
  return (await readdir(path, { withFileTypes: true })).filter(item => item.isDirectory()).map(item => item.name);
}

async function androidTools(targetSdk) {
  const sdkHome = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (!sdkHome) throw new Error('请设置 ANDROID_HOME 或 ANDROID_SDK_ROOT，指向已安装的 Android SDK。');
  const sdk = resolve(sdkHome);
  const allTools = join(sdk, 'build-tools');
  const versions = (await directories(allTools)).filter(name => /^\d+\.\d+\.\d+$/.test(name))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  const toolsVersion = ['36.0.0', ...versions].find(version => {
    const folder = join(allTools, version);
    return [join(folder, `aapt2${exe}`), join(folder, `zipalign${exe}`), join(folder, 'lib', 'd8.jar'),
      join(folder, 'lib', 'apksigner.jar')].every(existsSync);
  });
  if (!toolsVersion) throw new Error('Android SDK 中没有完整的 Build Tools，请安装 36.0.0。');
  const tools = join(allTools, toolsVersion);

  const platforms = join(sdk, 'platforms');
  const platform = (await directories(platforms)).filter(name => /^android-\d+$/.test(name))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    .find(name => Number(name.slice('android-'.length)) >= targetSdk && existsSync(join(platforms, name, 'android.jar')));
  if (!platform) throw new Error(`请安装 Android SDK Platform ${targetSdk} 或更高版本。`);
  console.log(`Android SDK ${platform} · Build Tools ${toolsVersion}`);
  return {
    androidJar: join(platforms, platform, 'android.jar'),
    aapt: join(tools, `aapt2${exe}`), align: join(tools, `zipalign${exe}`),
    d8: join(tools, 'lib', 'd8.jar'), signer: join(tools, 'lib', 'apksigner.jar'),
  };
}

function sdkVersions(xml) {
  const sdk = xml.match(/<uses-sdk\b[^>]*>/)?.[0] ?? '';
  const min = Number(sdk.match(/\bandroid:minSdkVersion="([0-9]+)"/)?.[1]);
  const target = Number(sdk.match(/\bandroid:targetSdkVersion="([0-9]+)"/)?.[1]);
  if (!Number.isInteger(min) || min < 1 || !Number.isInteger(target) || target < min) {
    throw new Error('AndroidManifest.xml 需要有效的 minSdkVersion 与 targetSdkVersion。');
  }
  return { min, target };
}

async function javaFiles(path) {
  return (await readdir(path, { recursive: true, withFileTypes: true }))
    .filter(item => item.isFile() && item.name.endsWith('.java'))
    .map(item => join(item.parentPath, item.name)).sort();
}

async function copyMobileAssets(assets) {
  const publicDir = join(root, 'public');
  const mobile = join(publicDir, 'mobile');
  const companion = join(assets, 'companion');
  await mkdir(companion, { recursive: true });
  await Promise.all([
    cp(mobile, join(assets, 'mobile'), { recursive: true, filter: path => !['sw.js', 'entry.js'].includes(basename(path)) }),
    copyFile(join(publicDir, 'companion', 'accounts-ui.mjs'), join(companion, 'accounts-ui.mjs')),
  ]);
}

async function signingKey(build) {
  const configured = process.env.ANDROID_SIGNING_KEYSTORE;
  if (configured) {
    const path = resolve(configured);
    if (!existsSync(path) || !process.env.ANDROID_SIGNING_PASSWORD) throw new Error('配置外部 Android 签名密钥时需要密钥文件和 ANDROID_SIGNING_PASSWORD。');
    return { path, alias: process.env.ANDROID_SIGNING_ALIAS || keyAlias, password: 'env:ANDROID_SIGNING_PASSWORD' };
  }
  const path = join(output, 'local-signing.p12');
  const key = { path, alias: keyAlias, password: `pass:${keyPassword}` };
  if (existsSync(path)) return key;
  const generated = join(build, 'local-signing.p12');
  run('keytool', javaTool('keytool'), [
    '-genkeypair', '-keystore', generated, '-storetype', 'PKCS12', '-storepass', keyPassword,
    '-alias', keyAlias, '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000', '-dname', 'CN=Cyber Home Local',
  ]);
  try {
    await link(generated, path);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  return key;
}

async function buildAndroid() {
  const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  if (!/^\d+\.\d{1,2}\.\d{1,2}$/.test(version)) throw new Error('package.json 中的版本需要符合 Android 打包格式。');
  const [major, minor, patch] = version.split('.').map(Number);
  const versionCode = major * 10_000 + minor * 100 + patch;
  if (versionCode < 1 || versionCode > 2_100_000_000) throw new Error('Android versionCode 超出有效范围。');
  const manifest = join(source, 'AndroidManifest.xml');
  const { min, target } = sdkVersions(await readFile(manifest, 'utf8'));
  const { androidJar, aapt, align, d8, signer } = await androidTools(target);
  await mkdir(output, { recursive: true });
  const build = await mkdtemp(join(output, '.build-'));
  try {
    const assets = join(build, 'assets');
    const generated = join(build, 'generated');
    const classes = join(build, 'classes');
    const dex = join(build, 'dex');
    const resources = join(build, 'resources.zip');
    const bytecode = join(build, 'bytecode.jar');
    const unsigned = join(build, 'app-unsigned.apk');
    const aligned = join(build, 'app-aligned.apk');
    const filename = `Cyber-Home-Android-${version}.apk`;
    const signed = join(build, filename);
    const checksum = join(build, `${filename}.sha256`);
    const java = javaTool('java');
    const jar = javaTool('jar');

    await Promise.all([copyMobileAssets(assets), mkdir(generated), mkdir(classes), mkdir(dex)]);
    run('编译 Android 资源', aapt, ['compile', '--dir', join(source, 'res'), '-o', resources]);
    run('生成 APK 资源包', aapt, [
      'link', '-I', androidJar, '--manifest', manifest, '--java', generated,
      '--version-code', String(versionCode), '--version-name', version, '--replace-version', '-o', unsigned, resources,
    ]);

    const sources = await javaFiles(join(source, 'src'));
    if (!sources.length) throw new Error('android/src 中没有 Java 源文件。');
    run('编译 Java', javaTool('javac'), [
      '-encoding', 'UTF-8', '--release', '8', '-classpath', androidJar, '-d', classes, ...sources, ...await javaFiles(generated),
    ]);
    run('打包 Java 字节码', jar, ['cf', bytecode, '-C', classes, '.']);
    run('编译 DEX', java, ['-cp', d8, 'com.android.tools.r8.D8', '--release', '--min-api', String(min), '--lib', androidJar, '--output', dex, bytecode]);
    const dexFiles = (await readdir(dex)).filter(name => /^classes\d*\.dex$/.test(name));
    if (!dexFiles.includes('classes.dex')) throw new Error('未生成 Android 应用所需的 classes.dex。');
    // JAR writes portable ZIP entry names. Windows AAPT2 can put backslashes in asset paths.
    run('将 DEX 与手机端页面写入 APK', jar, ['ufM', unsigned, '-C', build, 'assets', ...dexFiles.flatMap(name => ['-C', dex, name])]);

    run('对齐 APK', align, ['4', unsigned, aligned]);
    const key = await signingKey(build);
    run('签署 APK', java, [
      '-jar', signer, 'sign', '--ks', key.path, '--ks-key-alias', key.alias,
      '--ks-pass', key.password, '--v4-signing-enabled', 'false', '--out', signed, aligned,
    ]);
    run('验证 APK 签名', java, ['-jar', signer, 'verify', '--verbose', '--print-certs', signed]);
    run('验证 APK 对齐', align, ['-c', '4', signed]);

    const hash = createHash('sha256').update(await readFile(signed)).digest('hex');
    await writeFile(checksum, `${hash}  ${filename}\n`, 'utf8');
    await rename(signed, join(output, filename));
    await rename(checksum, join(output, `${filename}.sha256`));
    console.log(`\n${join(output, filename)}\nSHA-256 ${hash}`);
  } finally {
    if (dirname(build) === output && basename(build).startsWith('.build-')) await rm(build, { recursive: true, force: true });
  }
}

try {
  await buildAndroid();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
