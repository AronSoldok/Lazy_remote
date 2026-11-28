use std::collections::BTreeMap;
use std::net::{IpAddr, Ipv4Addr};
use std::time::Duration;

use chromiacast::android_tv::{
    AndroidTvKeyCode, AndroidTvPairingSession, AndroidTvRemote, AndroidTvRemoteClientInfo,
    AndroidTvRemoteEvent, AndroidTvRemoteFeatures, AndroidTvRemoteIdentity,
};
use mdns_sd::{ServiceDaemon, ServiceEvent};
use serde::{Deserialize, Serialize};
use tauri::State;
use tokio::net::UdpSocket;
use tokio::sync::{broadcast, Mutex};
use tokio::time::{timeout, timeout_at, Instant};
use tv_rs_tizen::{TizenClient, TizenRemoteKey, TizenSession};
use tv_rs_transport::{cert_sink, TlsPolicy};
use tv_rs_webos::{extract_socket_path, PointerFrame, PointerSocket, SsapUri, WebosClient, WebosSession};

const CLIENT: &str = "Lazy Remote";
const ANDROID_SERVICE: &str = "_androidtvremote2._tcp.local.";
const WEBOS_SERVICE: &str = "urn:lge-com:service:webos-second-screen:1";
const TIZEN_SERVICE: &str = "urn:samsung.com:device:RemoteControlReceiver:1";
const CONNECTION_TIMEOUT: Duration = Duration::from_secs(35);
const COMMAND_TIMEOUT: Duration = Duration::from_secs(8);
const DISCONNECTED: &str = "Связь с телевизором потеряна. Подключитесь снова.";
const BUSY: &str = "Подождите, пока завершится предыдущая операция.";
const UNSUPPORTED: &str = "На этом телевизоре команда недоступна.";

type TvResult<T> = Result<T, &'static str>;

#[derive(Clone, Copy, Deserialize, Serialize, Ord, PartialOrd, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Platform {
    AndroidTv,
    Webos,
    Tizen,
}

#[derive(Serialize)]
pub struct Candidate {
    address: String,
    name: String,
    platform: Platform,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    name: String,
    platform: Platform,
    powered_on: Option<bool>,
    volume: Option<u32>,
    muted: Option<bool>,
    power: bool,
    keys: bool,
    apps: bool,
    input_picker: bool,
    channel_keys: bool,
}

#[derive(Serialize)]
#[serde(tag = "stage", rename_all = "camelCase")]
pub enum Connection {
    Pin { name: String },
    Connected { device: Device },
}

