# v1.5 · GitHub 登录与自动云存档

> v1.6 仍保留这里的**个人私有库模式**，入口在「存档与设置 → 高级：个人同步」。它不是面向所有访客的通用登录。公开作品默认免注册，本机使用 IndexedDB；多人账号服务是独立模式与部署配置，见 [v1.6说明](PUBLIC-EDITION.md)。

## 当前状态

前端、GitHub App 登录服务、设备记忆、加密合并和一次性部署向导已实现。公开游戏仍然是 GitHub Pages；它不能运行登录后端。**只有完成下面的一次性管理员设置后，真实账号才能登录与自动同步。** 未提供共享账号或把电脑 CLI 的广权限 GitHub 令牌嵌进网页。

本轮已用模拟 GitHub、独立浏览器、Node SQLite、真实本地 Cloudflare workerd/SQLite 验证协议与界面。没有替用户注册 GitHub App、创建 Cloudflare 账号、确认权限或提交个人学习档案。

## 以后玩游戏怎么用

1. 点击「同步与设置 → 使用 GitHub 登录」。
2. 首次授权选择 **Only select repositories → wanxiang-vault**，不要选所有仓库。
3. 第一次在设备输入存档口令；新档还需再输入一次，避免设错。
4. 自己的电脑/手机可以勾选「信任此设备」。之后打开会自动解锁与同步，最长保持30天；到期再登录。
5. 第二台设备登录同一 GitHub 账号，输入同一个存档口令。令牌不再由你手动创建或填写。

任务提交后约1.8秒开始同步，页面打开时每60秒检查、回到前台再检查。离线继续保存在本机，恢复网络后合并。锁屏或关闭应用时不承诺后台上传。

如果浏览器仍声称在线但服务实际无法连接，前台15秒后自动重试；界面写「无法连接云端 · 本机已保存」，不会假装同步成功。切换到其他页面时，不因云状态刷新打断正在输入的探索。

## 一次性管理员设置：本机向导

需要 GitHub 已登录的 `gh`、Node22.13+、固定版 Wrangler 4.169.1，以及自己的 Cloudflare 账号。Cloudflare Free plan支持 SQLite-backed Durable Objects；本应用没有升级付费计划的代码，达到免费额度时可能失败，不能保证永久免费或无限使用。

安装部署工具只用于管理员，不成为游戏运行依赖：

```sh
npm install --no-save --package-lock=false wrangler@4.169.1
npm run cloud:setup -- --wrangler ./node_modules/wrangler/bin/wrangler.js
```

打开向导打印的 `http://127.0.0.1:4329`。它只监听本机回环，四个步骤明确分开：

### 1. 注册 GitHub App

点击注册按钮，GitHub 表单预填：

- 个人私有 GitHub App，主页及用户登录回调 `https://yiy1x.github.io/wanxiang-archive/`。
- 仓库 Contents 读写、Metadata 只读；没有 workflow、issues、邮件或全部仓库OAuth scope。
- Webhook关闭，不需要给服务器私钥。
- 临时注册回调返回本机向导；验证随机state后，由本机兑换 client ID/secret。

注册的最终按钮由你本人点击。安装 App 时 **只选 wanxiang-vault**。向导不保存不需要的 App 私钥或 Webhook secret。

### 2. 登录 Cloudflare

先通过向导里的稳定链接登录或注册 Cloudflare，再回到向导点击「我已登录，打开 Cloudflare 授权」。此时才启动 `wrangler login --browser=false`，生成后自动进入官方授权页，需在两分钟内完成；超时回向导重开即可，不需要在聊天里传送密码或令牌。

向导显式限定 `account:read`、`user:read`、`workers_scripts:write`，Wrangler另附正常续期需要的 `offline_access`。不使用工具默认的账单、邮件、域名及其他产品写权限。Workers 脚本管理仍是账号范围，并非限制为一项Worker；向导的部署命令只针对独立的万象同步服务。账号注册、授权和付费变更都不能由页面静默完成。首次使用 Cloudflare Workers 的账号可能需要先在控制台开通自己的 `workers.dev` 子域名。

