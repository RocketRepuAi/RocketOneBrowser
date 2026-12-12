use base64::Engine;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;

/// Shared bandwidth limiter and live throughput counters for GX Control
pub struct BandwidthController {
    /// 0 = unlimited; otherwise bytes per second limit
    pub limit_bytes_per_sec: AtomicU64,
    pub upload_bytes_acc: AtomicU64,
    pub download_bytes_acc: AtomicU64,
}

impl BandwidthController {
    pub fn new() -> Self {
        Self {
            limit_bytes_per_sec: AtomicU64::new(0),
            upload_bytes_acc: AtomicU64::new(0),
            download_bytes_acc: AtomicU64::new(0),
        }
    }

    pub fn set_limit_mbps(&self, enabled: bool, mb_per_sec: f64) {
        if !enabled || mb_per_sec <= 0.0 {
            self.limit_bytes_per_sec.store(0, Ordering::Relaxed);
        } else {
            let bps = (mb_per_sec * 1024.0 * 1024.0) as u64;
            self.limit_bytes_per_sec.store(bps.max(64 * 1024), Ordering::Relaxed);
        }
    }

    pub fn take_throughput_mbps(&self) -> (f64, f64) {
        let up = self.upload_bytes_acc.swap(0, Ordering::Relaxed) as f64 / (1024.0 * 1024.0);
        let down = self.download_bytes_acc.swap(0, Ordering::Relaxed) as f64 / (1024.0 * 1024.0);
        (
            (up * 100.0).round() / 100.0,
            (down * 100.0).round() / 100.0,
        )
    }
}

#[derive(Debug, Clone)]
pub enum UpstreamMode {
    Direct,
    ZapretOne { warp_socks_active: Arc<AtomicBool> },
    Custom(String),
}

pub struct ProfileProxyHandle {
    pub port: u16,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

impl ProfileProxyHandle {
    pub fn stop(&mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
    }
}

/// Starts a lightweight local HTTP/CONNECT proxy for a Camoufox profile.
/// Enforces live GX Control Network Limiter and routes traffic via Direct, WARP SOCKS5, or custom proxy.
pub async fn start_profile_proxy(
    mode: UpstreamMode,
    bw: Arc<BandwidthController>,
) -> Result<ProfileProxyHandle, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("Не удалось открыть локальный прокси-порт: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("local_addr error: {e}"))?
        .port();

    let (tx, mut rx) = oneshot::channel::<()>();

    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = &mut rx => break,
                accepted = listener.accept() => {
                    if let Ok((stream, _)) = accepted {
                        let _ = stream.set_nodelay(true);
                        let m = mode.clone();
                        let b = bw.clone();
                        tokio::spawn(async move {
                            let _ = handle_client(stream, m, b).await;
                        });
                    }
                }
            }
        }
    });

    Ok(ProfileProxyHandle {
        port,
        shutdown_tx: Some(tx),
    })
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4)
        .position(|w| w == b"\r\n\r\n")
        .map(|i| i + 4)
}

async fn handle_client(
    mut client: TcpStream,
    mode: UpstreamMode,
    bw: Arc<BandwidthController>,
) -> Result<(), String> {
    let mut header_buf = Vec::with_capacity(2048);
    let mut tmp = [0u8; 4096];
    let header_end = loop {
        if header_buf.len() >= 16384 {
            return Ok(());
        }
        let n = client.read(&mut tmp).await.map_err(|e| e.to_string())?;
        if n == 0 {
            return Ok(());
        }
        header_buf.extend_from_slice(&tmp[..n]);
        if let Some(end) = find_header_end(&header_buf) {
            break end;
        }
    };

    let req_str = String::from_utf8_lossy(&header_buf[..header_end]);
    let first_line = req_str.lines().next().unwrap_or("");
    let parts: Vec<&str> = first_line.split_whitespace().collect();
    if parts.len() < 3 {
        return Ok(());
    }

    let method = parts[0];
    let target = parts[1];

    if method.eq_ignore_ascii_case("CONNECT") {
        let (host, port) = split_host_port(target, 443);
        let upstream = connect_upstream(&host, port, &mode).await?;
        let _ = upstream.set_nodelay(true);
        client
            .write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")
            .await
            .map_err(|e| e.to_string())?;
        relay_throttled(client, upstream, bw).await;
    } else {
        // Plain HTTP request: extract host from URL or Host header
        let (host, port) = extract_http_target(target, &req_str);
        let mut upstream = connect_upstream(&host, port, &mode).await?;
        let _ = upstream.set_nodelay(true);
        upstream
            .write_all(&header_buf)
            .await
            .map_err(|e| e.to_string())?;
        bw.upload_bytes_acc
            .fetch_add(header_buf.len() as u64, Ordering::Relaxed);
        relay_throttled(client, upstream, bw).await;
    }

    Ok(())
}

fn split_host_port(s: &str, default_port: u16) -> (String, u16) {
    if let Some(idx) = s.rfind(':') {
        if let Ok(p) = s[idx + 1..].parse::<u16>() {
            return (s[..idx].trim_matches(['[', ']']).to_string(), p);
        }
    }
    (s.trim_matches(['[', ']']).to_string(), default_port)
}

