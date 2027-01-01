use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SidecarInfo {
    pub base_url: String,
    pub status: String, // "starting" | "ready" | "error"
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
    pub needs_setup: bool,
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
                    message: Some("正在初始化 Python Sidecar...".to_string()),
                },
                generation: 0,
                is_external: false,
            })),
        }
    }

    pub fn start(&self) {
        self.stop();

        let generation = {
            let mut guard = self.inner.lock().unwrap();
            guard.generation += 1;
            guard.info.status = "starting".to_string();
            guard.info.message = Some("正在启动 Python Sidecar...".to_string());
            guard.generation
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

        let port = match allocate_free_port() {
            Ok(p) => p,
            Err(e) => {
                let mut guard = self.inner.lock().unwrap();
                guard.info = SidecarInfo {
                    base_url: String::new(),
                    status: "error".to_string(),
                    message: Some(format!("无法分配本地空闲端口: {}", e)),
                };
                return;
            }
        };

        let base_url = format!("http://127.0.0.1:{}", port);

        let (project_root, script_path) = match locate_sidecar_script() {
            Some(pair) => pair,
            None => {
                let mut guard = self.inner.lock().unwrap();
                guard.info = SidecarInfo {
                    base_url,
                    status: "error".to_string(),
                    message: Some("未找到 python-sidecar/run_server.py".to_string()),
                };
                return;
            }
        };

        let python_bin = locate_python_binary(&project_root);
        let sidecar_dir = script_path
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| project_root.join("python-sidecar"));

        let mut cmd = Command::new(&python_bin);
        cmd.arg(&script_path)
            .arg("--port")
            .arg(port.to_string())
            .current_dir(&sidecar_dir)
            .env("PYTHONUNBUFFERED", "1")
            .stdout(Stdio::null())
            .stderr(Stdio::null());

        #[cfg(windows)]
        {
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        match cmd.spawn() {
            Ok(child) => {
                {
                    let mut guard = self.inner.lock().unwrap();
                    guard.child = Some(child);
                    guard.is_external = false;
                    guard.info = SidecarInfo {
                        base_url: base_url.clone(),
                        status: "starting".to_string(),
                        message: Some(format!("Python Sidecar 启动中 (port {})...", port)),
                    };
                }
                self.spawn_health_poller(base_url, generation);
            }
            Err(e) => {
                let mut guard = self.inner.lock().unwrap();
                guard.info = SidecarInfo {
                    base_url,
                    status: "error".to_string(),
                    message: Some(format!(
                        "启动 Python Sidecar 失败 ({}): {} — 可点击「环境引导」一键初始化 Python 3.12 环境",
                        python_bin.display(),
                        e
                    )),
                };
            }
        }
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
                        "Python Sidecar 进程意外退出 (code: {:?})，可能缺少依赖，请打开「环境引导」一键配置",
                        exit_status.code()
                    ));
                }
            }
        }
        guard.info.clone()
    }

    pub fn restart(&self) -> SidecarInfo {
        self.start();
        for _ in 0..35 {
            let info = self.get_info();
            if info.status == "ready" || info.status == "error" {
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
                                guard.info.status = "error".to_string();
                                guard.info.message = Some(format!(
                                    "Python Sidecar 启动时退出 (code: {:?})，请点击「环境引导」一键安装依赖",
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
                guard.info.status = "error".to_string();
                guard.info.message = Some(
                    "Python Sidecar 健康检查超时，请点击「环境引导」初始化或修复 Python 运行环境"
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

pub fn managed_venv_dir() -> PathBuf {
    managed_prismdoc_dir().join(".venv")
}

fn managed_venv_python() -> PathBuf {
    #[cfg(windows)]
    {
        managed_venv_dir().join("Scripts").join("python.exe")
    }
    #[cfg(not(windows))]
    {
        managed_venv_dir().join("bin").join("python")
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
        if cand.is_file() || (cand == Path::new(bin_name) && probe_command_ok(&cand, &["--version"]))
        {
            if probe_command_ok(&cand, &["--version"]) {
                return Some(cand);
            }
        }
    }
    None
}

pub fn inspect_runtime_status() -> RuntimeStatus {
    let platform = if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
    .to_string();

    let sidecar_loc = locate_sidecar_script();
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

    let py_bin = locate_python_binary(&project_root);
    let python_found = probe_command_ok(&py_bin, &["--version"]);
    let python_path = if python_found {
        Some(py_bin.to_string_lossy().to_string())
    } else {
        None
    };

    let venv_ready = if python_found {
        probe_command_ok(&py_bin, &["-c", "import fastapi, uvicorn, httpx, pypdf"])
    } else {
        false
    };

    let mineru_installed = if python_found {
        probe_command_ok(&py_bin, &["-c", "import mineru"])
    } else {
        false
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

pub fn bootstrap_python_env(
    app: &AppHandle,
    manager: &SidecarManager,
    install_mineru: bool,
    mirror: &str,
) -> Result<RuntimeStatus, String> {
    let (_root, script_path) = locate_sidecar_script()
        .ok_or_else(|| "未找到内置 python-sidecar/run_server.py，请重新安装 PrismDoc".to_string())?;
    let sidecar_dir = script_path
        .parent()
        .map(Path::to_path_buf)
        .ok_or_else(|| "无法定位 python-sidecar 目录".to_string())?;
    let req_file = sidecar_dir.join("requirements.txt");
    if !req_file.is_file() {
        return Err(format!("未找到依赖清单: {}", req_file.display()));
    }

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

    // Step 2: Create Python 3.12 isolated venv at ~/.prismdoc/.venv
    let venv_dir = managed_venv_dir();
    if let Some(parent) = venv_dir.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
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

    let venv_python = managed_venv_python();
    if !venv_python.is_file() {
        let msg = format!("虚拟环境创建后未找到 Python: {}", venv_python.display());
        emit_bootstrap(app, "创建 Python 3.12 虚拟环境", 48, &msg, true, Some(msg.clone()));
        return Err(msg);
    }

    // Step 3: Install lightweight Sidecar requirements
    let use_cn_mirror = mirror.eq_ignore_ascii_case("cn");
    emit_bootstrap(
        app,
        "安装 Sidecar 核心依赖",
        58,
        if use_cn_mirror {
            "正在通过清华镜像源安装 FastAPI / pypdf / httpx 等核心依赖..."
        } else {
            "正在从官方 PyPI 安装 FastAPI / pypdf / httpx 等核心依赖..."
        },
        false,
        None,
    );

    let mut pip_cmd = Command::new(&uv_bin);
    pip_cmd
        .args(["pip", "install", "--python"])
        .arg(&venv_python)
        .arg("-r")
        .arg(&req_file);
    if use_cn_mirror {
        pip_cmd.args(["--index-url", "https://pypi.tuna.tsinghua.edu.cn/simple"]);
    }
    if let Err(e) = run_streaming_command(app, "安装 Sidecar 核心依赖", 72, pip_cmd) {
        let msg = format!("安装 Sidecar 依赖失败: {}", e);
        emit_bootstrap(app, "安装 Sidecar 核心依赖", 72, &msg, true, Some(msg.clone()));
        return Err(msg);
    }

    // Step 4: Optionally install local MinerU engine
    if install_mineru {
        emit_bootstrap(
            app,
            "安装本地 MinerU 推理引擎",
            80,
            "正在安装 mineru 本地引擎包（首次下载可能需要 1–3 分钟）...",
            false,
            None,
        );
        let mut mineru_cmd = Command::new(&uv_bin);
        mineru_cmd
            .args(["pip", "install", "--python"])
            .arg(&venv_python)
            .args(["-U", "mineru"]);
        if use_cn_mirror {
            mineru_cmd.args(["--index-url", "https://pypi.tuna.tsinghua.edu.cn/simple"]);
        }
        if let Err(e) = run_streaming_command(app, "安装本地 MinerU 推理引擎", 90, mineru_cmd) {
            let msg = format!("安装本地 MinerU 失败（Sidecar 核心依赖已装好，仍可先使用云端 API）: {}", e);
            emit_bootstrap(app, "安装本地 MinerU 推理引擎", 90, &msg, false, None);
        }
    }

    // Step 5: Restart Sidecar and verify ready
    emit_bootstrap(
        app,
        "启动本地 Sidecar 服务",
        95,
        "依赖准备完毕，正在拉起 PrismDoc Python Sidecar...",
        false,
        None,
    );
    let sidecar_info = manager.restart();
    let final_status = inspect_runtime_status();

    if sidecar_info.status == "ready" {
        emit_bootstrap(
            app,
            "环境初始化完成",
            100,
            format!("PrismDoc 运行环境就绪 ({})", sidecar_info.base_url),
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

fn locate_sidecar_script() -> Option<(PathBuf, PathBuf)> {
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        roots.push(cwd);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            roots.push(parent.to_path_buf());
            // macOS .app bundle: PrismDoc.app/Contents/MacOS/prismdoc -> Contents/Resources
            if let Some(contents_dir) = parent.parent() {
                roots.push(contents_dir.join("Resources"));
            }
        }
    }

    for start in roots {
        let mut cursor = Some(start.as_path());
        for _ in 0..6 {
            if let Some(dir) = cursor {
                let candidate = dir.join("python-sidecar").join("run_server.py");
                if candidate.is_file() {
                    return Some((dir.to_path_buf(), candidate));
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

fn locate_python_binary(project_root: &Path) -> PathBuf {
    let mut candidates: Vec<PathBuf> = Vec::new();
    let home = user_home_dir();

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
    }

    for path in candidates {
        if path.is_file() {
            return path;
        }
    }

    #[cfg(windows)]
    {
        PathBuf::from("python")
    }
    #[cfg(not(windows))]
    {
        PathBuf::from("python3")
    }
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