### 3. 部署独立服务

你点击确认后，会创建名称带账号编号和随机后缀的独立 Worker（`wanxiang-cloud-编号-随机值`）与 SQLite-backed Durable Object，避免覆盖同名项目。向导会保存名称，重试只更新自己的这个服务。并上传以下两项服务端secret：

- GitHub App `client secret`，用于交换和刷新用户token。
- 随机32字节会话加密密钥。

用户/仓库数字编号和client ID作为非敏感配置上传；服务端锁定这个账号和这一个私有库。向导读取仓库元数据，不读笔记正文。**不会上传学习口令、模型API Key或个人存档。** 会话secret经过stdin交给Wrangler，不出现在命令参数和终端输出。

服务配置检查通过后，显示HTTPS `workers.dev`地址。服务只允许游戏来源的API调用，不代理任意URL。

### 4. 关联公开游戏

确认后，为 `yiy1x/wanxiang-archive` 设置仓库变量 `WANXIANG_CLOUD_ORIGIN`（仅公开HTTPS根地址），触发 `verify.yml`。自动测试成功后发布前端。

网站地址不变。以后每台设备都不必填服务地址；首页仍保持简洁。如果尚未关联，可在游戏里打开「服务设置」手动选自有HTTPS服务，不在地址里放密钥。

### 本机私密文件

向导把 App client ID/secret、会话密钥和服务地址保存在 `.local/cloud-setup.json`，目录700、文件600，且整目录被Git忽略。它是管理员部署配置，**不是个人学习存档**；请不要发到聊天、提交Git或放到公共同步目录。Wrangler自己管理的Cloudflare凭证由工具保存，不由游戏读取。

向导可以重开继续未完成的步骤。用 `--dry-run` 仅演示界面，不能注册、登录或部署；已经存在的私密配置不会被演示读入。端口可用 `WANXIANG_SETUP_PORT` 改变，注册回调需要向导保持运行。

## 手动部署（备用）

`cloud/wrangler.toml`包含独立 Worker 和SQLite Durable Object定义。在环境中准备：

| 配置 | 用途 |
|---|---|
| `WANXIANG_WEB_URL` | 固定游戏根URL，末尾含`/`，不带query/hash |
| `WANXIANG_USER_ID` | 档案所有者的GitHub数字ID |
| `WANXIANG_REPO_ID` | 私有存档库固定数字ID |
| `WANXIANG_VAULT_NAME` | `wanxiang-vault` |
| `WANXIANG_CLIENT_ID` | GitHub App client ID |
| `WANXIANG_APP_SLUG` | 安装入口的App slug，可选 |
| `WANXIANG_CLIENT_SECRET` | 仅服务端secret |
| `WANXIANG_SESSION_KEY` | 随机32字节的base64，仅服务端secret |

发布配置用Wrangler `--var`；secret用 `wrangler secret bulk` 的stdin，不要写进TOML或命令参数。不要混用旧OAuth App：服务只接受GitHub App的 `ghu_` user token和`ghr_` refresh token。安装范围必须为“selected”，且列表里只有预设存档库；多仓库、公开仓库、错误账号都会拒绝。

Node 本机服务也可加载同样环境变量后 `npm start`，将加密会话存 `.local/cloud-sessions.sqlite`。本机地址只能在这台电脑使用；手机需要部署后的HTTPS后端，手机的127.0.0.1不是电脑。

## 安全设计与限制

### 登录与权限

