# dsh-model-hide

[中文说明](#中文说明) · English

Hide models from the DeepSeek Harness model picker — with an eye button on the very row of the model, right where the model is defined.

Nothing is deleted. The provider, its endpoint, its credential and every per-model setting (id, context size, protocol, reasoning) stay exactly as they are; only the catalog that the picker reads loses the entry. One more click brings the model back.

## Install

```bash
dsh plugin add dsh-model-hide
```

Restart DeepSeek Harness once after installing (the host half filters the model catalog in memory).

## Usage

Open **Settings → Models** and expand a provider. Every model row now has an eye button on its right end:

| State | What you see | Meaning |
| --- | --- | --- |
| Visible | grey eye, blends into the row | the model is offered in the picker |
| Hidden | struck-through eye, red tint | hidden from the picker, still configured |

The **DeepSeek Account** card has no expandable model rows (its catalog comes from the signed-in account), so it gets one provider-wide eye in its own action area instead: hide or restore every account model at once.

Click the eye again to unhide.

## Where the state lives

`~/.dsh/model-hide.json`

```json
{
  "hidden": [
    "llm-pi-ai/kimi-k3.1-pro",
    "deepseek-account/*"
  ]
}
```

`<provider>/<modelId>` hides one model; `<provider>/*` hides a whole provider. Delete the file (or empty the array) to restore everything.

A click is only ever written after the page has read this file, so a failed read can never truncate it.

## What it does and does not touch

- **Does** filter `ctx.llm.listModels()` — the catalog the model picker is built from.
- **Does not** change your profile, provider config, credentials, or the settings page itself: the model row stays visible in Settings, so you can always undo a hide without retyping the model id.
- A hidden model is still reachable if something addresses it by its explicit `provider/model` id; only the picker stops offering it.

## Notes

- Hiding the model that is currently in use makes `/model` report it as unavailable. Switch to another model first.
- The eye buttons are inserted into the model rows at runtime: DSH has a per-provider slot but no per-row slot. If a future DSH release changes the model-row markup (`data-row-key` / the row's first `input`), the client half needs a matching update — issues are welcome.
- Client half: refresh the page after an update. Host half: restart DSH.
- If the settings page cannot read the hidden set (host still starting, or a request times out), it retries in the background with backoff and queues the clicks you made meanwhile — they are merged into the real list once it arrives, never written over it. Nothing is written until the current state is known.

## Compatibility

Written against DeepSeek Harness 0.2.2. No runtime dependencies.

## License

MIT

---

## 中文说明

在「设置 → 模型 → 某个提供商」的模型列表里，每一行右侧加一个眼睛按钮：正常状态是融入周围控件的灰色眼睛，点一下变成划掉眼睛 + 红色，这个模型就不再出现在模型选择列表里；配置、endpoint、凭据全都原地保留，再点一下立刻回来。

**DeepSeek 账号**这张卡没有可展开的模型行（模型目录直接来自已登录账号），所以它单独有一个整卡级别的眼睛按钮，一次隐藏/恢复该账号下全部模型。

- 隐藏清单：`~/.dsh/model-hide.json`，格式 `{"hidden":["<provider>/<modelId>","<provider>/*"]}`，删文件即全部恢复。
- 只过滤模型选择列表（`ctx.llm.listModels`），不动任何配置；设置页里的模型行照旧可见，随时可取消。
- 安装：`dsh plugin add dsh-model-hide`，装完重启一次 DSH。
- 隐藏掉当前正在用的模型会让 `/model` 认为它不可用，先切到别的模型。
