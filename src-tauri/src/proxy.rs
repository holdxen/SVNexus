use std::net::SocketAddr;
use tokio::sync::mpsc;

use crate::error::{self, builder};

#[derive(Clone, Debug)]
struct Token {
    local_addr: SocketAddr,
    socks_host: String,
    socks_port: u16,
    username: Option<String>,
    password: Option<String>,
    sender: mpsc::Sender<()>,
}

impl Token {
    fn compare(
        &self,
        host: &str,
        port: u16,
        username: Option<&str>,
        password: Option<&str>,
    ) -> bool {
        self.socks_host == host
            && self.socks_port == port
            && self.username.as_deref() == username
            && self.password.as_deref() == password
    }
}

static TOKEN: parking_lot::Mutex<Option<Token>> = parking_lot::Mutex::new(None);

pub fn start_http_proxy_tunnel(
    socks_host: String,
    socks_port: u16,
    username: Option<String>,
    password: Option<String>,
) -> error::Result<SocketAddr> {
    let mut lock = TOKEN.lock();

    if let Some(ref token) = *lock {
        if token.compare(
            &socks_host,
            socks_port,
            username.as_deref(),
            password.as_deref(),
        ) {
            return Ok(token.local_addr);
        }

        if let Err(error) = token.sender.blocking_send(()) {
            tracing::info!("Failed to shutdown previous proxy converter: {}", error)
        }
        *lock = None;
    }
    let (sender, receiver) = mpsc::channel(8);
    let listener = std::net::TcpListener::bind("127.0.0.1:0")?;
    let local_addr = listener.local_addr()?;
    let token = Token {
        local_addr,
        socks_host: socks_host.clone(),
        socks_port,
        username: username.clone(),
        password: password.clone(),
        sender,
    };
    *lock = Some(token);

    let listener = tokio::net::TcpListener::from_std(listener)?;

    tokio::spawn(async move {
        start_tunnel(
            listener, socks_host, socks_port, username, password, receiver,
        )
        .await?;
        error::ok(())
    });
    Ok(local_addr)
}

async fn start_tunnel(
    listener: tokio::net::TcpListener,
    socks_host: String,
    socks_port: u16,
    username: Option<String>,
    password: Option<String>,
    mut receiver: mpsc::Receiver<()>,
) -> error::Result<()> {
    let auth = match (username, password) {
        (Some(username), Some(password)) => Some(sthp::proxy::auth::Auth::new(username, password)),
        _ => None,
    };
    let tmp_addr = format!("{}:{}", socks_host, socks_port);
    let mut socks_addr = tokio::net::lookup_host(&tmp_addr).await?;
    let Some(socks_addr) = socks_addr.next() else {
        return builder::General {
            detail: format!("Invalid addr: {}", tmp_addr),
        }
        .fail();
    };
    loop {
        tokio::select! {
            res = listener.accept() => {
                let (stream, addr) = res?;
                let auth = auth.clone();
                tokio::spawn(async move {
                    sthp::proxy_request(stream, addr, socks_addr, auth, None, None)
                        .await
                });
            },
            _ = receiver.recv() => {
                break;
            }
        }
    }
    tracing::info!("Proxy converter shutdown: target={}", tmp_addr);
    Ok(())
}