- PKCE S256，随机state在客户端会话和服务端一次性记录中绑定，10分钟过期；错误state、错verifier、重复code不兑换。
- 浏览器只拿本应用随机会话凭证，不拿GitHub token/refresh token。登录跳转后立即清除URL中的code/state。
- 服务端token使用AES-GCM加密后持久化，绑定游戏URL、client ID、账号ID、仓库ID和会话键；更换服务密钥后旧会话失效。
- GitHub用户token到期自动刷新并持久保存新refresh token。同一个会话的并发刷新串行，退出不会复活旧会话。
- 服务只访问GitHub固定API、固定私有库和 `save.v1.enc.json`。每次同步重新确认安装仍仅选定存档库，库仍私有、编号正确且可写；不请求任意路径，也不删除文件。
- Worker不支持`redirect:'error'`，因此手动拒绝所有3xx，不跟随未知目标。来源校验、JSON限制、登录/会话速率限制、每日过期数据清理均实现。

### 存档与可信设备

- 沿用旧版PBKDF2-SHA256 310000次与AES-GCM加密格式；SHA条件写入，冲突重读合并，最多4次。旧密码不匹配时停止，不创建新档覆盖。
- 首次云端读取失败时只能重试，不能跳过新档两次口令确认；以前存在的云档突然消失时停止，需本人重新确认才能建档，不自动重建。
- 口令仅在设备上导入不可直接导出的WebCrypto密钥；**不发给后端、不存成localStorage字符串**。
- 勾选信任设备后，IndexedDB保存不可导出的解锁CryptoKey、包装本应用会话的CryptoKey及加密后的随机凭证。未勾选时只保留本页；刷新后重新登录。
- 这不是硬件保险箱。拥有设备访问权或同源脚本的人可能调用密钥、读取本机记录和解密凭证。设备信任降低了反复解锁的摩擦，也降低了共享设备的隔离性；公用设备不要勾选。
- WebCrypto不可导出不等于防XSS；页面使用自身脚本、无远程模型Key、无第三方运行依赖。首次真实授权仍必须本人核查。
- 信任最长30天，不承诺无限自动登录。清理存储、注销App、账号撤销授权或换服务配置后要重新登录。

### 退出、恢复与同步

- 「退出并忘记此设备」删除本浏览器信任条目、停止同步、注销当前服务端会话，不删学习记录、云存档或其他设备。
- 同浏览器其他标签接收退出通知并停止使用旧会话。断网退出时先本机忘记，网络回来再重试注销；若关闭页面导致重试未完成，服务端会话最长30天自动到期。
- 已被GitHub服务器接收的写入不能保证撤回，退出只阻止未发送的后续请求。
- GitHub存档正文是密文，但长度、提交时间、库元数据仍可见。登录服务能看到账号、仓库和密文，不能以此宣称完全匿名。
- 口令遗失无法恢复，密钥只在某台设备并不替代独立加密备份。950KB云存档上限及本机20000事件/浏览器配额限制不变。
- 关闭/锁屏后不能保证后台上传；PWA不是原生系统同步服务。移动视口不等于iPhone Safari真机验收。

## 来源

- [GitHub App user access tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)：PKCE、callback、token字段与最小权限；请求offline_access用于获取expiring token，不是请求全部仓库权限。
- [Refreshing user access tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens)：8小时access/6个月refresh默认值，刷新后旧token失效。
- [GitHub App manifest](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest)：一次性注册预填、随机state和本机换取配置。
- [Cloudflare Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)：Free plan仅支持SQLite-backed DO及每日限额；并非本应用的永久免费保证。
- [SQLite-backed storage API](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)：事务一致存储、SQL接口和清理方式。

## 本轮验证

已执行：93项单元/协议与向导隔离测试、三内核（Chromium/WebKit/Firefox）模拟OAuth/加密同步/真实断服离线重开、错误口令不写入、可信设备重载、临时设备刷新、15秒断连自动重试、并发冲突合并、退出跨标签、GitHub撤销、本地Cloudflare Workerd+SQLite、旧手动令牌和旧存档回归，以及完整 1 小时全量轮测与多引擎同步长测（详见 [验证记录](VERIFICATION.md)）。

**未用真实账号注册 GitHub App、授权或部署 Cloudflare，不把模拟通过写成实际手机已连接。**