fn extract_http_target(url: &str, full_req: &str) -> (String, u16) {
    if let Some(rest) = url.strip_prefix("http://") {
        let host_part = rest.split('/').next().unwrap_or("");
        return split_host_port(host_part, 80);
    }
    for line in full_req.lines().skip(1) {
        if let Some(val) = line.strip_prefix("Host:").or_else(|| line.strip_prefix("host:")) {
            return split_host_port(val.trim(), 80);
        }
    }
    ("localhost".to_string(), 80)
}

async fn connect_upstream(
    host: &str,
    port: u16,
    mode: &UpstreamMode,
) -> Result<TcpStream, String> {
    match mode {
        UpstreamMode::Direct => TcpStream::connect((host, port))
            .await
            .map_err(|e| e.to_string()),
        UpstreamMode::ZapretOne { warp_socks_active } => {
            if warp_socks_active.load(Ordering::Relaxed) {
                if let Ok(stream) =
                    connect_via_socks5("127.0.0.1", 40000, None, None, host, port).await
                {
                    return Ok(stream);
                }
            }
            TcpStream::connect((host, port))
                .await
                .map_err(|e| e.to_string())
        }
        UpstreamMode::Custom(proxy_url) => {
            let trimmed = proxy_url.trim();
            if trimmed.is_empty() {
                return TcpStream::connect((host, port))
                    .await
                    .map_err(|e| e.to_string());
            }
            if let Some(rest) = trimmed
                .strip_prefix("socks5://")
                .or_else(|| trimmed.strip_prefix("socks5h://"))
            {
                let (user, pass, hp) = parse_proxy_auth(rest);
                let (phost, pport) = split_host_port(&hp, 1080);
                connect_via_socks5(&phost, pport, user.as_deref(), pass.as_deref(), host, port)
                    .await
            } else {
                let rest = trimmed
                    .strip_prefix("http://")
                    .or_else(|| trimmed.strip_prefix("https://"))
                    .unwrap_or(trimmed);
                let (user, pass, hp) = parse_proxy_auth(rest);
                let (phost, pport) = split_host_port(&hp, 8080);
                connect_via_http_proxy(&phost, pport, user.as_deref(), pass.as_deref(), host, port)
                    .await
            }
        }
    }
}

fn parse_proxy_auth(rest: &str) -> (Option<String>, Option<String>, String) {
    let clean = rest.trim_end_matches('/');
    if let Some((creds, hp)) = clean.rsplit_once('@') {
        if let Some((u, p)) = creds.split_once(':') {
            return (Some(u.to_string()), Some(p.to_string()), hp.to_string());
        }
        return (Some(creds.to_string()), Some(String::new()), hp.to_string());
    }
    (None, None, clean.to_string())
}

async fn connect_via_http_proxy(
    proxy_host: &str,
    proxy_port: u16,
    user: Option<&str>,
    pass: Option<&str>,
    target_host: &str,
    target_port: u16,
) -> Result<TcpStream, String> {
    let mut stream = TcpStream::connect((proxy_host, proxy_port))
        .await
        .map_err(|e| format!("HTTP proxy connect error: {e}"))?;

    let mut req = format!(
        "CONNECT {target_host}:{target_port} HTTP/1.1\r\nHost: {target_host}:{target_port}\r\n"
    );
    if let Some(u) = user {
        let p = pass.unwrap_or("");
        let encoded = base64::engine::general_purpose::STANDARD.encode(format!("{u}:{p}"));
        req.push_str(&format!("Proxy-Authorization: Basic {encoded}\r\n"));
    }
    req.push_str("\r\n");

    stream
        .write_all(req.as_bytes())
        .await
        .map_err(|e| e.to_string())?;

    let mut resp = Vec::with_capacity(512);
    let mut chunk = [0u8; 1024];
    while resp.len() < 4096 {
        let n = stream.read(&mut chunk).await.map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        resp.extend_from_slice(&chunk[..n]);
        if find_header_end(&resp).is_some() {
            break;
        }
    }
    let text = String::from_utf8_lossy(&resp);
    if text.starts_with("HTTP/1.1 200") || text.starts_with("HTTP/1.0 200") {
        Ok(stream)
    } else {
        Err(format!("HTTP proxy rejected CONNECT: {}", text.lines().next().unwrap_or("")))
    }
}

