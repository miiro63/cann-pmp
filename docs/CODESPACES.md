# 在 GitHub Codespaces 中运行

无需在本地安装任何东西，浏览器里即可获得一个完整的运行环境。

## 前提

仓库需要是 **public**（或你的账号有 Codespaces 额度）。免费账号每月 120 核时、15 GB 存储，本项目 4 核配置下每月可用约 30 小时。

## 启动步骤

1. 打开 `https://github.com/miiro63/cann-pmp`
2. 点击绿色的 **Code** 按钮 → 选择 **Codespaces** 标签 → 点 **Create codespace on main**
3. 等待首次构建，约 **3–5 分钟**。会自动完成：
   - 安装 Node.js 22
   - 安装 Python 3.12 + weasyprint（周报 PDF 依赖）
   - 安装 Noto CJK 中文字体
   - 执行 `npm ci` 安装依赖
   - 执行 `npm run seed:force` 初始化演示数据
   - 自动启动服务
4. 构建完成后，编辑器右下角会弹提示「Your application running on port 3000 is available」，点 **Open in Browser** 即可

如果没看到弹窗，打开左侧 **PORTS** 面板（或按 `Ctrl+Shift+P` 搜索 `Ports: Focus on Ports View`），找到 3000 端口，点击地球图标打开。

## 登录账号

| 角色 | 用户名 | 密码 |
|---|---|---|
| 超级管理员 | `admin` | `Cann@2024` |
| 管理员（可见全部项目） | `lihan` | `Cann@2024` |
| 项目管理员（仅被加入的项目） | `sunqian` | `Cann@2024` |
| 普通用户 | `wangyu` | `Cann@2024` |
| 未加入任何项目 | `zhengnan` | `Cann@2024` |

## 数据说明

Codespaces 的磁盘在**一个 Codespace 会话内**持久：

- 关闭浏览器、断开代码空间 → 数据保留
- 重新打开同一个 Codespace → 数据还在
- **删除 Codespace → 数据全部丢失**

因此适合查看界面、演示、调试，不要把重要数据长期放在这里。

想重置回初始演示数据：

```bash
npm run seed:force
```

> ⚠️ `seed:force` 会**清空所有业务数据和你自己注册的账号**，只在确定要重置时使用。容器重建（Rebuild）只会执行 `npm run seed`，已有数据时自动跳过，不会清库。

备份 / 恢复数据（`data/` 在 workspace 内，重建不丢）：

```bash
cp -r data data-backup      # 备份
cp -r data-backup/. data/   # 恢复（先停止服务）
```

## 服务管理

配置了 `postAttachCommand`，每次连上 Codespace 会自动执行 `npm start`。手动控制：

```bash
npm start        # 前台启动（日志直接输出）
npm run dev      # 同上
```

如果端口 3000 已被占用（重复启动导致），先释放：

```bash
fuser -k 3000/tcp
npm start
```

## 常见问题

### 创建 / 重建容器失败，VS Code 提示「recovery mode」

先看日志里的这行，它才是真正原因（`Codespaces: View Creation Log`）：

```
sudo: pip3: command not found
Error: Command failed: ... && sudo pip3 install --break-system-packages weasyprint
onCreateCommand from devcontainer.json failed with exit code 1
```

原因是 Python feature 把解释器装到 `/usr/local/python/3.12.16/bin`，这个目录**不在 sudo 的 `secure_path` 里**，所以 `sudo pip3` 找不到命令——`onCreateCommand` 一失败，整个容器创建就被判定失败，进入 recovery 模式。

**已经修复**：`onCreateCommand` 改为执行 `scripts/setup-pdf.sh`，脚本会自己定位 python 并调用 `python -m pip`，且**任何一步失败都不中断创建**（缺依赖只会让周报 PDF 不可用，`npm run doctor` 会提示）。

救出当前这个 recovery 状态的 Codespace：

1. 命令面板（`Ctrl/Cmd + Shift + P`）→ **Codespaces: Rebuild Container**
2. 重建会重新拉取仓库里的最新 `.devcontainer`，走修好的脚本

> 重建前如果想保住数据，先备份 `data/`：容器恢复后 `cp -r data data-backup`。当前 `postCreateCommand` 已是幂等的 `npm run seed`，已有数据不会被清空。

