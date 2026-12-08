# Lumen Workbench

> 自托管个人数字工具中枢 · 零信任加密保险库 · AI 测联与多协议额度雷达 · 离线百宝箱

基于 **React 19 + Vite 6 + Tailwind CSS v4 + 原生零依赖 Node.js 后端** 构建的一站式自托管工作台。后端无第三方数据库依赖，全部状态与密文以严格权限原子落盘，轻量适合低配 VPS、家庭服务器或 Docker 单容器部署。

---

## 核心功能模块

### 1. 🔐 零信任加密保险库（Secret Vault）
- **密码与密钥文件双形态托管**：支持管理各类面板/服务器/API 凭据（含自定义敏感附加字段），以及拖拽上传或文本粘贴 `.pem`、`id_ed25519`、`.pub`、`.key`、`.crt`、`.p12`、`.json`、`.env` 等密钥文件（单文件上限 512 KB，自动计算 SHA-256 指纹）。
- **独立主密码 + 认证加密**：使用与工作台登录密码相互隔离的独立主密码（≥12 位），通过 `scrypt(N=32768, r=8, p=1)` 派生 256 位密钥并以 `AES-256-GCM`（含 AAD 绑定）加密存储于独立密文文件 `data/secret-vault.enc.json`（`0600` 权限）。
- **零明文持久化与物理隔离**：主密码永不落盘；密文与 `workbench-state.json`、`/api/state` 及浏览器 `localStorage` 彻底物理隔离。
- **内存按需解密与防肩窥**：解锁后的密钥仅驻留进程内存，支持 **15 分钟空闲自动上锁**、**60 分钟强制过期**、一键清零内存密钥、列表默认脱敏掩码、单条解密后 60 秒自动隐藏、复制后 30 秒自动清空剪贴板、内置 24 位强密码生成器、密文冷备份下载及元数据审计日志。

### 2. 🛡️ 工作台 8 层纵深防泄露加固
- **全量 `/api/*` 默认拒绝鉴权**：除 `/api/health`、登录入口与 OAuth 回调外，所有接口未鉴权统一返回 `401`。
- **双层防爆破滑窗限流**：工作台登录（10 分钟 8 次锁定 15 分钟）与保险库解锁（15 分钟 5 次锁定 30 分钟）均内置独立 IP 计数与延时退避。
- **CSRF 同源强校验**：所有状态修改类 `/api/*` 请求强制校验 `Origin` / `Referer` 同源，跨站伪造返回 `403`。
- **严格安全响应头与 CSP**：全局下发 `X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、`Permissions-Policy`、`Content-Security-Policy (script-src 'self'; frame-ancestors 'none')`，所有 `/api/*` 强制 `Cache-Control: no-store`。
- **防 SSRF 与敏感日志清洗**：`/api/ai-proxy` 拦截回环/私网/IPv4-mapped IPv6/云元数据地址；请求日志自动脱敏私钥块、`ya29.`、`1//0`、`GOCSPX-`、`sk-`、`Bearer` 等凭据特征；禁用 URL `?token=` 传参。
- **应急会话全清**：支持在安全态势面板一键「踢出全部设备」，瞬间轮换 `sessionSecret` 并销毁所有已解锁保险库内存密钥。

### 3. 🤖 AI 接口测联与流式对话实验室
- 兼容 **OpenAI (`/v1/models`、`/v1/chat/completions`)** 与 **Anthropic 原生 (`/v1/messages`)** 双协议，内置防跨域服务端代理。
- 支持一键拉取模型列表、渠道并发测活、SSE 流式对话、推理思维链折叠展示、Zen 全屏专注模式与 Markdown 导出。
- 可选对接远程 Claude / Gemini CLI 桥接服务（参见 `scripts/gemini-bridge/server.py`）。

### 4. 📊 多协议 AI 账号额度与用量雷达
- 内置服务端真实探测与 HTTP 代理隧道支持，覆盖 Gemini OAuth / API Key、Claude Code OAuth、ChatGPT/Codex OAuth、GitHub Copilot、WorkBuddy、Magpie、DeepSeek、OpenRouter、Moonshot、SiliconFlow、OneAPI/NewAPI 等协议。
- 支持后台定时巡检、阈值预警 Webhook 推送（Telegram / 飞书 / 钉钉 / 企业微信 / Bark / 自定义 Webhook）、请求追踪与成本用量统计。

### 5. 🧰 离线百宝箱、IP 质量体检与效率工具
- **8 款零上传本地工具**：JSON 格式化校验、Base64/URL/JWT/SHA-256、Unix 时间戳转换、正则实验室、强密码与 UUID 生成器、纯浏览器 Canvas 图像压缩转码、WCAG 配色与对比度检测、文本处理。
- **IP 质量在线体检 & 精选 Linux 运维脚本库**：一键查询 IP 归属、ASN 与风险画像，内置常用服务器体检与调优脚本参数拼装。
- **聚合起始页、指令片段夹、可视化工作流与 Markdown 评测志**：支持 `⌘K` 全局检索、今日待办、多主题氛围切换与自定义站点配置。

---

## 快速开始

### 环境要求
- **Node.js >= 20**（推荐 Node 22 LTS）
- 或 **Docker + Docker Compose**

### 方式一：本地开发 / Node 直接运行

```bash
git clone https://github.com/<your-username>/lumen-workbench.git
cd lumen-workbench

cp .env.example .env
npm install

# 开发模式（Vite 前端 + 内置代理中间件）
npm run dev

# 生产构建与启动（默认监听 127.0.0.1:3080）
npm run build
npm start
```

### 方式二：Docker Compose 部署（推荐）

```bash
cp .env.example .env
# 按需编辑 .env 设置 WORKBENCH_PASS 等可选参数
mkdir -p ./data && chown -R 1000:1000 ./data && chmod 700 ./data
docker compose up -d --build
```

服务默认仅绑定 `127.0.0.1:3080`，数据持久化在 `./data` 目录（容器以非 root `node` UID `1000` 运行，因此宿主机挂载目录需归属 `1000:1000` 且权限为 `700`）。

---

## 生产环境反向代理配置（重要）

为保障 HTTPS 传输加密，并防止客户端伪造 `X-Forwarded-For` 绕过防爆破限流，请务必在反代中将真实来源 IP 覆写为 `$remote_addr`：

### Caddy 示例

```caddyfile
desk.example.com {
    encode gzip zstd
    reverse_proxy 127.0.0.1:3080 {
        header_up X-Real-IP {remote_host}
        header_up X-Forwarded-For {remote_host}
    }
}
```

### Nginx / OpenResty 示例

```nginx
location / {
    proxy_pass http://127.0.0.1:3080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_read_timeout 600s;
}
```

---

## 首次使用安全检查清单

1. **开启工作台密码锁**：打开网页 → 点击顶部右侧 **「云同步 / 锁图标」状态按钮** → 开启云端访问密码锁（要求 ≥12 位强密码），或在 `.env` 中配置 `WORKBENCH_PASS`。
2. **初始化加密保险库**：点击底部 Dock 栏 **「保险库」**，设置一把与工作台密码完全不同的 ≥12 位独立主密码。
3. **做好密文冷备份**：定期在保险库界面点击「密文备份」下载 `.enc.json` 文件离线保存；请牢记主密码，主密码丢失将无法恢复密文内容。

---

## 许可证

本项目基于 [MIT License](./LICENSE) 开源。
