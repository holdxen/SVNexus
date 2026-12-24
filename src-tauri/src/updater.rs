use serde::Serialize;
use tauri::{Manager, ResourceId, Runtime, Webview};
use tauri_plugin_updater::UpdaterExt;

/// 某个更新源返回的更新信息。`rid` 对应插件资源表里的 `Update`，
/// 前端用 `@tauri-apps/plugin-updater` 的 `Update` 类包装后即可照常下载安装。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateMetadata {
    rid: ResourceId,
    current_version: String,
    version: String,
    body: Option<String>,
    raw_json: serde_json::Value,
}

/// 按传入的清单地址检查更新。
///
/// 插件的 `check` 命令只会使用 `tauri.conf.json` 里配置的 endpoints；这里在
/// `UpdaterBuilder` 上显式覆盖 endpoint，让前端能分别检查 `latest.json` 和
/// `latest.flutter.json`，再同时把两个可用更新展示出来。
#[tauri::command]
pub async fn check_update_feed<R: Runtime>(
    webview: Webview<R>,
    url: String,
) -> Result<Option<UpdateMetadata>, String> {
    let endpoint = url
        .parse::<tauri::Url>()
        .map_err(|error| error.to_string())?;
    let updater = webview
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|error| error.to_string())?
        .build()
        .map_err(|error| error.to_string())?;
    let Some(update) = updater.check().await.map_err(|error| error.to_string())? else {
        return Ok(None);
    };

    let metadata = UpdateMetadata {
        rid: 0,
        current_version: update.current_version.clone(),
        version: update.version.clone(),
        body: update.body.clone(),
        raw_json: update.raw_json.clone(),
    };
    let rid = webview.resources_table().add(update);

    Ok(Some(UpdateMetadata { rid, ..metadata }))
}
