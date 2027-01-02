use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SidecarInfo {
    pub base_url: String,
    pub status: String, // "starting" | "ready" | "needs_setup" | "error"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeStatus {
    pub platform: String,
    pub sidecar_script_found: bool,
    pub sidecar_dir: String,
    pub uv_found: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub uv_path: Option<String>,
    pub python_found: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub python_path: Option<String>,
    pub venv_ready: bool,
    pub mineru_installed: bool,
    pub managed_venv_dir: String,
    pub default_venv_dir: String,
    pub configured_model_dir: String,
    pub default_model_dir: String,
    pub needs_setup: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RuntimePrefs {
    #[serde(default)]
    venv_dir: Option<String>,
    #[serde(default)]
    model_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeBootstrapEvent {
    pub step: String,
    pub progress: u8,
    pub log: String,
    pub done: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

struct SidecarInner {
    child: Option<Child>,
    info: SidecarInfo,
    generation: u64,
    is_external: bool,
    resource_dir: Option<PathBuf>,
}

#[derive(Clone)]
pub struct SidecarManager {
    inner: Arc<Mutex<SidecarInner>>,
}

impl SidecarManager {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(SidecarInner {
                child: None,
                info: SidecarInfo {
                    base_url: String::new(),
                    status: "starting".to_string(),
                    message: Some("正在检测 Python Sidecar 运行环境...".to_string()),
                },
                generation: 0,
                is_external: false,
                resource_dir: None,
            })),
        }
    }

    pub fn set_resource_dir(&self, dir: Option<PathBuf>) {
        let mut guard = self.inner.lock().unwrap();
        guard.resource_dir = dir;
    }

    pub fn start(&self) {
        self.stop();

        let (generation, resource_dir) = {
            let mut guard = self.inner.lock().unwrap();
            guard.generation += 1;
            guard.info.status = "starting".to_string();
            guard.info.message = Some("正在检测 Python Sidecar 运行环境...".to_string());
            (guard.generation, guard.resource_dir.clone())
        };

        // Dev override: reuse developer-managed Python server if MINERU_DEV_SERVER_URL is set.
        if let Ok(dev_url) = std::env::var("MINERU_DEV_SERVER_URL") {
            let trimmed = dev_url.trim().trim_end_matches('/').to_string();
            if !trimmed.is_empty() {
                {
                    let mut guard = self.inner.lock().unwrap();
                    guard.is_external = true;
                    guard.info = SidecarInfo {
                        base_url: trimmed.clone(),
                        status: "starting".to_string(),
                        message: Some(format!("连接开发服务 {}", trimmed)),
                    };
                }
                self.spawn_health_poller(trimmed, generation);
                return;
            }
        }

        // Run environment probe + process launch asynchronously so window opens with 0ms block.
        let manager = self.clone();
        thread::spawn(move || {
            let port = match allocate_free_port() {
                Ok(p) => p,
                Err(e) => {
                    let mut guard = manager.inner.lock().unwrap();
                    if guard.generation == generation {
                        guard.info = SidecarInfo {
                            base_url: String::new(),
                            status: "error".to_string(),
                            message: Some(format!("无法分配本地空闲端口: {}", e)),
                        };
                    }
                    return;
                }
            };

            let base_url = format!("http://127.0.0.1:{}", port);

            let (project_root, script_path) = match locate_sidecar_script(resource_dir.as_deref()) {
                Some(pair) => pair,
                None => {
                    let mut guard = manager.inner.lock().unwrap();
                    if guard.generation == generation {
                        guard.info = SidecarInfo {
                            base_url,
                            status: "error".to_string(),
                            message: Some("未找到内置 python-sidecar/run_server.py，请重新安装 PrismDoc".to_string()),
                        };
                    }
                    return;
                }
            };

            // Fast pre-check: find a real Python binary with fastapi/uvicorn/httpx/pypdf installed.
            let python_bin = match locate_ready_python(&project_root) {
                Some(py) => py,
                None => {
                    let mut guard = manager.inner.lock().unwrap();
                    if guard.generation == generation {
                        guard.info = SidecarInfo {
                            base_url: String::new(),
                            status: "needs_setup".to_string(),
                            message: Some(
                                "首次使用需初始化轻量 Python 3.12 运行环境（约 30 秒，一键自动完成）"
                                    .to_string(),
                            ),
                        };
                    }
                    return;
                }
            };

            let sidecar_dir = script_path
                .parent()
                .map(Path::to_path_buf)
                .unwrap_or_else(|| project_root.join("python-sidecar"));

            let mut cmd = Command::new(&python_bin);
            let model_dir = effective_model_dir();
            cmd.arg(&script_path)
                .arg("--port")
                .arg(port.to_string())
                .current_dir(&sidecar_dir)
                .env("PYTHONUNBUFFERED", "1")
                .env("MINERU_MODEL_DIR", &model_dir)
                .env("MINERU_MODEL_BASE_DIR", &model_dir)
                .stdout(Stdio::null())
                .stderr(Stdio::null());

            #[cfg(windows)]
            {
                cmd.creation_flags(CREATE_NO_WINDOW);
            }

            // Re-check generation before spawning in case stop()/start() was called concurrently.
            {
                let guard = manager.inner.lock().unwrap();
                if guard.generation != generation {
                    return;
                }
            }

            match cmd.spawn() {
                Ok(child) => {
                    {
                        let mut guard = manager.inner.lock().unwrap();
                        if guard.generation != generation {
                            let _ = child;
                            return;
                        }
                        guard.child = Some(child);
                        guard.is_external = false;
                        guard.info = SidecarInfo {
                            base_url: base_url.clone(),
                            status: "starting".to_string(),
                            message: Some(format!("Python Sidecar 启动中 (port {})...", port)),
                        };
                    }
                    manager.spawn_health_poller(base_url, generation);
                }
                Err(e) => {
                    let mut guard = manager.inner.lock().unwrap();
                    if guard.generation == generation {
                        guard.info = SidecarInfo {
                            base_url,
                            status: "needs_setup".to_string(),
                            message: Some(format!(
                                "无法启动 Python Sidecar ({}): {} — 请在引导向导中一键初始化环境",
                                python_bin.display(),
                                e
                            )),
                        };
                    }
                }
            }
        });
    }

    pub fn stop(&self) {
        let mut guard = self.inner.lock().unwrap();
        if let Some(mut child) = guard.child.take() {
            let pid = child.id();
            #[cfg(windows)]
            {
                let mut kill_cmd = Command::new("taskkill");
                kill_cmd
                    .args(["/F", "/T", "/PID", &pid.to_string()])
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .creation_flags(CREATE_NO_WINDOW);
                let _ = kill_cmd.status();
            }
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    pub fn get_info(&self) -> SidecarInfo {
        let mut guard = self.inner.lock().unwrap();
        if !guard.is_external {
            if let Some(child) = guard.child.as_mut() {
                if let Ok(Some(exit_status)) = child.try_wait() {
                    guard.child = None;
                    guard.info.status = "error".to_string();
                    guard.info.message = Some(format!(
                        "Python Sidecar 进程意外退出 (code: {:?})，请打开「新手引导」修复运行环境",
                        exit_status.code()
                    ));
                }
            }
        }
        guard.info.clone()
    }

    pub fn restart(&self) -> SidecarInfo {
        self.start();
        for _ in 0..50 {
            let info = self.get_info();
            if info.status == "ready"
                || info.status == "error"
                || info.status == "needs_setup"
            {
                return info;
            }
            thread::sleep(Duration::from_millis(200));
        }
        self.get_info()
    }

    fn spawn_health_poller(&self, base_url: String, generation: u64) {
        let inner = Arc::clone(&self.inner);
        thread::spawn(move || {
            let max_attempts = 80; // up to ~20s
            for _ in 0..max_attempts {
                {
                    let mut guard = inner.lock().unwrap();
                    if guard.generation != generation {
                        return;
                    }
                    if !guard.is_external {
                        if let Some(child) = guard.child.as_mut() {
                            if let Ok(Some(status)) = child.try_wait() {
                                guard.child = None;
                                guard.info.status = "needs_setup".to_string();
                                guard.info.message = Some(format!(
                                    "Python Sidecar 启动时退出 (code: {:?})，请点击「一键初始化环境」安装所需依赖",
                                    status.code()
                                ));
                                return;
                            }
                        }
                    }
                }

                if check_health_endpoint(&base_url) {
                    let mut guard = inner.lock().unwrap();
                    if guard.generation == generation {
                        guard.info.status = "ready".to_string();
                        guard.info.message = None;
                    }
                    return;
                }

                thread::sleep(Duration::from_millis(250));
            }

            let mut guard = inner.lock().unwrap();
            if guard.generation == generation && guard.info.status == "starting" {
                guard.info.status = "needs_setup".to_string();
                guard.info.message = Some(
                    "Python Sidecar 健康检查超时，请点击「一键初始化环境」完成或修复运行环境"
                        .to_string(),
                );
            }
        });
    }
}

impl Drop for SidecarManager {
    fn drop(&mut self) {
        if Arc::strong_count(&self.inner) == 1 {
            self.stop();
        }
    }
}

fn user_home_dir() -> PathBuf {
    #[cfg(windows)]
    {
        if let Ok(p) = std::env::var("USERPROFILE") {
            return PathBuf::from(p);
        }
    }
    #[cfg(not(windows))]
    {
        if let Ok(p) = std::env::var("HOME") {
            return PathBuf::from(p);
        }
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

pub fn managed_prismdoc_dir() -> PathBuf {
    user_home_dir().join(".prismdoc")
}

fn runtime_prefs_path() -> PathBuf {
    managed_prismdoc_dir().join("runtime.json")
}

fn load_runtime_prefs() -> RuntimePrefs {
    let path = runtime_prefs_path();
    if let Ok(raw) = std::fs::read_to_string(&path) {
        if let Ok(parsed) = serde_json::from_str::<RuntimePrefs>(&raw) {
            return parsed;
        }
    }
    RuntimePrefs::default()
}

fn save_runtime_prefs(prefs: &RuntimePrefs) {
    let path = runtime_prefs_path();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(prefs) {
        let _ = std::fs::write(path, json);
    }
}

pub fn default_venv_dir() -> PathBuf {
    managed_prismdoc_dir().join(".venv")
}

pub fn default_model_dir() -> PathBuf {
    user_home_dir().join(".mineru").join("models")
}

pub fn managed_venv_dir() -> PathBuf {
    let prefs = load_runtime_prefs();
    if let Some(custom) = prefs.venv_dir {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    default_venv_dir()
}

pub fn effective_model_dir() -> PathBuf {
    let prefs = load_runtime_prefs();
    if let Some(custom) = prefs.model_dir {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    default_model_dir()
}

fn venv_python_in(venv_dir: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        venv_dir.join("Scripts").join("python.exe")
    }
    #[cfg(not(windows))]
    {
        venv_dir.join("bin").join("python")
    }
}

fn sync_model_dir_to_sidecar_config(model_dir: &Path) {
    let cfg_path = user_home_dir().join(".mineru-studio").join("config.json");
    if let Some(parent) = cfg_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let mut obj = std::fs::read_to_string(&cfg_path)
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();
    obj.insert(
        "modelDir".to_string(),
        serde_json::Value::String(model_dir.to_string_lossy().to_string()),
    );
    if let Ok(serialized) = serde_json::to_string_pretty(&serde_json::Value::Object(obj)) {
        let _ = std::fs::write(cfg_path, serialized);
    }
}

fn managed_uv_bin_dir() -> PathBuf {
    managed_prismdoc_dir().join("bin")
}

fn configure_hidden(cmd: &mut Command) {
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    {
        let _ = cmd;
    }
}

fn probe_command_ok(bin: &Path, args: &[&str]) -> bool {
    let mut cmd = Command::new(bin);
    cmd.args(args)
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    configure_hidden(&mut cmd);
    cmd.status().map(|s| s.success()).unwrap_or(false)
}

fn is_windows_store_stub(path: &Path) -> bool {
    #[cfg(windows)]
    {
        let lower = path.to_string_lossy().to_lowercase();
        lower.contains("windowsapps\\python")
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        false
    }
}

pub fn locate_uv_binary() -> Option<PathBuf> {
    let home = user_home_dir();
    let bin_name = if cfg!(windows) { "uv.exe" } else { "uv" };
    let candidates = vec![
        managed_uv_bin_dir().join(bin_name),
        home.join(".local").join("bin").join(bin_name),
        home.join(".cargo").join("bin").join(bin_name),
        PathBuf::from(bin_name),
    ];
    for cand in candidates {
        if cand.is_file() || cand == Path::new(bin_name) {
            if probe_command_ok(&cand, &["--version"]) {
                return Some(cand);
            }
        }
    }
    None
}

fn python_candidates(project_root: &Path) -> Vec<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    let home = user_home_dir();
    let custom_venv = managed_venv_dir();

    // Check configured/managed venv first (supports custom D:/E: drive path from Onboarding)
    candidates.push(venv_python_in(&custom_venv));

    #[cfg(windows)]
    {
        candidates.push(project_root.join(".venv").join("Scripts").join("python.exe"));
        candidates.push(
            project_root
                .join("python-sidecar")
                .join(".venv")
                .join("Scripts")
                .join("python.exe"),
        );
        candidates.push(home.join(".prismdoc").join(".venv").join("Scripts").join("python.exe"));
        candidates.push(home.join(".mineru-studio").join(".venv").join("Scripts").join("python.exe"));
        candidates.push(PathBuf::from("python"));
    }

    #[cfg(not(windows))]
    {
        candidates.push(project_root.join(".venv").join("bin").join("python"));
        candidates.push(
            project_root
                .join("python-sidecar")
                .join(".venv")
                .join("bin")
                .join("python"),
        );
        candidates.push(home.join(".prismdoc").join(".venv").join("bin").join("python"));
        candidates.push(home.join(".mineru-studio").join(".venv").join("bin").join("python"));
        candidates.push(PathBuf::from("python3"));
    }

    candidates
}

fn locate_ready_python(project_root: &Path) -> Option<PathBuf> {
    for cand in python_candidates(project_root) {
        if is_windows_store_stub(&cand) {
            continue;
        }
        let is_bare = cand.components().count() == 1;
        if !is_bare && !cand.is_file() {
            continue;
        }
        if probe_command_ok(&cand, &["-c", "import fastapi, uvicorn, httpx, pypdf"]) {
            return Some(cand);
        }
    }
    None
}

fn locate_any_python(project_root: &Path) -> Option<PathBuf> {
    for cand in python_candidates(project_root) {
        if is_windows_store_stub(&cand) {
            continue;
        }
        let is_bare = cand.components().count() == 1;
        if !is_bare && !cand.is_file() {
            continue;
        }
        if probe_command_ok(&cand, &["-c", "import sys; print(sys.version_info[:2])"]) {
            return Some(cand);
        }
    }
    None
}

pub fn inspect_runtime_status(resource_dir: Option<&Path>) -> RuntimeStatus {
    let platform = if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
    .to_string();

    let sidecar_loc = locate_sidecar_script(resource_dir);
    let sidecar_script_found = sidecar_loc.is_some();
    let (project_root, sidecar_dir) = match &sidecar_loc {
        Some((root, script)) => (
            root.clone(),
            script
                .parent()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default(),
        ),
        None => (
            std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")),
            String::new(),
        ),
    };

    let uv_bin = locate_uv_binary();
    let uv_found = uv_bin.is_some();
    let uv_path = uv_bin.map(|p| p.to_string_lossy().to_string());

    let ready_py = locate_ready_python(&project_root);
    let any_py = ready_py.clone().or_else(|| locate_any_python(&project_root));
    let python_found = any_py.is_some();
    let python_path = any_py.as_ref().map(|p| p.to_string_lossy().to_string());
    let venv_ready = ready_py.is_some();

    let mineru_installed = match &ready_py {
        Some(py) => probe_command_ok(py, &["-c", "import mineru"]),
        None => false,
    };

    RuntimeStatus {
        platform,
        sidecar_script_found,
        sidecar_dir,
        uv_found,
        uv_path,
        python_found,
        python_path,
        venv_ready,
        mineru_installed,
        managed_venv_dir: managed_venv_dir().to_string_lossy().to_string(),
        default_venv_dir: default_venv_dir().to_string_lossy().to_string(),
        configured_model_dir: effective_model_dir().to_string_lossy().to_string(),
        default_model_dir: default_model_dir().to_string_lossy().to_string(),
        needs_setup: !venv_ready,
    }
}

fn emit_bootstrap(
    app: &AppHandle,
    step: &str,
    progress: u8,
    log: impl Into<String>,
    done: bool,
    error: Option<String>,
) {
    let payload = RuntimeBootstrapEvent {
        step: step.to_string(),
        progress,
        log: log.into(),
        done,
        error,
    };
    let _ = app.emit("runtime-bootstrap-event", payload);
}

fn run_streaming_command(
    app: &AppHandle,
    step: &str,
    progress: u8,
    mut cmd: Command,
) -> Result<(), String> {
    configure_hidden(&mut cmd);
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("无法启动命令: {}", e))?;

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    let app_err = app.clone();
    let step_err = step.to_string();
    let err_handle = thread::spawn(move || {
        let mut last_lines: Vec<String> = Vec::new();
        if let Some(err_pipe) = stderr {
            let reader = BufReader::new(err_pipe);
            for line in reader.lines().map_while(Result::ok) {
                let trimmed = line.trim();
                if !trimmed.is_empty() {
                    emit_bootstrap(&app_err, &step_err, progress, trimmed, false, None);
                    if last_lines.len() >= 8 {
                        last_lines.remove(0);
                    }
                    last_lines.push(trimmed.to_string());
                }
            }
        }
        last_lines
    });

    if let Some(out_pipe) = stdout {
        let reader = BufReader::new(out_pipe);
        for line in reader.lines().map_while(Result::ok) {
            let trimmed = line.trim();
            if !trimmed.is_empty() {
                emit_bootstrap(app, step, progress, trimmed, false, None);
            }
        }
    }

    let stderr_tail = err_handle.join().unwrap_or_default();
    let status = child
        .wait()
        .map_err(|e| format!("等待命令退出失败: {}", e))?;
    if !status.success() {
        let tail = if stderr_tail.is_empty() {
            format!("退出码 {:?}", status.code())
        } else {
            stderr_tail.join(" | ")
        };
        return Err(tail);
    }
    Ok(())
}

fn mirror_candidates(mirror: &str) -> Vec<(&'static str, Option<&'static str>)> {
    if mirror.eq_ignore_ascii_case("cn") {
        vec![
            ("阿里云镜像", Some("https://mirrors.aliyun.com/pypi/simple")),
            ("腾讯云镜像", Some("https://mirrors.cloud.tencent.com/pypi/simple")),
            ("清华镜像", Some("https://pypi.tuna.tsinghua.edu.cn/simple")),
            ("官方 PyPI", None),
        ]
    } else {
        vec![
            ("官方 PyPI", None),
            ("阿里云镜像", Some("https://mirrors.aliyun.com/pypi/simple")),
            ("腾讯云镜像", Some("https://mirrors.cloud.tencent.com/pypi/simple")),
        ]
    }
}

fn run_uv_pip_install_with_fallback(
    app: &AppHandle,
    step: &str,
    progress: u8,
    uv_bin: &Path,
    venv_python: &Path,
    extra_args: &[&str],
    mirror: &str,
) -> Result<(), String> {
    let candidates = mirror_candidates(mirror);
    let mut last_err = String::new();

    for (idx, (label, index_url)) in candidates.iter().enumerate() {
        emit_bootstrap(
            app,
            step,
            progress,
            format!(
                "正在使用 [{}] 下载依赖 ({}/{})...",
                label,
                idx + 1,
                candidates.len()
            ),
            false,
            None,
        );

        let mut cmd = Command::new(uv_bin);
        cmd.args(["pip", "install", "--python"])
            .arg(venv_python)
            .args(extra_args);
        if let Some(url) = index_url {
            cmd.args(["--index-url", url]);
        }

        match run_streaming_command(app, step, progress, cmd) {
            Ok(()) => {
                emit_bootstrap(
                    app,
                    step,
                    progress,
                    format!("✓ 已通过 [{}] 完成安装", label),
                    false,
                    None,
                );
                return Ok(());
            }
            Err(e) => {
                last_err = format!("[{}] {}", label, e);
                if idx + 1 < candidates.len() {
                    let next_label = candidates[idx + 1].0;
                    emit_bootstrap(
                        app,
                        step,
                        progress,
                        format!("⚠ [{}] 访问失败，正在自动切换至 [{}] 重试...", label, next_label),
                        false,
                        None,
                    );
                }
            }
        }
    }

    Err(last_err)
}

pub fn bootstrap_python_env(
    app: &AppHandle,
    manager: &SidecarManager,
    install_mineru: bool,
    mirror: &str,
    venv_dir_override: Option<String>,
    model_dir_override: Option<String>,
) -> Result<RuntimeStatus, String> {
    let resource_dir = app.path().resource_dir().ok();
    let (_root, script_path) = locate_sidecar_script(resource_dir.as_deref())
        .ok_or_else(|| "未找到内置 python-sidecar/run_server.py，请重新安装 PrismDoc".to_string())?;
    let sidecar_dir = script_path
        .parent()
        .map(Path::to_path_buf)
        .ok_or_else(|| "无法定位 python-sidecar 目录".to_string())?;

    // Save user-chosen venv & model directories (falling back to C: drive defaults)
    let mut prefs = load_runtime_prefs();
    if let Some(v) = venv_dir_override {
        let t = v.trim().to_string();
        if !t.is_empty() {
            prefs.venv_dir = Some(t);
        }
    }
    if let Some(m) = model_dir_override {
        let t = m.trim().to_string();
        if !t.is_empty() {
            prefs.model_dir = Some(t);
        }
    }
    save_runtime_prefs(&prefs);

    let chosen_model_dir = effective_model_dir();
    let _ = std::fs::create_dir_all(&chosen_model_dir);
    sync_model_dir_to_sidecar_config(&chosen_model_dir);

    // Step 1: Ensure uv is available
    emit_bootstrap(app, "准备 uv 工具", 10, "正在检测本机 uv 运行时管理器...", false, None);
    let uv_bin = match locate_uv_binary() {
        Some(path) => {
            emit_bootstrap(
                app,
                "准备 uv 工具",
                20,
                format!("已检测到 uv: {}", path.display()),
                false,
                None,
            );
            path
        }
        None => {
            let bin_dir = managed_uv_bin_dir();
            let _ = std::fs::create_dir_all(&bin_dir);
            emit_bootstrap(
                app,
                "安装 uv 工具",
                15,
                format!("未检测到 uv，正在自动安装独立版 uv 到 {} ...", bin_dir.display()),
                false,
                None,
            );

            #[cfg(windows)]
            {
                let mut install_cmd = Command::new("powershell");
                install_cmd
                    .args([
                        "-NoProfile",
                        "-ExecutionPolicy",
                        "Bypass",
                        "-Command",
                        "$ProgressPreference='SilentlyContinue'; irm https://astral.sh/uv/install.ps1 | iex",
                    ])
                    .env("UV_INSTALL_DIR", &bin_dir)
                    .env("UV_NO_MODIFY_PATH", "1");
                if let Err(e) = run_streaming_command(app, "安装 uv 工具", 22, install_cmd) {
                    let msg = format!("自动安装 uv 失败: {}", e);
                    emit_bootstrap(app, "安装 uv 工具", 22, &msg, true, Some(msg.clone()));
                    return Err(msg);
                }
            }

            #[cfg(not(windows))]
            {
                let mut install_cmd = Command::new("sh");
                install_cmd
                    .args(["-c", "curl -LsSf https://astral.sh/uv/install.sh | sh"])
                    .env("UV_INSTALL_DIR", &bin_dir)
                    .env("UV_NO_MODIFY_PATH", "1");
                if let Err(e) = run_streaming_command(app, "安装 uv 工具", 22, install_cmd) {
                    let msg = format!("自动安装 uv 失败: {}", e);
                    emit_bootstrap(app, "安装 uv 工具", 22, &msg, true, Some(msg.clone()));
                    return Err(msg);
                }
            }

            locate_uv_binary().ok_or_else(|| {
                let msg = "uv 安装完成后未在预期目录找到可执行文件，请检查网络或手动安装 uv".to_string();
                emit_bootstrap(app, "安装 uv 工具", 24, &msg, true, Some(msg.clone()));
                msg
            })?
        }
    };

    // Step 2: Stop running Sidecar first so Windows releases python.exe & DLL locks,
    // and reuse an already-healthy venv instead of overwriting python.exe (prevents os error 32).
    emit_bootstrap(
        app,
        "准备 Python 3.12 虚拟环境",
        30,
        "正在暂停本地 Sidecar 服务以释放文件占用...",
        false,
        None,
    );
    manager.stop();
    thread::sleep(Duration::from_millis(400));

    let venv_dir = managed_venv_dir();
    if let Some(parent) = venv_dir.parent() {
        let _ = std::fs::create_dir_all(parent);
    }

    let venv_python = venv_python_in(&venv_dir);
    if venv_python.is_file() && probe_command_ok(&venv_python, &["--version"]) {
        emit_bootstrap(
            app,
            "复用已有 Python 虚拟环境",
            45,
            format!(
                "检测到已有可用的 Python 虚拟环境 ({})，跳过重建，直接校验与补装依赖...",
                venv_dir.display()
            ),
            false,
            None,
        );
    } else {
        emit_bootstrap(
            app,
            "创建 Python 3.12 虚拟环境",
            35,
            format!("正在使用 uv 创建独立 Python 3.12 环境: {}", venv_dir.display()),
            false,
            None,
        );

        let mut venv_cmd = Command::new(&uv_bin);
        venv_cmd
            .args(["venv", "--python", "3.12", "--seed", "--allow-existing"])
            .arg(&venv_dir);
        if let Err(e) = run_streaming_command(app, "创建 Python 3.12 虚拟环境", 45, venv_cmd) {
            let msg = format!("创建 Python 3.12 虚拟环境失败: {}", e);
            emit_bootstrap(app, "创建 Python 3.12 虚拟环境", 45, &msg, true, Some(msg.clone()));
            return Err(msg);
        }
    }

    if !venv_python.is_file() {
        let msg = format!("虚拟环境创建后未找到 Python: {}", venv_python.display());
        emit_bootstrap(app, "创建 Python 3.12 虚拟环境", 48, &msg, true, Some(msg.clone()));
        return Err(msg);
    }

    // Step 3: Install lightweight Sidecar core packages (with automatic mirror fallback)
    let use_cn_mirror = mirror.eq_ignore_ascii_case("cn");
    emit_bootstrap(
        app,
        "安装轻量 Sidecar 核心依赖",
        58,
        if use_cn_mirror {
            "正在通过国内加速源（阿里云/腾讯云自动切换）安装 FastAPI / pypdf / httpx / python-docx 等核心依赖..."
        } else {
            "正在从官方 PyPI（失败自动回退镜像）安装 FastAPI / pypdf / httpx / python-docx 等核心依赖..."
        },
        false,
        None,
    );

    let core_pkgs = [
        "fastapi>=0.115.0,<1.0.0",
        "uvicorn[standard]>=0.32.0,<1.0.0",
        "pydantic>=2.9.0,<3.0.0",
        "pypdfium2>=4.30.0",
        "Pillow>=10.4.0",
        "pypdf>=5.0.0",
        "httpx>=0.27.0",
        "python-docx>=1.1.2",
    ];
    if let Err(e) = run_uv_pip_install_with_fallback(
        app,
        "安装轻量 Sidecar 核心依赖",
        72,
        &uv_bin,
        &venv_python,
        &core_pkgs,
        mirror,
    ) {
        let msg = format!("安装 Sidecar 核心依赖失败（已尝试所有备用源）: {}", e);
        emit_bootstrap(app, "安装轻量 Sidecar 核心依赖", 72, &msg, true, Some(msg.clone()));
        return Err(msg);
    }

    // Step 4: Optionally install local MinerU engine (strict verification — never report false success!)
    let mut mineru_install_error: Option<String> = None;
    if install_mineru {
        emit_bootstrap(
            app,
            "安装本地 MinerU 推理引擎",
            80,
            "正在安装 mineru>=4.0,<5 本地引擎包（支持多源自动切换，首次下载约 1–3 分钟）...",
            false,
            None,
        );
        match run_uv_pip_install_with_fallback(
            app,
            "安装本地 MinerU 推理引擎",
            88,
            &uv_bin,
            &venv_python,
            &["-U", "mineru>=4.0,<5"],
            mirror,
        ) {
            Ok(()) => {
                emit_bootstrap(
                    app,
                    "校验本地 MinerU 推理引擎",
                    91,
                    "正在校验 mineru 模块是否可正常导入...",
                    false,
                    None,
                );
                if !probe_command_ok(&venv_python, &["-c", "import mineru"]) {
                    mineru_install_error = Some(
                        "mineru 安装命令已返回，但 Python 虚拟环境中无法导入 `mineru` 模块，请检查磁盘空间或网络后重试。"
                            .to_string(),
                    );
                }
            }
            Err(e) => {
                mineru_install_error = Some(format!(
                    "安装本地 MinerU 引擎失败（已尝试所有镜像源）：{}",
                    e
                ));
            }
        }
    }

    // Step 5: Always restart Sidecar so lightweight core environment stays usable
    emit_bootstrap(
        app,
        "启动本地 Sidecar 服务",
        95,
        format!("核心依赖已就绪 ({})，正在启动 PrismDoc Sidecar...", sidecar_dir.display()),
        false,
        None,
    );
    let sidecar_info = manager.restart();
    let final_status = inspect_runtime_status(resource_dir.as_deref());

    // Never report success if the user explicitly requested MinerU installation and it failed
    if let Some(err_msg) = mineru_install_error {
        emit_bootstrap(
            app,
            "安装本地 MinerU 推理引擎失败",
            95,
            &err_msg,
            true,
            Some(err_msg.clone()),
        );
        return Err(err_msg);
    }
    if install_mineru && !final_status.mineru_installed {
        let err_msg = "安装后检测仍未发现本地 MinerU 引擎，请检查上方日志或切换下载源后重试。".to_string();
        emit_bootstrap(
            app,
            "校验本地 MinerU 推理引擎失败",
            95,
            &err_msg,
            true,
            Some(err_msg.clone()),
        );
        return Err(err_msg);
    }

    if sidecar_info.status == "ready" {
        emit_bootstrap(
            app,
            "环境初始化完成",
            100,
            format!(
                "PrismDoc 运行环境已就绪 ({}){}",
                sidecar_info.base_url,
                if final_status.mineru_installed {
                    " · 本地 MinerU 引擎已安装"
                } else {
                    ""
                }
            ),
            true,
            None,
        );
        Ok(final_status)
    } else {
        let msg = sidecar_info
            .message
            .unwrap_or_else(|| "Sidecar 启动未就绪，请尝试手动重启".to_string());
        emit_bootstrap(app, "启动本地 Sidecar 服务", 96, &msg, true, Some(msg.clone()));
        Err(msg)
    }
}

fn allocate_free_port() -> std::io::Result<u16> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let port = listener.local_addr()?.port();
    drop(listener);
    Ok(port)
}

fn locate_sidecar_script(resource_dir: Option<&Path>) -> Option<(PathBuf, PathBuf)> {
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Some(res) = resource_dir {
        roots.push(res.to_path_buf());
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            roots.push(parent.to_path_buf());
            if let Some(contents_dir) = parent.parent() {
                roots.push(contents_dir.join("Resources"));
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        roots.push(cwd);
    }

    for start in roots {
        let mut cursor = Some(start.as_path());
        for _ in 0..6 {
            if let Some(dir) = cursor {
                let direct = dir.join("python-sidecar").join("run_server.py");
                if direct.is_file() {
                    return Some((dir.to_path_buf(), direct));
                }
                let up_candidate = dir.join("_up_").join("python-sidecar").join("run_server.py");
                if up_candidate.is_file() {
                    return Some((dir.join("_up_"), up_candidate));
                }
                let resources_candidate = dir
                    .join("Resources")
                    .join("python-sidecar")
                    .join("run_server.py");
                if resources_candidate.is_file() {
                    return Some((dir.join("Resources"), resources_candidate));
                }
                cursor = dir.parent();
            } else {
                break;
            }
        }
    }
    None
}

fn check_health_endpoint(base_url: &str) -> bool {
    let stripped = base_url
        .strip_prefix("http://")
        .or_else(|| base_url.strip_prefix("https://"))
        .unwrap_or(base_url);
    let authority = stripped.split('/').next().unwrap_or(stripped);
    let addr = match authority.to_socket_addrs().ok().and_then(|mut it| it.next()) {
        Some(a) => a,
        None => return false,
    };

    let mut stream = match TcpStream::connect_timeout(&addr, Duration::from_millis(400)) {
        Ok(s) => s,
        Err(_) => return false,
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(600)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(600)));

    let request = format!(
        "GET /api/health HTTP/1.1\r\nHost: {}\r\nConnection: close\r\n\r\n",
        authority
    );
    if stream.write_all(request.as_bytes()).is_err() {
        return false;
    }

    let mut buf = [0u8; 256];
    match stream.read(&mut buf) {
        Ok(n) if n > 0 => {
            let head = String::from_utf8_lossy(&buf[..n]);
            head.starts_with("HTTP/1.1 200") || head.starts_with("HTTP/1.0 200")
        }
        _ => false,
    }
}