#[derive(Serialize)]
pub struct TvApp {
    id: String,
    name: String,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Key {
    Home, Back, Up, Down, Left, Right, Ok, Louder, Quieter, Mute,
    Power, Play, Pause, ChannelUp, ChannelDown, Source,
}

struct AndroidConnection {
    remote: AndroidTvRemote,
    events: broadcast::Receiver<AndroidTvRemoteEvent>,
}

struct WebosConnection {
    session: WebosSession,
    pointer: Option<PointerSocket>,
    policy: TlsPolicy,
    address: Ipv4Addr,
    apps: Vec<TvApp>,
}

enum Session {
    Android(Box<AndroidConnection>),
    Webos(Box<WebosConnection>),
    Tizen(Box<TizenSession>),
}

enum Slot {
    Idle,
    Pairing {
        session: Box<AndroidTvPairingSession>,
        identity: AndroidTvRemoteIdentity,
        address: Ipv4Addr,
        started: Instant,
    },
    Live(Session),
}

pub struct TvState(Mutex<Slot>);

impl Default for TvState {
    fn default() -> Self {
        Self(Mutex::new(Slot::Idle))
    }
}

fn local_address(value: &str) -> TvResult<Ipv4Addr> {
    value
        .trim()
        .parse::<Ipv4Addr>()
        .ok()
        .filter(Ipv4Addr::is_private)
        .ok_or("Введите локальный IPv4-адрес телевизора из настроек сети.")
}

fn display_name(value: &str, fallback: &str) -> String {
    let name: String = value.trim().chars().filter(|ch| !ch.is_control()).take(80).collect();
    if name.is_empty() { fallback.to_owned() } else { name }
}

#[tauri::command]
pub async fn tv_discover() -> TvResult<Vec<Candidate>> {
    let (android, ssdp) = tokio::join!(browse_android(), discover_ssdp());
    match (android, ssdp) {
        (Ok(mut android), Ok(ssdp)) => {
            android.extend(ssdp);
            Ok(android)
        }
        (Ok(found), Err(_)) | (Err(_), Ok(found)) => Ok(found),
        (Err(_), Err(_)) => Err("Поиск недоступен. Введите IP вручную."),
    }
}

async fn browse_android() -> TvResult<Vec<Candidate>> {
    let daemon = ServiceDaemon::new().map_err(|_| "Поиск не запустился. Введите IP вручную.")?;
    let result = discover_android(&daemon).await;
    let _ = daemon.shutdown();
    result
}

async fn discover_ssdp() -> TvResult<Vec<Candidate>> {
    let socket = UdpSocket::bind("0.0.0.0:0").await.map_err(|_| "SSDP недоступен.")?;
    socket.set_multicast_ttl_v4(1).map_err(|_| "SSDP недоступен.")?;
    for service in [WEBOS_SERVICE, TIZEN_SERVICE] {
        let request = format!(
            "M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: {service}\r\n\r\n"
        );
        socket.send_to(request.as_bytes(), "239.255.255.250:1900").await
            .map_err(|_| "SSDP недоступен.")?;
    }
    let mut buffer = [0u8; 4096];
    let deadline = Instant::now() + Duration::from_secs(4);
    let mut found = BTreeMap::new();
    while let Ok(Ok((size, peer))) = timeout_at(deadline, socket.recv_from(&mut buffer)).await {
        let IpAddr::V4(address) = peer.ip() else { continue };
        if !address.is_private() { continue; }
        if let Some((platform, name)) = ssdp_platform(&buffer[..size]) {
            found.entry((platform, address)).or_insert_with(|| Candidate {
                address: address.to_string(), name: name.to_owned(), platform,
            });
        }
        if found.len() >= 32 { break; }
    }
    Ok(found.into_values().collect())
}

fn ssdp_platform(response: &[u8]) -> Option<(Platform, &'static str)> {
    let text = std::str::from_utf8(response).ok()?;
    let mut lines = text.lines();
    if lines.next()?.split_ascii_whitespace().nth(1)? != "200" {
        return None;
    }
    let target = lines.filter_map(|line| line.split_once(':'))
        .find(|(header, _)| header.trim().eq_ignore_ascii_case("st"))?.1.trim();
    if target.eq_ignore_ascii_case(WEBOS_SERVICE) {
        return Some((Platform::Webos, "LG webOS"));
    }
    if target.eq_ignore_ascii_case(TIZEN_SERVICE) {
        return Some((Platform::Tizen, "Samsung Tizen"));
    }
    None
}

async fn discover_android(daemon: &ServiceDaemon) -> TvResult<Vec<Candidate>> {
    let events = daemon.browse(ANDROID_SERVICE).map_err(|_| "Поиск недоступен. Введите IP вручную.")?;
    let deadline = Instant::now() + Duration::from_secs(4);
    let mut found = BTreeMap::new();
    while let Ok(Ok(event)) = timeout_at(deadline, events.recv_async()).await {
        if let ServiceEvent::ServiceResolved(service) = event {
            let full_name = service.get_fullname();
            let name = full_name.strip_suffix("._androidtvremote2._tcp.local.").unwrap_or(full_name);
            for address in service.get_addresses_v4().into_iter().filter(Ipv4Addr::is_private) {
                found.entry(address).or_insert_with(|| Candidate {
                    address: address.to_string(),
                    name: display_name(name, "Android TV"),
                    platform: Platform::AndroidTv,
                });
            }
        }
        if found.len() >= 32 {
            break;
        }
    }
    Ok(found.into_values().take(32).collect())
}

#[tauri::command]
pub async fn tv_connect(
    state: State<'_, TvState>,
    address: String,
    platform: Platform,
) -> TvResult<Connection> {
    let address = local_address(&address)?;
    let mut slot = state.0.try_lock().map_err(|_| BUSY)?;
    if matches!(*slot, Slot::Live(_)) {
        return Err("Сначала отключитесь от текущего телевизора.");
    }
    *slot = Slot::Idle;
    let next = match platform {
        Platform::AndroidTv => {
            let identity = tokio::task::spawn_blocking(|| AndroidTvRemoteIdentity::generate(CLIENT))
                .await
                .ok()
                .and_then(Result::ok)
                .ok_or("Не удалось создать сертификат для сопряжения.")?;
            let session = timeout(COMMAND_TIMEOUT, AndroidTvPairingSession::begin(
                IpAddr::V4(address), &identity, CLIENT,
            ))
            .await
            .ok()
            .and_then(Result::ok)
            .ok_or("Android TV не открыл сопряжение. Проверьте IP и доступность Android TV Remote Service.")?;
            let name = display_name(session.server_name().unwrap_or(""), "Android TV");
            *slot = Slot::Pairing {
                session: Box::new(session), identity, address, started: Instant::now(),
            };
            return Ok(Connection::Pin { name });
        }
        Platform::Webos => connect_webos(address).await?,
        Platform::Tizen => connect_tizen(address).await?,
    };
    let device = next.device();
    *slot = Slot::Live(next);
    Ok(Connection::Connected { device })
}

async fn connect_webos(address: Ipv4Addr) -> TvResult<Session> {
    let tls = TlsPolicy::TrustOnFirstUse(cert_sink());
    let client = WebosClient::new(address.to_string())
        .pinned_port(3001)
        .with_device_name(CLIENT)
        .with_tls_policy(tls.clone());
    let session = timeout(CONNECTION_TIMEOUT, client.connect()).await
        .ok().and_then(Result::ok)
        .ok_or("LG webOS не подтвердил подключение. Проверьте адрес и разрешите запрос на экране ТВ.")?;
    let fingerprint = tls.recorded_fingerprint().ok_or("Не получен сертификат LG webOS.")?;
    Ok(Session::Webos(Box::new(WebosConnection {
        session, pointer: None, policy: TlsPolicy::Pinned(fingerprint), address, apps: Vec::new(),
    })))
}

async fn connect_tizen(address: Ipv4Addr) -> TvResult<Session> {
    let client = TizenClient::new(address.to_string())
        .pinned_port(8002)
        .with_device_name(CLIENT)
        .with_tls_policy(TlsPolicy::TrustOnFirstUse(cert_sink()))
        .with_handshake_timeout(CONNECTION_TIMEOUT);
    let session = timeout(CONNECTION_TIMEOUT, TizenSession::connect(&client)).await
        .ok().and_then(Result::ok)
        .ok_or("Samsung Tizen не подтвердил подключение. Проверьте адрес и разрешите запрос на экране ТВ.")?;
    Ok(Session::Tizen(Box::new(session)))
}

#[tauri::command]
pub async fn tv_finish_pairing(state: State<'_, TvState>, pin: String) -> TvResult<Device> {
    let pin = pin.trim();
    if pin.len() != 6 || !pin.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("Введите шесть символов с экрана телевизора: цифры и буквы A–F.");
    }
    let mut slot = state.0.try_lock().map_err(|_| BUSY)?;
    if !matches!(*slot, Slot::Pairing { .. }) {
        return Err("Запросите новый код на телевизоре.");
    }
    let Slot::Pairing { session, identity, address, started } = std::mem::replace(&mut *slot, Slot::Idle)
    else { unreachable!() };
    if started.elapsed() > Duration::from_secs(120) {
        return Err("Срок действия кода истёк. Запросите новый код.");
    }
    timeout(COMMAND_TIMEOUT, session.finish(pin)).await
        .ok().and_then(Result::ok)
        .ok_or("Телевизор не принял код. Запросите новый код и попробуйте снова.")?;
    let remote = timeout(COMMAND_TIMEOUT, AndroidTvRemote::connect(
        IpAddr::V4(address), &identity, AndroidTvRemoteClientInfo::default(),
    )).await.ok().and_then(Result::ok)
        .ok_or("Телевизор принял код, но канал управления не открылся. Подключитесь снова.")?;
    let events = remote.subscribe();
    let session = Session::Android(Box::new(AndroidConnection { remote, events }));
    let device = session.device();
    *slot = Slot::Live(session);
    Ok(device)
}

