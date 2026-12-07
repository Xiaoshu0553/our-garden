# 自托管与运行

完整部署步骤见 [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md)，桌宠使用与打包见 [COMPANION.md](COMPANION.md)。

支持两种运行方式：

- 原生 Node.js 24 + systemd，由已有 Nginx 提供 HTTPS。
- Docker Compose，可搭配 Caddy 或已有 Nginx。

部署模板位于 `deploy/`，请把 `PUBLIC_ORIGIN` / `SITE_DOMAIN` 替换为自己的实际访问域名。桌面端可在设置中连接自己的 HTTPS 服务。

升级前执行一致性备份。数据库、备份、账号凭据和部署私钥属于运行数据，不随源码或安装包分发。

## 发布安装包

在根目录和 `desktop/package.json` 中同步版本号，并添加对应的 `docs/releases/<版本>.md`。推送同版本的 `v<版本>` 标签后，GitHub Actions 会构建并校验 Android、Windows 和两个 Mac 安装包，通过后一起发布。`release/**` 分支用于生成待发布草稿。

Android 构建使用仓库的 `ANDROID_SIGNING_KEY_BASE64` 和 `ANDROID_SIGNING_PASSWORD` Actions secrets。继续使用原有签名证书，已安装的 APK 才能覆盖更新。

运行 `node server.mjs` 的服务定期从 GitHub 读取稳定版本的发布信息，验证安装包地址、大小和 SHA-256，并将最近可用版本写入私有数据目录。网站下载页和 Android、桌宠客户端都读取该版本信息。服务程序本身的升级按上面的部署说明执行。

### 在服务器保留安装包

给服务配置 `GITHUB_RELEASE_MIRROR=true` 后，后台会依次下载发布清单中的安装包，检查实际大小及 SHA-256 后写入 `$DATA_DIR/release-assets`。网站优先提供已校验的文件。同步期间或 GitHub 个别包暂时不可用时，下载链接会跳转到同版本的官方 GitHub 文件。已有桌面客户端仍使用兼容的更新清单。

预留至少 2 GiB 给镜像，或按磁盘容量设置 `GITHUB_RELEASE_MIRROR_MAX_BYTES`。默认保留最近两个版本，可用 `GITHUB_RELEASE_MIRROR_RETAINED_VERSIONS` 调整。旧版本在触及容量上限时提前清理。

用 `curl -I https://你的域名/download/android` 检查 Android 安装包。返回 `200` 表示站点可直接提供已校验的文件，`302` 表示继续走 GitHub。同样可检查 `/download/windows`、`/download/windows-portable`、`/download/mac-apple-silicon` 和 `/download/mac-intel`。固定版本链接格式为 `/download/releases/v<版本>/<官方文件名>`，也支持断点续传。

0.3 增加多小花园隔离和伴侣邀请。旧版的两个账号及其项目会保留在原来的小花园；已有新注册账号时，不能直接使用缺少隔离能力的旧后端读取同一数据库。