async fn connect_via_socks5(
    proxy_host: &str,
    proxy_port: u16,
    user: Option<&str>,
    pass: Option<&str>,
    target_host: &str,
    target_port: u16,
) -> Result<TcpStream, String> {
    let connect_timeout = if proxy_host == "127.0.0.1" || proxy_host == "localhost" {
        Duration::from_millis(350)
    } else {
        Duration::from_secs(5)
    };
    let mut stream = tokio::time::timeout(
        connect_timeout,
        TcpStream::connect((proxy_host, proxy_port)),
    )
    .await
    .map_err(|_| "SOCKS5 timeout".to_string())?
    .map_err(|e| format!("SOCKS5 connect error: {e}"))?;

    // Greeting
    if user.is_some() {
        stream.write_all(&[0x05, 0x02, 0x00, 0x02]).await.map_err(|e| e.to_string())?;
    } else {
        stream.write_all(&[0x05, 0x01, 0x00]).await.map_err(|e| e.to_string())?;
    }

    let mut method_resp = [0u8; 2];
    stream.read_exact(&mut method_resp).await.map_err(|e| e.to_string())?;
    if method_resp[0] != 0x05 {
        return Err("Invalid SOCKS5 response".to_string());
    }

    if method_resp[1] == 0x02 {
        let u = user.unwrap_or("").as_bytes();
        let p = pass.unwrap_or("").as_bytes();
        let mut auth = Vec::with_capacity(3 + u.len() + p.len());
        auth.push(0x01);
        auth.push(u.len() as u8);
        auth.extend_from_slice(u);
        auth.push(p.len() as u8);
        auth.extend_from_slice(p);
        stream.write_all(&auth).await.map_err(|e| e.to_string())?;

        let mut auth_resp = [0u8; 2];
        stream.read_exact(&mut auth_resp).await.map_err(|e| e.to_string())?;
        if auth_resp[1] != 0x00 {
            return Err("SOCKS5 authentication failed".to_string());
        }
    } else if method_resp[1] != 0x00 {
        return Err("SOCKS5 no acceptable auth method".to_string());
    }

    // CONNECT request using domain name (ATYP = 0x03)
    let host_bytes = target_host.as_bytes();
    let mut req = Vec::with_capacity(7 + host_bytes.len());
    req.extend_from_slice(&[0x05, 0x01, 0x00, 0x03, host_bytes.len() as u8]);
    req.extend_from_slice(host_bytes);
    req.extend_from_slice(&target_port.to_be_bytes());
    stream.write_all(&req).await.map_err(|e| e.to_string())?;

    let mut head = [0u8; 4];
    stream.read_exact(&mut head).await.map_err(|e| e.to_string())?;
    if head[1] != 0x00 {
        return Err(format!("SOCKS5 connect failed (code {})", head[1]));
    }

    // Drain bound address
    match head[3] {
        0x01 => {
            let mut skip = [0u8; 6];
            let _ = stream.read_exact(&mut skip).await;
        }
        0x03 => {
            let mut len = [0u8; 1];
            let _ = stream.read_exact(&mut len).await;
            let mut skip = vec![0u8; len[0] as usize + 2];
            let _ = stream.read_exact(&mut skip).await;
        }
        0x04 => {
            let mut skip = [0u8; 18];
            let _ = stream.read_exact(&mut skip).await;
        }
        _ => {}
    }

    Ok(stream)
}

async fn relay_throttled(mut client: TcpStream, mut upstream: TcpStream, bw: Arc<BandwidthController>) {
    // Fast path when GX Network Limiter is OFF: zero extra task spawns, zero extra Vec allocations!
    if bw.limit_bytes_per_sec.load(Ordering::Relaxed) == 0 {
        if let Ok((up, down)) = tokio::io::copy_bidirectional(&mut client, &mut upstream).await {
            bw.upload_bytes_acc.fetch_add(up, Ordering::Relaxed);
            bw.download_bytes_acc.fetch_add(down, Ordering::Relaxed);
        }
        return;
    }

    let (cr, cw) = client.into_split();
    let (ur, uw) = upstream.into_split();

    let bw_up = bw.clone();
    let bw_down = bw;

    let up_task = tokio::spawn(async move {
        let _ = copy_throttled(cr, uw, bw_up, true).await;
    });
    let down_task = tokio::spawn(async move {
        let _ = copy_throttled(ur, cw, bw_down, false).await;
    });

    let _ = tokio::join!(up_task, down_task);
}

async fn copy_throttled<R: AsyncRead + Unpin, W: AsyncWrite + Unpin>(
    mut reader: R,
    mut writer: W,
    bw: Arc<BandwidthController>,
    is_upload: bool,
) -> std::io::Result<()> {
    let mut buf = vec![0u8; 64 * 1024];
    let mut window_start = Instant::now();
    let mut window_bytes: u64 = 0;

    loop {
        let n = reader.read(&mut buf).await?;
        if n == 0 {
            let _ = writer.shutdown().await;
            return Ok(());
        }
        writer.write_all(&buf[..n]).await?;

        if is_upload {
            bw.upload_bytes_acc.fetch_add(n as u64, Ordering::Relaxed);
        } else {
            bw.download_bytes_acc.fetch_add(n as u64, Ordering::Relaxed);
        }

        let limit = bw.limit_bytes_per_sec.load(Ordering::Relaxed);
        if limit > 0 {
            window_bytes += n as u64;
            let elapsed = window_start.elapsed();
            let expected = Duration::from_secs_f64((window_bytes as f64) / (limit as f64));
            if expected > elapsed {
                tokio::time::sleep(expected - elapsed).await;
            }
            if window_start.elapsed() >= Duration::from_secs(1) {
                window_start = Instant::now();
                window_bytes = 0;
            }
        }
    }
}