impl Session {
    fn device(&self) -> Device {
        let mut device = Device {
            name: String::new(), platform: Platform::AndroidTv, powered_on: None,
            volume: None, muted: None, power: true, keys: true, apps: false,
            input_picker: false, channel_keys: true,
        };
        match self {
            Self::Android(connection) => {
                let remote = &connection.remote;
                let info = remote.device_info();
                device.name = display_name(&format!("{} {}", info.vendor(), info.model()), "Android TV");
                device.keys = remote.features().contains(AndroidTvRemoteFeatures::KEY);
                device.channel_keys = device.keys;
                device.power = remote.features().contains(AndroidTvRemoteFeatures::POWER);
                device.powered_on = device.power.then(|| remote.powered_on());
                if let Some(volume) = remote.volume().filter(|value| value.maximum > 0) {
                    device.volume = Some((u64::from(volume.level) * 100 / u64::from(volume.maximum)).min(100) as u32);
                    device.muted = Some(volume.muted);
                }
            }
            Self::Webos(_) => {
                device.name = "LG webOS".to_owned();
                device.platform = Platform::Webos;
                device.apps = true;
            }
            Self::Tizen(session) => {
                device.name = display_name(session.tv_name().unwrap_or(""), "Samsung Tizen");
                device.platform = Platform::Tizen;
                device.input_picker = true;
            }
        }
        device
    }

