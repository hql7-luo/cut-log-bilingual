# 日衡 · DayBaseline 部署与维护

同一套页面支持公开演示和私人部署。公开演示可独立打开，私人部署可选 Supabase 登录和 Muse 睡眠连接。

## 发布公开演示

1. 使用 Node.js 22 或更新版本，运行 `npm install`、`npm run check`、`npm test`。
2. 运行 `npm run build:demo`，在浏览器打开生成的 `demo.html`，检查总览、训练、睡眠及手机宽度。
3. 使用静态托管时，将这个单文件发布为 `index.html`。现有公开演示由 GitHub Pages 提供。

若使用 Next.js 托管公开演示，设置 `NEXT_PUBLIC_DAYBASELINE_DEMO=1`。仓库中的 `vercel.json` 已在构建时启用该设置。公开构建以模拟记录启动，用户录入仅保存于该浏览器。

[现有公开演示](https://hql7-luo.github.io/demos/cut-log/)

## 配置私人部署

1. 在自己的 Supabase 项目应用 `supabase/schema.sql`，并配置登录回调地址。
2. 在服务端部署项目，按 [.env.example](../.env.example) 设置 Supabase 项目 URL 和浏览器可用的 publishable key，并在私人环境启用账号同步。
3. 如需外部记录接口，继续应用 `supabase/agent.sql`。如需睡眠接入，再应用 `supabase/sleep.sql`。服务端启用 `FITNESS_AGENT_ENABLED=1` 后，按对应接入文档配置独立凭据。

现有私人部署以自己的环境配置为准。日常更新文档或同步展示源码时继续沿用线上已有的数据库、连接器和任务。

[Muse 睡眠接入](sleep-sync.md) · [饮食与训练 API](agent-api.md)

## 日常维护

- 在睡眠页查看「网站接收时间」「来源读取时间」「最近醒来日期」和近 7／30 天覆盖。成功接收一批数据时，最新醒来日可能仍是上一天。
- 在「设置」按需导出 CSV，个人备份留在受控位置。仓库保留示例配置、模拟记录、迁移和测试。
- 调整日常同步频率时先看现有免费档用量、实际覆盖和失败记录。若出现额度限制，降低同步频率。
- 发布应用改动前，用测试数据验证饮食记全、训练逐组保存、历史日期和睡眠状态。私人部署使用已授权账号做只读检查。
