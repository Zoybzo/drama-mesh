import { createApp } from './app.js';

async function main(): Promise<void> {
  const host = process.env.HOST ?? '0.0.0.0';
  // Let createApp parse PORT (including empty/invalid values) via parsePort().
  const instance = await createApp({ host });
  const started = await instance.start();

  const addresses = started.network.addresses;
  const lines: string[] = [];
  lines.push('');
  lines.push('  ┌──────────────────────────────────────────────────────────────┐');
  lines.push('  │              DramaMesh Studio · 局域网协作短剧工作台          │');
  lines.push('  └──────────────────────────────────────────────────────────────┘');
  lines.push(`  Local    : http://localhost:${started.port}`);
  if (addresses.length > 0) {
    for (const item of addresses) {
      lines.push(`  LAN      : ${item.url}  (${item.name})`);
    }
    lines.push(`  Preferred: ${started.network.preferredUrl}`);
  } else {
    lines.push(`  LAN      : 未检测到局域网 IPv4，仅本机可访问 http://localhost:${started.port}`);
  }
  lines.push(`  FFmpeg   : ${instance.ffmpegAvailable ? '可用（真实视频渲染/导出已启用）' : '不可用（仅静态分镜与导出降级）'}`);
  lines.push(`  Data dir : ${instance.media.dir}`);
  lines.push(`  Room PIN : ${instance.roomPin.isEnabled() ? '已启用（API 需 x-room-pin 或 ?pin=）' : '未启用（开箱即用）'}`);
  lines.push(`  Frontend : ${instance.webDistDir}`);
  lines.push('  同一 Wi-Fi 下的剧组成员可打开上面的 LAN 地址或扫码加入协作。Ctrl+C 停止服务。');
  lines.push('');
  console.log(lines.join('\n'));

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[drama-mesh] 收到 ${signal}，正在安全关闭…`);
    void instance
      .close()
      .catch((error: unknown) => {
        console.error('[drama-mesh] 关闭时出错:', error);
      })
      .finally(() => process.exit(0));
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error: unknown) => {
  console.error('[drama-mesh] 启动失败:', error);
  process.exit(1);
});
