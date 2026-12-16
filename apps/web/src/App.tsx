import { Film, Radio, Sparkles } from 'lucide-react';
import {
  ASPECT_RATIOS,
  STUDIO_ROLES,
  STUDIO_TABS,
  formatTimecode,
} from '@drama-mesh/shared';

export default function App() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center gap-10 px-6 py-16">
      <header className="space-y-4">
        <div className="inline-flex items-center gap-2 rounded-full border border-studio-border bg-studio-panel px-4 py-1.5 text-xs tracking-widest text-studio-cyan uppercase">
          <Radio className="h-3.5 w-3.5" />
          LAN Collaborative Short-Drama Studio
        </div>
        <h1 className="flex items-center gap-3 text-4xl font-semibold tracking-tight text-white sm:text-5xl">
          <Film className="h-9 w-9 text-studio-accent" />
          DramaMesh
          <span className="text-2xl font-normal text-slate-400">剧网工坊</span>
        </h1>
        <p className="max-w-2xl text-sm leading-6 text-slate-400">
          局域网多人实时协作短剧制作平台 · 脚手架已就绪。共享契约包
          <code className="mx-1 rounded bg-studio-panel px-1.5 py-0.5 text-studio-cyan">
            @drama-mesh/shared
          </code>
          已接入，后续模块将在此基础上并行开发。
        </p>
      </header>

      <section className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-studio-border bg-studio-panel/80 p-5">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-medium text-slate-200">
            <Sparkles className="h-4 w-4 text-studio-accent" />
            剧组角色（{STUDIO_ROLES.length}）
          </h2>
          <div className="flex flex-wrap gap-2">
            {STUDIO_ROLES.map((role) => (
              <span
                key={role.role}
                className="rounded-full border px-2.5 py-1 text-xs font-medium"
                style={{
                  color: role.color,
                  borderColor: `${role.color}55`,
                  backgroundColor: `${role.color}14`,
                }}
              >
                {role.label} · {role.labelEn}
              </span>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-studio-border bg-studio-panel/80 p-5">
          <h2 className="mb-3 text-sm font-medium text-slate-200">核心工作区</h2>
          <ul className="grid grid-cols-2 gap-2 text-xs text-slate-400">
            {STUDIO_TABS.map((tab) => (
              <li
                key={tab.value}
                className="rounded-lg border border-studio-border/70 bg-studio-bg/60 px-3 py-2"
              >
                {tab.label}
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-xl border border-studio-border bg-studio-panel/80 p-5 sm:col-span-2">
          <h2 className="mb-3 text-sm font-medium text-slate-200">画幅与时间码契约</h2>
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
            {ASPECT_RATIOS.map((ratio) => (
              <span
                key={ratio.value}
                className="rounded-md border border-studio-border bg-studio-bg/60 px-2.5 py-1.5"
              >
                {ratio.label} · {ratio.value}
              </span>
            ))}
            <span className="ml-auto font-mono text-studio-cyan">
              {formatTimecode(0)} → {formatTimecode(65.42)}
            </span>
          </div>
        </div>
      </section>
    </main>
  );
}