    fn disconnected(&mut self) -> bool {
        if let Self::Android(connection) = self {
            loop {
                match connection.events.try_recv() {
                    Ok(AndroidTvRemoteEvent::Disconnected { .. }) | Err(broadcast::error::TryRecvError::Closed) => return true,
                    Err(broadcast::error::TryRecvError::Empty) => break,
                    _ => {}
                }
            }
        }
        false
    }
}

#[tauri::command]
pub async fn tv_status(state: State<'_, TvState>) -> TvResult<Option<Device>> {
    let mut slot = state.0.try_lock().map_err(|_| BUSY)?;
    if let Slot::Live(session) = &mut *slot {
        if !session.disconnected() {
            return Ok(Some(session.device()));
        }
        *slot = Slot::Idle;
    }
    Ok(None)
}

#[tauri::command]
pub async fn tv_disconnect(state: State<'_, TvState>) -> TvResult<()> {
    let mut slot = state.0.try_lock().map_err(|_| BUSY)?;
    if let Slot::Live(Session::Android(connection)) = std::mem::replace(&mut *slot, Slot::Idle) {
        let _ = timeout(Duration::from_secs(2), connection.remote.close()).await;
    }
    Ok(())
}

#[tauri::command]
pub async fn tv_send(state: State<'_, TvState>, key: Key) -> TvResult<()> {
    let mut slot = state.0.try_lock().map_err(|_| BUSY)?;
    let Slot::Live(session) = &mut *slot else { return Err(DISCONNECTED) };
    let result = timeout(COMMAND_TIMEOUT, send_key(session, key)).await.unwrap_or(Err(DISCONNECTED));
    if result == Err(DISCONNECTED) {
        *slot = Slot::Idle;
    }
    result
}

async fn send_key(session: &mut Session, key: Key) -> TvResult<()> {
    match session {
        Session::Android(connection) => {
            let remote = &connection.remote;
            let result = if matches!(key, Key::Power) {
                remote.press_power_key().await
            } else {
                remote.press_key(android_key(key)?).await
            };
            result.map_err(|error| match error {
                chromiacast::android_tv::AndroidTvError::UnsupportedFeature(_) => UNSUPPORTED,
                _ => DISCONNECTED,
            })
        }
        Session::Webos(connection) => connection.send(key).await,
        Session::Tizen(session) => session.send_key(tizen_key(key)).await.map_err(|_| DISCONNECTED),
    }
}

fn android_key(key: Key) -> TvResult<AndroidTvKeyCode> {
    use AndroidTvKeyCode as A;
    Ok(match key {
        Key::Home => A::HOME, Key::Back => A::BACK, Key::Up => A::DPAD_UP, Key::Down => A::DPAD_DOWN,
        Key::Left => A::DPAD_LEFT, Key::Right => A::DPAD_RIGHT, Key::Ok => A::DPAD_CENTER,
        Key::Louder => A::VOLUME_UP, Key::Quieter => A::VOLUME_DOWN, Key::Mute => A::VOLUME_MUTE,
        Key::Power => A::POWER, Key::Play => A::from_raw(126), Key::Pause => A::from_raw(127),
        Key::ChannelUp => A::from_raw(166), Key::ChannelDown => A::from_raw(167),
        Key::Source => return Err(UNSUPPORTED),
    })
}

fn tizen_key(key: Key) -> TizenRemoteKey {
    use TizenRemoteKey as T;
    match key {
        Key::Home => T::Home, Key::Back => T::Return, Key::Up => T::Up, Key::Down => T::Down,
        Key::Left => T::Left, Key::Right => T::Right, Key::Ok => T::Enter,
        Key::Louder => T::VolumeUp, Key::Quieter => T::VolumeDown, Key::Mute => T::Mute,
        Key::Power => T::Power, Key::Play => T::Play, Key::Pause => T::Pause,
        Key::ChannelUp => T::ChannelUp, Key::ChannelDown => T::ChannelDown, Key::Source => T::Source,
    }
}

