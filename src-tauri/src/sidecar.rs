use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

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
                        "启动 Python Sidecar 失败 ({}): {}",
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
                        "Python Sidecar 进程意外退出 (code: {:?})",
                        exit_status.code()
                    ));
                }
            }
        }
        guard.info.clone()
    }

    pub fn restart(&self) -> SidecarInfo {
        self.start();
        // Wait briefly for quick health check so UI gets updated state promptly
        for _ in 0..20 {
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
                                    "Python Sidecar 启动时退出 (code: {:?})",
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
                guard.info.message = Some("Python Sidecar 健康检查超时，请检查 Python 虚拟环境".to_string());
            }
        });
    }
}

impl Drop for SidecarManager {
    fn drop(&mut self) {
        // Only terminate if this is the final strong reference
        if Arc::strong_count(&self.inner) == 1 {
            self.stop();
        }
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
        if let Ok(profile) = std::env::var("USERPROFILE") {
            let home = PathBuf::from(profile);
            candidates.push(home.join(".prismdoc").join(".venv").join("Scripts").join("python.exe"));
            candidates.push(home.join(".mineru-studio").join(".venv").join("Scripts").join("python.exe"));
        }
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
        if let Ok(home_str) = std::env::var("HOME") {
            let home = PathBuf::from(home_str);
            candidates.push(home.join(".prismdoc").join(".venv").join("bin").join("python"));
            candidates.push(home.join(".mineru-studio").join(".venv").join("bin").join("python"));
        }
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
