# README

[用户手册](https://docs.sc-viewer.top)

汉化工作台按原文入库日分页。表头全选只勾选当前页可认领的文件，“批量认领翻译”和“批量认领校对”各自显示可认领的数量。切换日期或筛选后，隐藏的勾选项会清除。管理页需要跨页处理时，请使用独立的“跨页选择全部筛选结果”按钮。

[气泡语音播放与日中校对](docs/home-voice.md)支持按需播放 ACB、连续校对和批量提交。在编辑框按 `Ctrl + Enter` 暂存并进入下一条，最后点击“批量提交”一次写回工作仓库。

- [sc-viewer](https://sc-viewer.top): deployed instance
- [User Script](https://static.sc-viewer.top/viewer-button.user.js): userscript to redirect user from github csv page to [sc-viewer](https://sc-viewer.top) page

## Quickstart

### install dependencies

``` bash
yarn
```

### build

``` bash
make build
```

### development

``` bash
yarn dev
```

The app will run on port `5173`

#### TODOs

Refer to [TODOs](./TODOs.md)

#### development vscode plugins

- volar (refer to official documents for guides)
- prettier

#### configuration

Configure `.env` for belowing consts

##### resources

```js
// src/helper/path.ts
// assets server: used for voice, raw json(including chapter navigation), index thumb
const ASSETS_SERVER = import.meta.env.VITE_ASSETS_SERVER
// name service server: used for index, name suggestion
const NAME_SERVICE_SERVER = import.meta.env.VITE_NAME_SERVICE_SERVER

// transaction index: used to query if translation exists
const TRANSLATION_INDEX_URL = import.meta.env.VITE_TRANSLATION_INDEX_URL
// translation dir: used to fetch translation from translation query result
const TRANSLATION_DIR = import.meta.env.VITE_TRANSLATION_DIR

// github raw proxy: used as raw.githubusercontent.com proxy
const GITHUB_RAW_PROXY = import.meta.env.VITE_GITHUB_RAW_PROXY
// whether uses github raw proxy
const useGithubProxy = true

// event viewer site: used as iframe source to review story
const EVENT_VIEWER_SITE = import.meta.env.VITE_EVENT_VIEWER_SITE
```

##### authorization

```ts
// src/helper/auth.ts
const clientId =
  process.env.NODE_ENV === 'development'
    ? import.meta.env.VITE_DEV_CLIENT_ID
    : import.meta.env.VITE_CLIENT_ID

// this is a pure frontend application
// so it's ok to expose client secret
const clientSecret =
  process.env.NODE_ENV === 'development'
    ? import.meta.env.VITE_DEV_CLIENT_SECRET
    : import.meta.env.VITE_CLIENT_SECRET

// corredponding redirect uri of github oauth configuration
const HOSTNAME =
  process.env.NODE_ENV === 'development'
    ? import.meta.env.VITE_DEV_HOSTNAME
    : import.meta.env.VITE_HOSTNAME

// used to fetch access token
const GITHUB_PROXY = import.meta.env.VITE_GITHUB_PROXY
// used to proxy github rest api
const GITHUB_API_PROXY = import.meta.env.VITE_GITHUB_API_PROXY
```

Besides, if you are going to deploy on your server, change `VITE_CLIENT_ID, VITE_CLIENT_SECRET, VITE_HOSTNAME` according to [Github OAuth Apps Configuration](https://github.com/settings/developers), the `https://${HOSTNAME}/auth` is `Authorization callback URL` in your OAuth app configruation.