impl WebosConnection {
    async fn send(&mut self, key: Key) -> TvResult<()> {
        let uri = match key {
            Key::Power => Some(SsapUri::SystemTurnOff),
            Key::Play => Some(SsapUri::MediaPlay),
            Key::Pause => Some(SsapUri::MediaPause),
            _ => None,
        };
        if let Some(uri) = uri {
            self.session.request(uri, None).await.map_err(|_| UNSUPPORTED)?;
            return Ok(());
        }
        let button = match key {
            Key::Home => "HOME", Key::Back => "BACK", Key::Up => "UP", Key::Down => "DOWN",
            Key::Left => "LEFT", Key::Right => "RIGHT", Key::Ok => "ENTER",
            Key::Louder => "VOLUMEUP", Key::Quieter => "VOLUMEDOWN", Key::Mute => "MUTE",
            Key::ChannelUp => "CHANNELUP", Key::ChannelDown => "CHANNELDOWN",
            _ => return Err(UNSUPPORTED),
        };
        if self.pointer.is_none() {
            let payload = self.session.request(SsapUri::NetworkInputGetPointerSocket, None)
                .await.map_err(|_| "На LG не удалось открыть канал управления кнопками.")?;
            let path = extract_socket_path(&payload).map_err(|_| UNSUPPORTED)?;
            if !path.starts_with(&format!("wss://{}:3001/resources/", self.address)) {
                return Err("LG вернул несовместимый адрес канала управления.");
            }
            self.pointer = Some(PointerSocket::connect(self.policy.clone(), &path).await
                .map_err(|_| "На LG не удалось открыть защищённый канал управления кнопками.")?);
        }
        if self.pointer.as_mut().expect("pointer connected").send(&PointerFrame::Button(button)).await.is_err() {
            self.pointer = None;
            return Err("Команда LG не отправилась. Нажмите кнопку ещё раз.");
        }
        Ok(())
    }
}

#[tauri::command]
pub async fn tv_apps(state: State<'_, TvState>) -> TvResult<Vec<TvApp>> {
    let mut slot = state.0.try_lock().map_err(|_| BUSY)?;
    let Slot::Live(Session::Webos(connection)) = &mut *slot else { return Err(UNSUPPORTED) };
    let payload = timeout(COMMAND_TIMEOUT, connection.session.request(SsapUri::SystemLauncherListApps, None))
        .await.ok().and_then(Result::ok)
        .ok_or("Телевизор не предоставил список приложений.")?;
    let apps = payload.get("apps").and_then(|value| value.as_array())
        .ok_or("Телевизор не предоставил список приложений.")?;
    connection.apps = apps.iter().filter_map(|app| {
        let id = app.get("id")?.as_str()?;
        let name = app.get("title")?.as_str()?;
        if id.is_empty() || id.len() > 160 { return None; }
        Some(TvApp { id: id.to_owned(), name: display_name(name, "Приложение") })
    }).take(250).collect();
    Ok(connection.apps.iter().map(|app| TvApp { id: app.id.clone(), name: app.name.clone() }).collect())
}

#[tauri::command]
pub async fn tv_launch_app(state: State<'_, TvState>, id: String) -> TvResult<()> {
    let mut slot = state.0.try_lock().map_err(|_| BUSY)?;
    let Slot::Live(Session::Webos(connection)) = &mut *slot else { return Err(UNSUPPORTED) };
    if !connection.apps.iter().any(|app| app.id == id) {
        return Err("Выберите приложение из списка телевизора.");
    }
    timeout(COMMAND_TIMEOUT, connection.session.launch_app(&id)).await
        .ok().and_then(Result::ok).ok_or("Телевизор не запустил приложение.")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restricts_connections_to_private_ipv4_literals() {
        for address in ["10.1.2.3", "172.16.0.5", "192.168.0.8"] {
            assert!(local_address(address).is_ok());
        }
        for address in ["8.8.8.8", "127.0.0.1", "::1", "192.168.0.8:8002", "tv.local", "https://192.168.0.8"] {
            assert!(local_address(address).is_err());
        }
    }

    #[test]
    fn android_does_not_offer_unreliable_input_selection() {
        assert!(android_key(Key::Source).is_err());
        assert_eq!(android_key(Key::ChannelUp).unwrap().raw(), 166);
        assert_eq!(tizen_key(Key::Source).as_str(), "KEY_SOURCE");
    }

    #[test]
    fn discovery_uses_only_known_advertisements() {
        let response = format!("HTTP/1.1 200 OK\r\nsT: {WEBOS_SERVICE}\r\n\r\n");
        assert!(matches!(ssdp_platform(response.as_bytes()), Some((Platform::Webos, _))));
        assert!(ssdp_platform(b"HTTP/1.1 200 OK\r\nST: upnp:rootdevice\r\n\r\n").is_none());
    }
}
