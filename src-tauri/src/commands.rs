use crate::sidecar::{
    bootstrap_python_env as run_bootstrap_python_env, inspect_runtime_status, RuntimeStatus,
    SidecarInfo, SidecarManager,
};
use std::path::Path;
use std::process::Command;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
pub fn get_sidecar_info(state: State<'_, SidecarManager>) -> SidecarInfo {
    state.get_info()
}

#[tauri::command]
pub async fn restart_sidecar(state: State<'_, SidecarManager>) -> Result<SidecarInfo, String> {
    let manager = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || manager.restart())
        .await
        .map_err(|e| format!("重启 Sidecar 任务失败: {}", e))
}

#[tauri::command]
pub async fn get_runtime_status(app: AppHandle) -> Result<RuntimeStatus, String> {
    let resource_dir = app.path().resource_dir().ok();
    tauri::async_runtime::spawn_blocking(move || inspect_runtime_status(resource_dir.as_deref()))
        .await
        .map_err(|e| format!("检测运行环境失败: {}", e))
}

#[tauri::command]
pub async fn bootstrap_python_env(
    app: AppHandle,
    state: State<'_, SidecarManager>,
    install_mineru: bool,
    mirror: Option<String>,
    venv_dir: Option<String>,
    model_dir: Option<String>,
) -> Result<RuntimeStatus, String> {
    let manager = state.inner().clone();
    let mirror_str = mirror.unwrap_or_else(|| "cn".to_string());
    tauri::async_runtime::spawn_blocking(move || {
        run_bootstrap_python_env(
            &app,
            &manager,
            install_mineru,
            &mirror_str,
            venv_dir,
            model_dir,
        )
    })
    .await
    .map_err(|e| format!("环境初始化任务异常: {}", e))?
}

#[tauri::command]
pub async fn pick_documents(app: AppHandle) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let files = app
            .dialog()
            .file()
            .set_title("选择要解析的文档")
            .add_filter(
                "支持文档 (PDF/图片/Office)",
                &["pdf", "png", "jpg", "jpeg", "docx", "pptx"],
            )
            .blocking_pick_files();

        let paths = files
            .unwrap_or_default()
            .into_iter()
            .filter_map(|fp| fp.into_path().ok())
            .map(|p| p.to_string_lossy().to_string())
            .collect();

        Ok(paths)
    })
    .await
    .map_err(|e| format!("文件选择器调用失败: {}", e))?
}

#[tauri::command]
pub async fn pick_directory(app: AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let folder = app
            .dialog()
            .file()
            .set_title("选择目录")
            .blocking_pick_folder();

        let path = folder
            .and_then(|fp| fp.into_path().ok())
            .map(|p| p.to_string_lossy().to_string());

        Ok(path)
    })
    .await
    .map_err(|e| format!("目录选择器调用失败: {}", e))?
}

#[tauri::command]
pub fn open_in_file_manager(path: String) -> Result<(), String> {
    let target = Path::new(&path);
    if !target.exists() {
        return Err(format!("路径不存在: {}", path));
    }

    #[cfg(target_os = "windows")]
    {
        if target.is_file() {
            Command::new("explorer")
                .arg(format!("/select,{}", path))
                .spawn()
                .map_err(|e| format!("无法打开资源管理器: {}", e))?;
        } else {
            Command::new("explorer")
                .arg(&path)
                .spawn()
                .map_err(|e| format!("无法打开资源管理器: {}", e))?;
        }
    }

    #[cfg(target_os = "macos")]
    {
        let mut cmd = Command::new("open");
        if target.is_file() {
            cmd.arg("-R");
        }
        cmd.arg(&path)
            .spawn()
            .map_err(|e| format!("无法打开 Finder: {}", e))?;
    }

    #[cfg(target_os = "linux")]
    {
        let dir_to_open = if target.is_file() {
            target.parent().unwrap_or(target)
        } else {
            target
        };
        Command::new("xdg-open")
            .arg(dir_to_open)
            .spawn()
            .map_err(|e| format!("无法打开文件管理器: {}", e))?;
    }

    Ok(())
}
