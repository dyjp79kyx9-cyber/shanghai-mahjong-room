# 上海麻将好友房

Node.js + socket.io 的最小实时好友房原型。

## 本地运行

```bash
npm install
npm start
```

打开 `http://localhost:3000`。

## Render 部署

这个项目已经包含 `render.yaml`，可以作为 Render Blueprint 部署。

1. 把本目录推送到 GitHub 仓库。
2. 打开 Render，选择 `New` -> `Blueprint`，连接该 GitHub 仓库。
3. Render 会读取 `render.yaml`，自动创建 Node Web Service。
4. 部署完成后，打开 Render 给出的公网网址。

好友邀请方式：

1. 房主打开公网网址，自动创建房间。
2. 点击“邀请微信好友”复制链接，或告诉好友 6 位房间号。
3. 好友打开同一个公网网址，输入房间号加入。

## 当前联机范围

- 支持创建房间、加入房间、在线状态。
- 支持摸牌、出牌、当前轮次、牌墙数量同步。
- AI 玩家由服务器自动摸牌和出牌。
- 暂无账号系统，房间数据保存在服务器内存。