如果账号下这个 Codespace 一直重建失败，最省事的办法是删掉它、重新从仓库 **Code → Codespaces → Create codespace on main** 新建一个——新仓库的 devcontainer 已经是修好的配置。

### 终端里 `npm`、`apt-get`、`ll` 全都 command not found

典型是容器的 `PATH` 没加载（常见于休眠恢复、重建后新开的终端）。先临时恢复 PATH：

```bash
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
for d in /usr/local/share/nvm/versions/node/*/bin; do [ -x "$d/node" ] && export PATH="$d:$PATH"; done
node -v && npm -v
```

`node -v` 能打印版本，说明只是环境变量问题，接着正常 `npm start` 即可。**关闭终端重开**通常也能自动恢复。

如果连上面的命令都报错（比如 `export` 都没有），说明进了 recovery container：命令面板执行 **Codespaces: Rebuild Container**。重建不会删 `/workspaces` 里的代码与数据，但保险起见先备份：

```bash
cp -r data data-backup
```

### git pull 之后满屏「Git LFS」和 `touch: cannot touch ... first-run-notice`

这两条都**不是错误**，pull 本身已经成功（能看到 `14 files changed, ...`）。它们只是 Codespaces 镜像的提示：

- `This repository is configured for Git LFS but 'git-lfs' was not found`：镜像里预置了 git-lfs 的 `post-merge` 钩子，但没装 git-lfs 命令，钩子跑不起来。本项目不使用 LFS，装一下命令即可永久消除：

  ```bash
  sudo apt-get install -y git-lfs
  ```

  不想装也可以直接取消钩子路径：

  ```bash
  git config --global --unset core.hooksPath
  ```

- `touch: cannot touch '/home/codespace/.config/.../first-run-notice-already-displayed'`：容器首次启动提示的小脚本，目录不存在，无任何影响，忽略即可。

> 拉完代码记得**重启服务**，否则跑的还是旧代码：`fuser -k 3000/tcp && npm start`

### 登录提示「用户名或密码错误」

九成是**数据库里没有账号**，不是密码记错了。先跑自检：

```bash
npm run doctor
```

输出会直接告诉你问题在哪。如果提示 `users 表为空`，重建演示数据：

```bash
fuser -k 3000/tcp
npm run seed:force
npm start
```

另外，浏览器可能把旧密码自动填进了密码框。点密码框右侧的**眼睛图标**可以看到实际内容，确认不是浏览器填充的旧密码。

### 页面显示「无法访问此网站」

服务没启动。在终端执行 `npm start`，确认输出里有：

```
CANN PMP server running at http://0.0.0.0:3000
```

注意必须是 `0.0.0.0` 而非 `127.0.0.1`，否则 Codespaces 的端口转发无法访问。

### 周报 PDF 下载失败

浏览器直接显示 `{"error":"服务器内部错误，请稍后重试"}`，说明服务端在生成 PDF 时抛错。先跑自检：

```bash
npm run doctor
```

看 `[4] PDF 依赖` 两行是否都为 ✓。常见两种原因，手动修复：

```bash
sudo apt-get install -y fonts-noto-cjk
sudo pip3 install --break-system-packages weasyprint
```

修复后**重启服务**（改了 python 环境需要重启才生效）：

```bash
fuser -k 3000/tcp
npm start
```

现在下载失败时会直接提示具体原因（如「未安装 weasyprint」），不再是笼统的 500。

### 启动报 `node:sqlite` 找不到

Node 版本低于 22.5。检查并升级：

```bash
node -v
```

### 构建很慢或超时

首次构建需要下载 Node 镜像和字体包。若失败，在命令面板执行 `Codespaces: Rebuild Container` 重试。

## 与本地运行的差异

| 项目 | 本地 | Codespaces |
|---|---|---|
| 数据持久性 | 永久 | 会话内 |
| 访问地址 | `http://localhost:3000` | 自动转发的 https 链接 |
| 公网可访问 | 否 | 可设为 Public 端口，但**不建议**（含演示密码） |
| 成本 | 0 | 免费额度内 0 |

若要把端口临时分享给别人看：PORTS 面板右键 3000 端口 → `Port Visibility` → `Public`。注意这会生成一个**任何人都能访问**的链接，演示密码 `Cann@2024` 仓库里就能查到，看完记得改回 `Private`。
