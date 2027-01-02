mod commands;
mod sidecar;

use sidecar::SidecarManager;
use tauri::{Manager, RunEvent, WindowEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let sidecar_manager = SidecarManager::new();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(sidecar_manager)
        .setup(|app| {
            let manager = app.state::<SidecarManager>();
            manager.set_resource_dir(app.path().resource_dir().ok());
            manager.start();
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_sidecar_info,
            commands::restart_sidecar,
            commands::get_runtime_status,
            commands::bootstrap_python_env,
            commands::pick_documents,
            commands::pick_directory,
            commands::open_in_file_manager,
        ])
        .on_window_event(|window, event| {
            if let WindowEvent::Destroyed = event {
                let manager = window.state::<SidecarManager>();
                manager.stop();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building PrismDoc application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit | RunEvent::ExitRequested { .. } = event {
            let manager = app_handle.state::<SidecarManager>();
            manager.stop();
        }
    });
}
