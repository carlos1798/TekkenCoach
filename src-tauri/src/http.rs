//! Just enough HTTP to talk to our own server on loopback.

use std::{
    io::{Read, Write},
    net::{Ipv4Addr, SocketAddr, TcpStream},
    time::Duration,
};

/// Returns the JSON body of a 200 response, or `None` for anything else.
pub fn request(
    method: &str,
    port: u16,
    path: &str,
    timeout: Duration,
) -> Option<serde_json::Value> {
    let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let mut stream =
        TcpStream::connect_timeout(&addr, timeout.min(Duration::from_millis(500))).ok()?;
    stream.set_read_timeout(Some(timeout)).ok()?;
    stream.set_write_timeout(Some(timeout)).ok()?;
    let head = format!(
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    );
    stream.write_all(head.as_bytes()).ok()?;
    let mut raw = Vec::new();
    // Bounded, because an unknown program may be the one answering on this port.
    stream.take(1 << 20).read_to_end(&mut raw).ok()?;
    parse(&raw)
}

fn parse(raw: &[u8]) -> Option<serde_json::Value> {
    let split = raw.windows(4).position(|w| w == b"\r\n\r\n")?;
    let status = raw[..split].split(|&b| b == b' ').nth(1)?;
    if status != b"200" {
        return None;
    }
    serde_json::from_slice(&raw[split + 4..]).ok()
}

#[cfg(test)]
mod tests {
    use super::parse;

    #[test]
    fn reads_only_successful_json() {
        let ok = b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"ok\":true}";
        assert_eq!(parse(ok).unwrap()["ok"], true);
        assert!(parse(b"HTTP/1.1 404 Not Found\r\n\r\n{}").is_none());
        assert!(parse(b"HTTP/1.1 200 OK\r\n\r\n<html>").is_none());
        assert!(parse(b"SSH-2.0-OpenSSH").is_none());
    }
}
