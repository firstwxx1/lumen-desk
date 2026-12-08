/**
 * 精选 Linux VPS IP 质量体检、三网回程、流媒体/AI 解锁、综合跑分与系统调优脚本库
 * 所有命令均基于公开权威开源仓库官方入口核验，支持参数动态拼装与一键复制。
 */

export const VPS_SCRIPT_CATEGORIES = [
  '全部',
  'IP 质量',
  '网络回程',
  '流媒体 & AI 解锁',
  '综合跑分',
  '系统调优',
];

export const VPS_SCRIPTS = [
  {
    id: 'vps-ipquality',
    name: 'IPQuality · IP 质量体检脚本',
    author: 'xykt/IPQuality',
    repo: 'https://github.com/xykt/IPQuality',
    category: 'IP 质量',
    badge: '最常用',
    color: '#10B981',
    supportsProxy: true,
    desc: '一站式检测 IP 基础归属、原生/广播属性、多库风控风险分（Scamalytics / IPQS / ipapi.is / AbuseIPDB）、流媒体与 AI 解锁、邮局 25 端口连通性。',
    variants: [
      { id: 'default', label: '双栈默认', cmd: 'bash <(curl -Ls IP.Check.Place)' },
      { id: 'v4', label: '仅 IPv4 (-4)', cmd: 'bash <(curl -Ls IP.Check.Place) -4' },
      { id: 'v6', label: '仅 IPv6 (-6)', cmd: 'bash <(curl -Ls IP.Check.Place) -6' },
      { id: 'en', label: '英文输出 (-E)', cmd: 'bash <(curl -Ls IP.Check.Place) -E' },
      { id: 'json', label: 'JSON 输出 (-j)', cmd: 'bash <(curl -Ls IP.Check.Place) -j' },
    ],
    buildWithProxy: (baseCmd, proxy) => `${baseCmd} -x ${proxy}`,
    tags: ['IP纯净度', '欺诈分', '原生IP', '邮局25端口'],
    note: '支持点击上方「代理参数」填入 socks5:// 或 http://，直接对落地代理节点做体检。',
  },
  {
    id: 'vps-nodequality',
    name: 'NodeQuality · 节点全能体检',
    author: 'LloydAsp/NodeQuality',
    repo: 'https://github.com/LloydAsp/NodeQuality',
    category: 'IP 质量',
    badge: '综合报告',
    color: '#0EA5E9',
    desc: '整合服务器硬件基准、IPQuality 纯净度体检与 NetQuality 三网回程测速，生成可直接发论坛/文档的清爽报告。',
    variants: [
      { id: 'default', label: '一键全量体检', cmd: 'bash <(curl -sL https://run.NodeQuality.com)' },
    ],
    tags: ['硬件+IP+网络', '一键报告', 'NodeSeek 标配'],
    note: '新买 VPS 开机验收一台顶三台，跑完即可给出完整硬件 + IP + 线路画像。',
  },
  {
    id: 'vps-quick-ip-curl',
    name: '双栈出口 IP & 风险 JSON 秒查',
    author: 'Zero-Install One-Liner',
    repo: '',
    category: 'IP 质量',
    badge: '零依赖',
    color: '#14B8A6',
    supportsProxy: true,
    desc: '无需下载任何远程脚本，纯 curl 2 秒内输出本机 IPv4/IPv6 地址、ASN、数据中心/VPN/代理风险标记。',
    variants: [
      {
        id: 'dual',
        label: '双栈 + 风险信息',
        cmd: 'echo "IPv4: $(curl -4fsS --max-time 4 https://api.ip.sb/ip || echo N/A)" && echo "IPv6: $(curl -6fsS --max-time 4 https://api.ip.sb/ip || echo N/A)" && curl -fsS --max-time 5 https://api.ipquery.io/ && echo',
      },
      {
        id: 'cf-trace',
        label: 'Cloudflare Trace',
        cmd: 'curl -fsS --max-time 5 https://www.cloudflare.com/cdn-cgi/trace',
      },
    ],
    buildWithProxy: (baseCmd, proxy) => `curl -fsS --max-time 6 -x ${proxy} https://api.ipquery.io/ && echo`,
    tags: ['秒出结果', '无脚本依赖', '排障常用'],
    note: '排查分流 / mihomo / WARP 出口是否生效时的最快验证命令。',
  },
  {
    id: 'vps-netquality',
    name: 'NetQuality · 网络质量体检脚本',
    author: 'xykt/NetQuality',
    repo: 'https://github.com/xykt/NetQuality',
    category: '网络回程',
    badge: '权威线路',
    color: '#6366F1',
    desc: '检测 BGP 邻居信息、大陆三网（电信/联通/移动）回程路由、全国延迟丢包与国际互联测速，精准识别 CN2 GIA / 9929 / CMIN2。',
    variants: [
      { id: 'default', label: '标准全测', cmd: 'bash <(curl -Ls Net.Check.Place)' },
      { id: 'v4', label: '仅 IPv4 (-4)', cmd: 'bash <(curl -Ls Net.Check.Place) -4' },
      { id: 'v6', label: '仅 IPv6 (-6)', cmd: 'bash <(curl -Ls Net.Check.Place) -6' },
      { id: 'latency', label: '仅测延迟 (-P)', cmd: 'bash <(curl -Ls Net.Check.Place) -P' },
      { id: 'route', label: '完整路由 (-R)', cmd: 'bash <(curl -Ls Net.Check.Place) -R' },
    ],
    tags: ['三网回程', 'BGP', '延迟丢包', '国际互联'],
    note: 'IPQuality 同作者出品，排查晚高峰抖动与跨境线路优劣的首选。',
  },
  {
    id: 'vps-backtrace',
    name: 'Backtrace · 三网回程路由秒测',
    author: 'zhanghanyun/backtrace',
    repo: 'https://github.com/zhanghanyun/backtrace',
    category: '网络回程',
    badge: '3 秒出结果',
    color: '#3B82F6',
    desc: '极速并发探测国内电信/联通/移动/教育网北上广深核心节点回程，直接标注 163 / CN2 GT / CN2 GIA / 4837 / 9929 / CMI / CMIN2。',
    variants: [
      {
        id: 'default',
        label: '一键秒测',
        cmd: 'curl https://raw.githubusercontent.com/zhanghanyun/backtrace/main/install.sh -sSf | sh',
      },
    ],
    tags: ['极速', 'CN2 GIA 识别', '9929', 'CMIN2'],
    note: '只需几秒就能看清三网回程是不是优化线路，轻量无残留。',
  },
  {
    id: 'vps-nexttrace',
    name: 'NextTrace · 可视化路由追踪',
    author: 'nxtrace/NTrace-core',
    repo: 'https://github.com/nxtrace/NTrace-core',
    category: '网络回程',
    badge: '排障神器',
    color: '#8B5CF6',
    supportsTargetIp: true,
    desc: '新一代 Go 编写的开源路由追踪工具，内置高精度地理位置与 ASN 库，支持 ICMP/TCP/UDP 与三网快速回程追踪。',
    variants: [
      { id: 'install', label: '一键安装', cmd: 'curl -sL nxtrace.org/nt | bash' },
      { id: 'tiny', label: 'Tiny 精简安装', cmd: 'curl -sL nxtrace.org/nt | bash -s -- --flavor tiny' },
      { id: 'fast', label: '快速三网回程', cmd: 'nexttrace --fast-trace' },
      { id: 'trace', label: '追踪目标 IP', cmd: 'nexttrace 1.1.1.1' },
    ],
    buildWithTargetIp: (baseCmd, targetIp, variantId) =>
      variantId === 'trace' ? `nexttrace ${targetIp}` : baseCmd,
    tags: ['Traceroute', 'TCP/ICMP', 'MTR'],
    note: '在上方输入目标 IP 或域名后，切换到「追踪目标 IP」会自动带入目标地址。',
  },
  {
    id: 'vps-unlock-lmc999',
    name: 'RegionRestrictionCheck · 流媒体 & AI 解锁',
    author: 'lmc999/RegionRestrictionCheck',
    repo: 'https://github.com/lmc999/RegionRestrictionCheck',
    category: '流媒体 & AI 解锁',
    badge: '经典必备',
    color: '#EC4899',
    desc: '检测 Netflix、Disney+、YouTube Premium、TikTok、ChatGPT、Claude、Gemini、Spotify 等数十项主流流媒体与 AI 平台地区解锁状态。',
    variants: [
      { id: 'default', label: '交互式默认', cmd: 'bash <(curl -L -s check.unlock.media)' },
      { id: 'v4', label: '仅 IPv4 (-M 4)', cmd: 'bash <(curl -L -s check.unlock.media) -M 4' },
      { id: 'v6', label: '仅 IPv6 (-M 6)', cmd: 'bash <(curl -L -s check.unlock.media) -M 6' },
      { id: 'zh', label: '中文输出 (-E zh)', cmd: 'bash <(curl -L -s check.unlock.media) -E zh' },
    ],
    tags: ['Netflix', 'Disney+', 'ChatGPT', 'Claude', 'Gemini'],
    note: '最经典的媒体/AI 解锁检测脚本，支持区分原生解锁与 DNS 解锁。',
  },
  {
    id: 'vps-unlock-1stream',
    name: '1-Stream 流媒体解锁（社区重构版）',
    author: '1-stream/RegionRestrictionCheck',
    repo: 'https://github.com/1-stream/RegionRestrictionCheck',
    category: '流媒体 & AI 解锁',
    badge: '重构维护',
    color: '#F43F5E',
    desc: '基于 RegionRestrictionCheck 深度重构并持续更新规则库，针对新平台与地区限制识别更准确。',
    variants: [
      {
        id: 'default',
        label: '一键运行',
        cmd: 'bash <(curl -L -s https://github.com/1-stream/RegionRestrictionCheck/raw/main/check.sh)',
      },
    ],
    tags: ['流媒体', '规则更新快', '多地区'],
    note: '可与 lmc999 版交叉验证，避免单一接口误判。',
  },
  {
    id: 'vps-ai-egress-probe',
    name: 'AI 平台（OpenAI / Claude / Gemini）出口连通速测',
    author: 'Zero-Install One-Liner',
    repo: '',
    category: '流媒体 & AI 解锁',
    badge: 'AI 专线',
    color: '#F59E0B',
    supportsProxy: true,
    desc: '2 秒实测当前 VPS（或指定代理）访问 OpenAI、Anthropic Claude、Google Gemini 与 Cloudflare Trace 地区状态码与延迟。',
    variants: [
      {
        id: 'default',
        label: '三巨头一键测',
        cmd: 'for u in https://api.openai.com/v1/models https://api.anthropic.com/v1/messages https://generativelanguage.googleapis.com/v1beta/models https://chatgpt.com/cdn-cgi/trace; do printf "%-56s " "$u"; curl -s -o /dev/null --max-time 6 -w "HTTP %{http_code} · %{time_starttransfer}s\\n" "$u"; done',
      },
    ],
    buildWithProxy: (baseCmd, proxy) =>
      `for u in https://api.openai.com/v1/models https://api.anthropic.com/v1/messages https://generativelanguage.googleapis.com/v1beta/models https://chatgpt.com/cdn-cgi/trace; do printf "%-56s " "$u"; curl -s -o /dev/null --max-time 6 -x ${proxy} -w "HTTP %{http_code} · %{time_starttransfer}s\\n" "$u"; done`,
    tags: ['OpenAI', 'Claude', 'Gemini', 'TTFB'],
    note: 'HTTP 401/403(缺Key) 通常代表网络已通且未封 IP；HTTP 403 Cloudflare 拦截或超时则需换出口。',
  },
  {
    id: 'vps-goecs',
    name: '融合怪 ECS · 全能服务器评测',
    author: 'oneclickvirt/ecs',
    repo: 'https://github.com/oneclickvirt/ecs',
    category: '综合跑分',
    badge: '全能王者',
    color: '#E04F33',
    desc: '集 CPU/内存/磁盘跑分、IP 质量检测、流媒体解锁、三网回程与带宽测速于一体的中文全能评测脚本（官方推荐无依赖 Go 版）。',
    variants: [
      {
        id: 'go',
        label: 'Go 重构版（推荐）',
        cmd: 'export noninteractive=true && curl -L https://raw.githubusercontent.com/oneclickvirt/ecs/master/goecs.sh -o goecs.sh && chmod +x goecs.sh && ./goecs.sh install && goecs',
      },
      {
        id: 'shell',
        label: '经典 Shell 版',
        cmd: 'curl -L https://github.com/spiritLHLS/ecs/raw/main/ecs.sh -o ecs.sh && chmod +x ecs.sh && bash ecs.sh',
      },
    ],
    tags: ['Go 无依赖', '硬件+IP+回程', '非 root 可跑'],
    note: '支持单测单项或全量跑分，输出结果自带排版适合归档留存。',
  },
  {
    id: 'vps-yabs',
    name: 'YABS · 国际标准硬件 & 磁盘跑分',
    author: 'masonr/yet-another-bench-script',
    repo: 'https://github.com/masonr/yet-another-bench-script',
    category: '综合跑分',
    badge: '国际标准',
    color: '#D97706',
    desc: '国外 VPS 社区公认基准：使用 fio 测 4K/64K/512K/1M 随机读写、iperf3 测全球网络、Geekbench 6 测单核/多核 CPU 性能。',
    variants: [
      { id: 'full', label: '完整跑分', cmd: 'curl -sL yabs.sh | bash' },
      { id: 'skip-gb', label: '跳过 Geekbench (-g)', cmd: 'curl -sL yabs.sh | bash -s -- -g' },
      { id: 'skip-net', label: '跳过测速 (-i)', cmd: 'curl -sL yabs.sh | bash -s -- -i' },
      { id: 'skip-disk', label: '跳过磁盘 (-f)', cmd: 'curl -sL yabs.sh | bash -s -- -f' },
    ],
    tags: ['fio 4K IO', 'Geekbench 6', 'iperf3'],
    note: '小内存机器建议用「跳过 Geekbench (-g)」或先挂 Swap 再跑，避免 OOM。',
  },
  {
    id: 'vps-benchsh',
    name: 'Bench.sh · 轻量硬件 & 全球测速',
    author: 'teddysun/across',
    repo: 'https://bench.sh',
    category: '综合跑分',
    badge: '轻量经典',
    color: '#0284C7',
    desc: '秋水逸冰经典脚本，快速查看 CPU/内存/虚拟化架构/TCP 拥塞算法、磁盘顺序 IO 与多地网络上下行速度。',
    variants: [
      { id: 'curl', label: 'Curl 一键运行', cmd: 'curl -Lso- bench.sh | bash' },
      { id: 'wget', label: 'Wget 备用', cmd: 'wget -qO- bench.sh | bash' },
    ],
    tags: ['轻量快速', '硬件概览', 'IO 测速'],
    note: '耗时短、负载低，适合快速摸底一台陌生机器的基础配置。',
  },
  {
    id: 'vps-bbr',
    name: 'Linux-NetSpeed · BBR / 锐速内核调优',
    author: 'ylx2016/Linux-NetSpeed',
    repo: 'https://github.com/ylx2016/Linux-NetSpeed',
    category: '系统调优',
    badge: '网络加速',
    color: '#10B981',
    desc: '一键开启原生 BBR + fq 队列或安装优化内核（BBRplus / BBRv3），显著改善跨境高丢包链路吞吐与延迟表现。',
    variants: [
      {
        id: 'native',
        label: '原版内核直开 BBR（最稳）',
        cmd: 'sysctl -w net.core.default_qdisc=fq net.ipv4.tcp_congestion_control=bbr && (grep -q "tcp_congestion_control=bbr" /etc/sysctl.conf || printf "\\nnet.core.default_qdisc=fq\\nnet.ipv4.tcp_congestion_control=bbr\\n" >> /etc/sysctl.conf) && sysctl -p && sysctl net.ipv4.tcp_congestion_control',
      },
      {
        id: 'tcpx',
        label: 'tcpx 调优菜单（不删旧核）',
        cmd: 'wget -O tcpx.sh "https://github.com/ylx2016/Linux-NetSpeed/raw/master/tcpx.sh" && chmod +x tcpx.sh && ./tcpx.sh',
      },
    ],
    tags: ['BBR', 'FQ 队列', 'TCP 调优'],
    note: 'Linux 4.9+ 内核优先直接用「原版内核直开 BBR」，无需重启、零失联风险。',
  },
  {
    id: 'vps-warp',
    name: 'Cloudflare WARP · 出口净化 / IPv6 补全',
    author: 'fscarmen/warp',
    repo: 'https://gitlab.com/fscarmen/warp',
    category: '系统调优',
    badge: '出口救星',
    color: '#F97316',
    desc: '为 IPv6-only 机器补齐 IPv4 出口，或为高风险/被拒 IP 套上 WARP Socks5/WireGuard 分流出口，解锁 Google/ChatGPT/流媒体。',
    variants: [
      {
        id: 'menu',
        label: '交互式菜单',
        cmd: 'wget -N https://gitlab.com/fscarmen/warp/-/raw/main/menu.sh && bash menu.sh',
      },
    ],
    tags: ['WARP', 'Socks5', '双栈补全', '解锁救场'],
    note: '生产机建议优先选 Socks5 本地代理模式配合分流，避免全局接管导致 SSH 断连。',
  },
  {
    id: 'vps-reinstall',
    name: 'Reinstall · 纯净一键 DD 重装系统',
    author: 'bin456789/reinstall',
    repo: 'https://github.com/bin456789/reinstall',
    category: '系统调优',
    badge: '纯净装机',
    color: '#EF4444',
    desc: '口碑极佳的开源纯净重装脚本，直接拉取官方云镜像重装 Debian / Ubuntu / Alpine / Windows，摆脱云厂商魔改系统与监控插件。',
    variants: [
      {
        id: 'deb12',
        label: '重装 Debian 12',
        cmd: 'curl -O https://raw.githubusercontent.com/bin456789/reinstall/main/reinstall.sh && bash reinstall.sh debian 12',
      },
      {
        id: 'ubu24',
        label: '重装 Ubuntu 24.04',
        cmd: 'curl -O https://raw.githubusercontent.com/bin456789/reinstall/main/reinstall.sh && bash reinstall.sh ubuntu 24.04',
      },
      {
        id: 'help',
        label: '仅下载查看参数',
        cmd: 'curl -O https://raw.githubusercontent.com/bin456789/reinstall/main/reinstall.sh && bash reinstall.sh --help',
      },
    ],
    tags: ['DD 重装', '官方镜像', '去监控'],
    note: '执行后会清空整盘数据，请务必先做好备份并记录新系统 SSH 密码/端口。',
  },
  {
    id: 'vps-toolboxes',
    name: '综合 Linux 运维工具箱（开源社区精选）',
    author: 'Community',
    repo: 'https://github.com/kejilion/sh',
    category: '系统调优',
    badge: '常用面板',
    color: '#8B5CF6',
    desc: '日常高频交互式运维菜单：集成 Swap 管理、Docker 部署、反代配置、系统安全加固与基础体检。',
    variants: [
      {
        id: 'kejilion',
        label: '科技 Lion 综合工具箱',
        cmd: 'bash <(curl -sL kejilion.sh)',
      },
      {
        id: 'docker-official',
        label: 'Docker 官方一键安装',
        cmd: 'curl -fsSL https://get.docker.com | sh',
      },
    ],
    tags: ['Swap', 'Docker', '反代', '一站式菜单'],
    note: '建议先确认脚本来源与系统环境后再在生产主机执行。',
  },
];

export function resolveScriptCommand(script, { variantId, proxyUrl = '', targetIp = '' } = {}) {
  const variant =
    script.variants.find((v) => v.id === variantId) || script.variants[0];
  let cmd = variant?.cmd || '';
  const cleanProxy = String(proxyUrl || '').trim();
  const cleanTarget = String(targetIp || '').trim();
  if (cleanProxy && script.supportsProxy && typeof script.buildWithProxy === 'function') {
    cmd = script.buildWithProxy(cmd, cleanProxy, variant?.id);
  }
  if (cleanTarget && script.supportsTargetIp && typeof script.buildWithTargetIp === 'function') {
    cmd = script.buildWithTargetIp(cmd, cleanTarget, variant?.id);
  }
  return cmd;
}
