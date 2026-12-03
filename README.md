# 食来运转

中文趣味菜谱网站，主题是用一点小运气解决“今天吃什么”，并把选菜接到做饭、记录和朋友分享。

## 当前版本

V2 首页是灵感厨房。输入食材、口味或想法就能进入 AI 菜谱对话。开启美食占卜后，可先抽食签或点亮星座，再带着结果继续聊。饮食偏好保存在设备，生成时会随本轮对话发给配置的模型。星座模式只需选择星座。菜谱、探索和饭本沿用既有功能。详细去向见[功能盘点](docs/食来运转-重构前功能盘点.md)。

- 饭搭子小馆入口为 `#table/match`、`#table/wheel` 和 `#table/mood`。同屏轮流填写，或请朋友从 `#table/card` 复制自己的口味卡。组桌信息保存在这次浏览器会话，分享由本人发起。
- 美食与甜品盲盒分别使用 `#blindbox` 与 `#dessert`。甜品参考食谱、动手与总耗时在详情页，图片署名和授权位于对应配图下。
- 运行 `node --test tests/*.test.mjs lib/calendar/calendar.test.mjs` 验证菜谱、筛选、多人匹配、盲盒、节日、真实设备端视觉模型及数据库兼容性。

## 统一 AI 调度

Vercel / Next.js 开发使用 [.env.example](.env.example) 创建 `.env.local`。在 `AI_ROUTES` 设置平台别名和该平台的完整模型 ID，在对应的密钥变量填入自己的 API Key，然后重启本地预览。生产环境在 Vercel 配置同名服务端变量，密钥使用 Secret 类型。`.dev.vars.example` 保留为旧 Worker 配置参考。

- `AI_PROVIDERS` 指定每个平台的 HTTPS 接口地址及密钥变量名。示例包括[硅基流动](https://docs.siliconflow.cn/docs/userguide/quickstart)和[魔搭](https://modelscope.cn/docs/model-service/API-Inference/intro)。
- `AI_ROUTES` 将任务映射到一个平台和模型。例如 `{"recipe.chat":{"provider":"modelscope","model":"你的完整模型ID"}}`。特定模型有需要时，可在同一路由的 `params` 中配置 `enable_thinking`、`max_tokens`、`temperature` 或 `top_p`。
- 前端统一调用 `runAiTask`。普通对话和两种占卜对话共用 `recipe.chat`，所有外部模型请求由服务端的 `dispatchChat` 发出。照片识别 `meal.identify` 和厨艺分析 `cook.assess` 通过同一任务入口在设备上执行。
- 对话保存在当前浏览器标签页。模型收到本轮问题、最近对话、饮食条件和选定的占卜结果。未配置模型时，输入与占卜结果保留，可在配置生效后重试。

## V1 初次上线记录

- 手绘食物角色首页，适配手机、平板和桌面。
- 16 道原创整理的完整家常菜，支持菜名/食材搜索、分类、人数调整、步骤勾选和收藏。
- 每日幸运菜：按北京时间日期、用户/设备和候选菜集合稳定生成，给出幸运数字、菜色与真实食材。
- 2–6 扇区选菜转盘，禁忌食材和用时筛选先于抽取。
- 5 题美食人格测试，4 类趣味口味人格及对应推荐。
- 朋友帮选：真实持久化投票、一人一票可改投、分享链接、最近 20 场自己发起的投票。
- 饭饭日记：上传真实照片，选择私密保存或主动分享到小饭圈；支持删除自己的日记和点赞。
- 按菜谱与实际人份粗估热量，允许手动修正。

## V1 的模型接入状态

V1 初次上线时，AI 照片识别尚未连接图像模型。前端明确标注“待连接”，后端 `/api/estimate` 返回 503，`/api/kitchen?resource=me` 的 `aiAvailable` 为 false。没有假识别或随机热量。后续需确认模型服务、费用和照片传输目的地，再实现与连接实际服务。

以上为 V1 Sites 发布记录。当前 Vercel 版本使用 Descope 邮箱验证码登录；个人资料、写入和照片访问由服务端会话验证，不信任客户端声明的身份。私密日记与社区动态继续使用原有可见性规则。

## 技术与数据

- React + Next.js 16 + Vercel Node.js 22 Functions，厨房的布局、素材和交互沿用既有版本。
- Turso / libSQL；schema 见 `db/schema.ts`，迁移见 `drizzle/`。
- Descope OIDC + NextAuth 数据库会话。邮箱验证码由 Descope 托管流程发送。
- Vercel 私有 Blob 保存照片，上传元数据与所有权在 Turso。浏览器直传临时路径，服务端校验后另存正式路径。
- 图片读取 `/api/image?key=...` 先检查所有权或关联共享动态，不开放公共图片桶。
- 上传限制：JPG/PNG/WebP、5 MB；服务端检查文件签名与尺寸。
- 设备偏好、未登录收藏存在浏览器；登录收藏、人格、日记和投票存在服务端。
- 菜谱热量为整份原料与用油粗估，显示时按人数换算；不是精密营养测量。
- 生成的首页插画与四道菜的示意配图在 `public/images/`。

## 开发与构建

使用 Node.js 22 和仓库内锁文件：`npm ci`。开发 `npm run dev`，访问 `http://localhost:5173/`；类型检查 `node node_modules/typescript/bin/tsc --noEmit`；构建 `npm run build`；生产启动 `npm start`。迁移及部署步骤见 [Vercel 迁移手册](docs/VERCEL_MIGRATION.md)。不要在请求处理中修改数据库 schema。

生产身份来自已验证的登录会话；旧 Sites 身份头不能在 Vercel 上作为认证依据。不能为方便测试添加生产环境的身份绕过开关。

## V1 首次验收范围

- TypeScript 检查和生产构建通过。
- 浏览器检查桌面首页、幸运抽签到菜谱、人数和步骤状态、转盘结果。
- 390 px 手机与 768 px 平板布局检查；手机完成 5 题人格测试、菜谱搜索和忌口过滤。
- 实际 API handlers 搭配 SQLite/R2 适配器的 38 项检查通过，覆盖数据隔离、上传读取权限、投票及改投、点赞、输入拒绝和 AI 503。
- 本地 D1 migration 已应用。预览可由 Cloud Browser 访问，但执行环境直连该预览端口返回 ECONNREFUSED，因此未声称真实 Worker 多身份 HTTP 端到端验收完成。
- 生产部署成功与数据库绑定/迁移状态在发布时通过 Sites 返回结果验证；未制造用户、动态或投票数据。
