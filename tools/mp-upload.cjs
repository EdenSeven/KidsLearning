/**
 * 知错智学 · 小程序代码上传（微信官方 miniprogram-ci）
 *
 * 用法（在项目根目录执行）：
 *   node tools/mp-upload.cjs                 # 上传，版本取 package.json，备注为完整说明
 *   node tools/mp-upload.cjs --version=1.0.1
 *   node tools/mp-upload.cjs --desc="本次改动说明"
 *   node tools/mp-upload.cjs --preview       # 只生成预览二维码，不上传
 *   node tools/mp-upload.cjs --check         # 只做本地自检，不联网
 *
 * 前置条件：
 *   1. 公众平台 → 开发管理 → 开发设置 → 小程序代码上传 → 生成密钥
 *      下载后放到项目根 .secrets/private.<appid>.key（已被 .gitignore 忽略）
 *   2. 同一页配置 IP 白名单，或关闭 IP 白名单限制
 *      （家庭宽带出口 IP 会变；查当前出口 IP：curl ifconfig.me）
 *   3. npm install --no-save miniprogram-ci
 *
 * 安全约定：密钥只以文件路径传给 CI，绝不读入内存打印、绝不写进日志或代码包。
 * 固定 robot: 1 —— 首次在后台把该 robot 的版本「选为体验版」后，
 * 之后同 robot 上传会自动成为体验版且二维码不变（官方机制）。
 */

const fs = require('fs');
const path = require('path');
const https = require('https');

const ROOT = path.resolve(__dirname, '..');
const CONFIG = path.join(ROOT, 'project.config.json');
const SECRETS = path.join(ROOT, '.secrets');

function parseArgs(argv) {
  const out = { version: '', desc: '', preview: false, check: false };
  for (const arg of argv.slice(2)) {
    if (arg.startsWith('--version=')) out.version = arg.slice('--version='.length).trim();
    else if (arg.startsWith('--desc=')) out.desc = arg.slice('--desc='.length).trim();
    else if (arg === '--preview') out.preview = true;
    else if (arg === '--check') out.check = true;
    else if (arg === '--help' || arg === '-h') out.help = true;
    else throw new Error(`未知参数：${arg}`);
  }
  return out;
}

// 上传备注：个人使用、家庭错题管理，写足说明，避免后台/审核侧嫌描述过短
const DEFAULT_DESC = [
  '个人使用，家庭错题管理，非商业运营、不对外提供服务。',
  '用于家长拍照录入孩子错题，经 AI 识别后核对入库，支持错因分析、举一反三、',
  '重做攻克、学情报表与诊断报告，并可在家庭内部多设备共享同一份数据。',
  '数据仅存储在自有的阿里云函数计算与 OSS 中，通过家庭口令控制访问；',
  '不收集与服务无关的个人敏感信息，不接入支付、社交、广告或第三方统计，',
  '不向任何第三方共享数据。仅添加家人作为体验成员使用。'
].join('');

function getPublicIp() {
  return new Promise((resolve) => {
    const req = https.get('https://ifconfig.me/ip', { timeout: 4000 }, (res) => {
      let buf = '';
      res.on('data', (d) => { buf += d; });
      res.on('end', () => resolve(buf.trim() || '(获取失败)'));
    });
    req.on('error', () => resolve('(获取失败)'));
    req.on('timeout', () => { req.destroy(); resolve('(获取失败)'); });
  });
}

function findKey(appid) {
  const exact = path.join(SECRETS, `private.${appid}.key`);
  if (fs.existsSync(exact)) return exact;
  if (!fs.existsSync(SECRETS)) return null;
  const hit = fs.readdirSync(SECRETS).find((f) => /^private\..*\.key$/.test(f));
  return hit ? path.join(SECRETS, hit) : null;
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]);
    return;
  }

  const cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
  const appid = cfg.appid;
  const keyPath = findKey(appid);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const version = args.version || pkg.version || '1.0.0';
  const desc = args.desc || DEFAULT_DESC;

  console.log('=== 小程序上传自检 ===');
  console.log('AppID      :', appid);
  console.log('项目路径   :', ROOT);
  console.log('小程序根   :', cfg.miniprogramRoot);
  console.log('密钥文件   :', keyPath ? path.relative(ROOT, keyPath) : '❌ 未找到');
  console.log('版本       :', version);
  console.log('备注长度   :', desc.length, '字符');
  console.log('robot      : 1（固定，体验版二维码保持不变）');

  let ci;
  try {
    ci = require('miniprogram-ci');
    console.log('miniprogram-ci:', require('miniprogram-ci/package.json').version);
  } catch (e) {
    console.error('\n❌ 未安装 miniprogram-ci，请先执行：npm install --no-save miniprogram-ci');
    process.exitCode = 1;
    return;
  }
  if (!keyPath) {
    console.error('\n❌ 缺少上传密钥。请放到 .secrets/private.' + appid + '.key');
    process.exitCode = 1;
    return;
  }

  // 自查：密钥绝不能被打进小程序代码包
  const leaked = fs.readdirSync(path.join(ROOT, cfg.miniprogramRoot)).filter((f) => f.endsWith('.key'));
  if (leaked.length) {
    console.error('\n❌ 小程序打包根目录存在密钥文件，会被上传：', leaked.join(', '));
    process.exitCode = 1;
    return;
  }
  console.log('密钥泄漏检查: OK（miniprogram/ 下无 .key）');

  if (args.check) {
    console.log('\n✅ --check 自检通过，未联网、未上传');
    return;
  }

  const ip = await getPublicIp();
  console.log('当前出口 IP :', ip, '（需与公众平台 IP 白名单一致，或已关闭白名单限制）');

  const project = new ci.Project({
    appid,
    type: 'miniProgram',
    projectPath: ROOT,
    privateKeyPath: keyPath,
    ignores: ['node_modules/**/*', '.secrets/**/*', '.git/**/*', '.workbuddy/**/*']
  });

  const setting = { useProjectConfig: true };

  if (args.preview) {
    const dest = path.join(ROOT, '.secrets', 'preview-qrcode.png');
    console.log('\n=== 生成预览二维码 ===');
    await ci.preview({
      project,
      version,
      desc,
      setting,
      robot: 1,
      qrcodeFormat: 'image',
      qrcodeOutputDest: dest
    });
    console.log('✅ 预览二维码：', path.relative(ROOT, dest), '（临时码，会过期）');
    return;
  }

  console.log('\n=== 开始上传 ===');
  const result = await ci.upload({
    project,
    version,
    desc,
    setting,
    robot: 1,
    onProgressUpdate: (task) => {
      if (task && task.status) {
        process.stdout.write(`  上传进度：${task.status}${task.progress ? ' ' + task.progress + '%' : ''}\r`);
      }
    }
  });
  process.stdout.write('\n');
  console.log('✅ 上传完成，包信息：', JSON.stringify(result && result.subPackageInfo || []));
  console.log('');
  console.log('下一步：公众平台 → 管理 → 版本管理 → 把该开发版本「选为体验版本」。');
  console.log('首次选过之后，因 robot 固定为 1，后续本脚本上传会自动成为体验版，二维码不变。');
}

main().catch((err) => {
  console.error('\n❌ 失败：', err && err.message ? err.message : err);
  const msg = String((err && err.message) || err);
  if (/ip|白名单|whitelist|911|40001|401/i.test(msg)) {
    console.error('提示：多半是 IP 白名单未包含当前出口 IP，去公众平台更新白名单或关闭限制。');
  }
  process.exitCode = 1;
});
