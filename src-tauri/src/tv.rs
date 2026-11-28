use std::collections::BTreeMap;
use std::net::{IpAddr, Ipv4Addr};
use std::time::Duration;

use chromiacast::android_tv::{
    AndroidTvKeyCode, AndroidTvPairingSession, AndroidTvRemote, AndroidTvRemoteClientInfo,
    AndroidTvRemoteEvent, AndroidTvRemoteFeatures, AndroidTvRemoteIdentity,
};
use mdns_sd::{ServiceDaemon, ServiceEvent};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use tokio::net::UdpSocket;
use tokio::sync::{broadcast, Mutex};
use tokio::time::{sleep, timeout, timeout_at, Instant};
use tv_rs_tizen::{TizenClient, TizenRemoteKey, TizenSession};
use tv_rs_transport::{cert_sink, CertFingerprint, TlsPolicy};
use tv_rs_webos::{extract_socket_path, PointerFrame, PointerSocket, SsapUri, WebosClient, WebosSession};

use crate::pairing_store::{self, Credential, SavedPairing};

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
    volume_control: bool,
}

#[derive(Serialize)]
#[serde(tag = "stage", rename_all = "camelCase")]
pub enum Connection {
    Pin { name: String },
    Connected { device: Device, saved: bool },
}

#[derive(Serialize)]
pub struct Paired {
    device: Device,
    saved: bool,
}

#[derive(Serialize)]
pub struct RememberedTv {
    name: String,
    address: Ipv4Addr,
    platform: Platform,
}

#[derive(Default, Serialize)]
pub struct Restoration {
    remembered: Option<RememberedTv>,
    device: Option<Device>,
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
    Power, Play, Pause, ChannelUp, ChannelDown, Source, LiveTv, AntennaCable, Satellite,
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
    volume: Option<u8>,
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

#[derive(Default)]
pub struct TvState {
    slot: Mutex<Slot>,
    #[cfg(any(target_os = "android", windows))]
    suspended: std::sync::atomic::AtomicBool,
}

impl Default for Slot {
    fn default() -> Self {
        Self::Idle
    }
}

#[cfg(any(target_os = "android", windows))]
pub fn window_activity(window: &tauri::Window, event: &tauri::WindowEvent) {
    use std::sync::atomic::Ordering;
    use tauri::{Emitter, Manager};

    let active = match event {
        #[cfg(target_os = "android")]
        tauri::WindowEvent::Suspended => false,
        #[cfg(target_os = "android")]
        tauri::WindowEvent::Resumed => true,
        #[cfg(windows)]
        tauri::WindowEvent::Focused(focused) => *focused,
        _ => return,
    };
    let app = window.app_handle().clone();
    app.state::<TvState>().suspended.store(!active, Ordering::Release);
    if !active {
        tauri::async_runtime::spawn(async move {
            let state = app.state::<TvState>();
            let mut slot = state.slot.lock().await;
            if state.suspended.load(Ordering::Acquire) {
                *slot = Slot::Idle;
            }
        });
    }
    let _ = window.emit("tv-app-active", active);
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
    app: AppHandle,
    address: String,
    platform: Platform,
) -> TvResult<Connection> {
    let address = local_address(&address)?;
    let mut slot = state.slot.try_lock().map_err(|_| BUSY)?;
    if matches!(*slot, Slot::Live(_)) {
        return Err("Сначала отключитесь от текущего телевизора.");
    }
    *slot = Slot::Idle;
    let (next, credential) = match platform {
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
        Platform::Webos => {
            let (session, fingerprint) = connect_webos(address, None, CONNECTION_TIMEOUT).await?;
            let credential = session.session.client_key().filter(|key| !key.is_empty()).map(|key| Credential::Webos {
                fingerprint: fingerprint.to_hex(),
                client_key: key.to_owned(),
            });
            (Session::Webos(Box::new(session)), credential)
        }
        Platform::Tizen => {
            let tls = TlsPolicy::TrustOnFirstUse(cert_sink());
            let session = connect_tizen(address, tls.clone(), None, CONNECTION_TIMEOUT).await?;
            let credential = session.token().filter(|token| !token.is_empty())
                .zip(tls.recorded_fingerprint())
                .map(|(token, fingerprint)| Credential::Tizen {
                    fingerprint: fingerprint.to_hex(),
                    token: token.to_owned(),
                });
            (Session::Tizen(Box::new(session)), credential)
        }
    };
    let Paired { device, saved } = remember(&app, &next, address, credential);
    *slot = Slot::Live(next);
    Ok(Connection::Connected { device, saved })
}

fn remember(app: &AppHandle, session: &Session, address: Ipv4Addr, credential: Option<Credential>) -> Paired {
    let device = session.device();
    let saved = match credential {
        Some(credential) => pairing_store::save(app, &SavedPairing {
            address, name: device.name.clone(), credential,
        }),
        None => {
            // The selected TV doesn't issue a reusable credential. Stop restoring the previous one.
            let _ = pairing_store::forget(app);
            false
        }
    };
    Paired { device, saved }
}

async fn connect_webos(
    address: Ipv4Addr,
    saved: Option<(CertFingerprint, &str)>,
    duration: Duration,
) -> TvResult<(WebosConnection, CertFingerprint)> {
    let tls = saved.as_ref().map_or_else(|| TlsPolicy::TrustOnFirstUse(cert_sink()), |(fingerprint, _)| TlsPolicy::Pinned(*fingerprint));
    let mut client = WebosClient::new(address.to_string())
        .pinned_port(3001)
        .with_device_name(CLIENT)
        .with_tls_policy(tls.clone());
    if let Some((_, key)) = saved {
        client = client.with_client_key(key);
    }
    let mut session = timeout(duration, client.connect()).await
        .ok().and_then(Result::ok)
        .ok_or("LG webOS не подтвердил подключение. Проверьте адрес и разрешите запрос на экране ТВ.")?;
    let fingerprint = match saved {
        Some((fingerprint, _)) => fingerprint,
        None => tls.recorded_fingerprint().ok_or("Не получен сертификат LG webOS.")?,
    };
    let volume = timeout(Duration::from_secs(2), session.get_volume()).await.ok().and_then(Result::ok);
    Ok((WebosConnection {
        session, pointer: None, policy: TlsPolicy::Pinned(fingerprint), address, apps: Vec::new(), volume,
    }, fingerprint))
}

async fn connect_tizen(
    address: Ipv4Addr,
    tls: TlsPolicy,
    token: Option<&str>,
    duration: Duration,
) -> TvResult<TizenSession> {
    let mut client = TizenClient::new(address.to_string())
        .pinned_port(8002)
        .with_device_name(CLIENT)
        .with_tls_policy(tls)
        .with_handshake_timeout(duration);
    if let Some(token) = token {
        client = client.with_token(token);
    }
    timeout(duration, TizenSession::connect(&client)).await
        .ok().and_then(Result::ok)
        .ok_or("Samsung Tizen не подтвердил подключение. Проверьте адрес и разрешите запрос на экране ТВ.")
}

async fn open_android(address: Ipv4Addr, identity: &AndroidTvRemoteIdentity) -> TvResult<Session> {
    let remote = timeout(COMMAND_TIMEOUT, AndroidTvRemote::connect(
        IpAddr::V4(address), identity, AndroidTvRemoteClientInfo::default(),
    )).await.ok().and_then(Result::ok).ok_or(DISCONNECTED)?;
    let events = remote.subscribe();
    Ok(Session::Android(Box::new(AndroidConnection { remote, events })))
}

#[tauri::command]
pub async fn tv_finish_pairing(state: State<'_, TvState>, app: AppHandle, pin: String) -> TvResult<Paired> {
    let pin = pin.trim();
    if pin.len() != 6 || !pin.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("Введите шесть символов с экрана телевизора: цифры и буквы A–F.");
    }
    let mut slot = state.slot.try_lock().map_err(|_| BUSY)?;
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
    let session = open_android(address, &identity).await
        .map_err(|_| "Телевизор принял код, но канал управления не открылся. Подключитесь снова.")?;
    let paired = remember(&app, &session, address, Some(Credential::AndroidTv {
        certificate: identity.certificate_der().to_vec(),
        private_key: identity.private_key_pkcs8_der().to_vec(),
    }));
    *slot = Slot::Live(session);
    Ok(paired)
}

async fn restore_saved(saved: SavedPairing) -> TvResult<Session> {
    let address = saved.address;
    match &saved.credential {
        Credential::AndroidTv { certificate, private_key } => {
            let certificate = certificate.clone();
            let private_key = private_key.clone();
            let identity = tokio::task::spawn_blocking(move || AndroidTvRemoteIdentity::from_der(certificate, private_key))
                .await.ok().and_then(Result::ok).ok_or(DISCONNECTED)?;
            open_android(address, &identity).await
        }
        Credential::Webos { fingerprint, client_key } => {
            let fingerprint = CertFingerprint::from_hex(fingerprint).map_err(|_| DISCONNECTED)?;
            let (connection, _) = connect_webos(address, Some((fingerprint, client_key)), COMMAND_TIMEOUT).await?;
            Ok(Session::Webos(Box::new(connection)))
        }
        Credential::Tizen { fingerprint, token } => {
            let fingerprint = CertFingerprint::from_hex(fingerprint).map_err(|_| DISCONNECTED)?;
            let session = connect_tizen(address, TlsPolicy::Pinned(fingerprint), Some(token), COMMAND_TIMEOUT).await?;
            Ok(Session::Tizen(Box::new(session)))
        }
    }
}

#[tauri::command]
pub async fn tv_restore(state: State<'_, TvState>, app: AppHandle) -> TvResult<Restoration> {
    let mut slot = state.slot.lock().await;
    #[cfg(any(target_os = "android", windows))]
    if state.suspended.load(std::sync::atomic::Ordering::Acquire) {
        return Ok(Restoration::default());
    }
    if let Slot::Live(session) = &mut *slot {
        if !session.disconnected() {
            return Ok(Restoration { remembered: None, device: Some(session.device()) });
        }
    }
    *slot = Slot::Idle;
    let Some(saved) = pairing_store::load(&app)? else { return Ok(Restoration::default()); };
    let remembered = Some(RememberedTv { name: saved.name.clone(), address: saved.address, platform: saved.platform() });
    let device = match restore_saved(saved).await {
        Ok(session) => {
            let device = session.device();
            *slot = Slot::Live(session);
            Some(device)
        }
        Err(_) => None,
    };
    Ok(Restoration { remembered, device })
}

impl Session {
    fn device(&self) -> Device {
        let mut device = Device {
            name: String::new(), platform: Platform::AndroidTv, powered_on: None,
            volume: None, muted: None, power: true, keys: true, apps: false,
            input_picker: false, channel_keys: true, volume_control: false,
        };
        match self {
            Self::Android(connection) => {
                let remote = &connection.remote;
                let info = remote.device_info();
                device.name = display_name(&format!("{} {}", info.vendor(), info.model()), "Android TV");
                device.keys = remote.features().contains(AndroidTvRemoteFeatures::KEY);
                device.channel_keys = device.keys;
                device.input_picker = device.keys;
                device.power = remote.features().contains(AndroidTvRemoteFeatures::POWER);
                device.powered_on = device.power.then(|| remote.powered_on());
                if let Some(volume) = remote.volume().filter(|value| value.maximum > 0) {
                    device.volume = Some(volume_percent(volume.level, volume.maximum));
                    device.muted = Some(volume.muted);
                    device.volume_control = device.keys;
                }
            }
            Self::Webos(connection) => {
                device.name = "LG webOS".to_owned();
                device.platform = Platform::Webos;
                device.apps = true;
                device.volume = connection.volume.map(u32::from);
                device.volume_control = connection.volume.is_some();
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
    let mut slot = state.slot.try_lock().map_err(|_| BUSY)?;
    if let Slot::Live(session) = &mut *slot {
        if !session.disconnected() {
            return Ok(Some(session.device()));
        }
        *slot = Slot::Idle;
    }
    Ok(None)
}

#[tauri::command]
pub async fn tv_suspend(state: State<'_, TvState>) -> TvResult<()> {
    *state.slot.lock().await = Slot::Idle;
    Ok(())
}

#[tauri::command]
pub async fn tv_disconnect(state: State<'_, TvState>, app: AppHandle) -> TvResult<()> {
    let mut slot = state.slot.try_lock().map_err(|_| BUSY)?;
    pairing_store::forget(&app)?;
    *slot = Slot::Idle;
    Ok(())
}

#[tauri::command]
pub async fn tv_send(state: State<'_, TvState>, key: Key) -> TvResult<()> {
    let mut slot = state.slot.try_lock().map_err(|_| BUSY)?;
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
                remote.press_key(android_key(key)).await
            };
            result.map_err(|error| match error {
                chromiacast::android_tv::AndroidTvError::UnsupportedFeature(_) => UNSUPPORTED,
                _ => DISCONNECTED,
            })
        }
        Session::Webos(connection) => connection.send(key).await,
        Session::Tizen(session) => session.send_key(tizen_key(key)?).await.map_err(|_| DISCONNECTED),
    }
}

fn android_key(key: Key) -> AndroidTvKeyCode {
    use AndroidTvKeyCode as A;
    match key {
        Key::Home => A::HOME, Key::Back => A::BACK, Key::Up => A::DPAD_UP, Key::Down => A::DPAD_DOWN,
        Key::Left => A::DPAD_LEFT, Key::Right => A::DPAD_RIGHT, Key::Ok => A::DPAD_CENTER,
        Key::Louder => A::VOLUME_UP, Key::Quieter => A::VOLUME_DOWN, Key::Mute => A::VOLUME_MUTE,
        Key::Power => A::POWER, Key::Play => A::from_raw(126), Key::Pause => A::from_raw(127),
        Key::ChannelUp => A::from_raw(166), Key::ChannelDown => A::from_raw(167),
        // Standard Android KeyEvent codes. The TV firmware handles the actual input switch.
        Key::LiveTv => A::from_raw(170), Key::Source => A::from_raw(178),
        Key::Satellite => A::from_raw(237), Key::AntennaCable => A::from_raw(242),
    }
}

fn tizen_key(key: Key) -> TvResult<TizenRemoteKey> {
    use TizenRemoteKey as T;
    Ok(match key {
        Key::Home => T::Home, Key::Back => T::Return, Key::Up => T::Up, Key::Down => T::Down,
        Key::Left => T::Left, Key::Right => T::Right, Key::Ok => T::Enter,
        Key::Louder => T::VolumeUp, Key::Quieter => T::VolumeDown, Key::Mute => T::Mute,
        Key::Power => T::Power, Key::Play => T::Play, Key::Pause => T::Pause,
        Key::ChannelUp => T::ChannelUp, Key::ChannelDown => T::ChannelDown, Key::Source => T::Source,
        Key::LiveTv | Key::AntennaCable | Key::Satellite => return Err(UNSUPPORTED),
    })
}

fn channel_digits(number: &str) -> TvResult<impl Iterator<Item = u8> + '_> {
    if number.is_empty() || number.len() > 4 || !number.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err("Введите номер канала от одной до четырёх цифр.");
    }
    Ok(number.bytes().map(|byte| byte - b'0'))
}

#[tauri::command]
pub async fn tv_tune_channel(
    state: State<'_, TvState>,
    number: String,
    confirm: bool,
) -> TvResult<()> {
    let digits = channel_digits(&number)?;
    let mut slot = state.slot.try_lock().map_err(|_| BUSY)?;
    let Slot::Live(session) = &mut *slot else { return Err(DISCONNECTED) };
    let result = timeout(COMMAND_TIMEOUT, async {
        for digit in digits {
            match &mut *session {
                Session::Android(connection) => {
                    // Android KEYCODE_0 through KEYCODE_9 are consecutive.
                    connection.remote.press_key(AndroidTvKeyCode::from_raw(7 + u16::from(digit)))
                        .await.map_err(|_| "Телевизор не принял команду номера канала.")?;
                }
                Session::Webos(connection) => connection.send_button(&digit.to_string()).await?,
                Session::Tizen(connection) => connection.send_key_code(&format!("KEY_{digit}"))
                    .await.map_err(|_| "Телевизор не принял команду номера канала.")?,
            }
            // Treat the sequence as one operation so other controls cannot split the number.
            sleep(Duration::from_millis(125)).await;
        }
        if confirm {
            send_key(session, Key::Ok).await?;
        }
        Ok(())
    }).await;
    match result {
        Ok(result) => result,
        Err(_) => Err("Телевизор перестал отвечать. Попробуйте переключить канал снова."),
    }
}

fn volume_percent(level: u32, maximum: u32) -> u32 {
    ((u64::from(level.min(maximum)) * 100 + u64::from(maximum / 2)) / u64::from(maximum)) as u32
}

fn volume_target(percent: u8, maximum: u32) -> u32 {
    ((u64::from(percent) * u64::from(maximum) + 50) / 100) as u32
}

async fn adjust_android_volume(remote: &AndroidTvRemote, percent: u8) -> TvResult<()> {
    let mut previous = remote.volume().filter(|volume| volume.maximum > 0).ok_or(UNSUPPORTED)?;
    let target = volume_target(percent, previous.maximum);
    let mut events = remote.subscribe();
    let deadline = Instant::now() + Duration::from_secs(7);
    while previous.level != target {
        let increasing = previous.level < target;
        let key = if increasing { AndroidTvKeyCode::VOLUME_UP } else { AndroidTvKeyCode::VOLUME_DOWN };
        timeout_at(deadline, remote.press_key(key)).await
            .map_err(|_| "Телевизор не подтвердил новую громкость.")?
            .map_err(|_| "Телевизор не принял команду громкости.")?;
        let step_deadline = deadline.min(Instant::now() + Duration::from_millis(600));
        let next = loop {
            if let Some(next) = remote.volume().filter(|next| next.level != previous.level) {
                break next;
            }
            match timeout_at(step_deadline, events.recv()).await {
                Ok(Ok(AndroidTvRemoteEvent::Disconnected { .. }))
                | Ok(Err(broadcast::error::RecvError::Closed)) => return Err(DISCONNECTED),
                Err(_) => return Err("Телевизор не подтвердил новую громкость."),
                _ => {}
            }
        };
        if next.maximum != previous.maximum || (increasing && next.level < previous.level)
            || (!increasing && next.level > previous.level)
        {
            return Err("Уровень изменился на телевизоре. Проверьте громкость и попробуйте снова.");
        }
        if (increasing && next.level >= target) || (!increasing && next.level <= target) {
            return Ok(());
        }
        previous = next;
    }
    Ok(())
}

#[tauri::command]
pub async fn tv_set_volume(state: State<'_, TvState>, percent: u8) -> TvResult<()> {
    if percent > 100 {
        return Err("Громкость должна быть от 0 до 100%.");
    }
    let mut slot = state.slot.try_lock().map_err(|_| BUSY)?;
    let Slot::Live(session) = &mut *slot else { return Err(DISCONNECTED) };
    match session {
        Session::Android(connection) => adjust_android_volume(&connection.remote, percent).await,
        Session::Webos(connection) if connection.volume.is_some() => {
            timeout(Duration::from_secs(4), connection.session.set_volume(percent)).await
                .ok().and_then(Result::ok).ok_or("Телевизор не принял команду громкости.")?;
            if connection.refresh_volume().await {
                Ok(())
            } else {
                Err("Телевизор не подтвердил новую громкость.")
            }
        }
        _ => Err(UNSUPPORTED),
    }
}

impl WebosConnection {
    async fn refresh_volume(&mut self) -> bool {
        if let Ok(Ok(level)) = timeout(Duration::from_secs(2), self.session.get_volume()).await {
            self.volume = Some(level);
            return true;
        }
        false
    }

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
        self.send_button(button).await?;
        if matches!(key, Key::Louder | Key::Quieter) && self.volume.is_some() {
            self.refresh_volume().await;
        }
        Ok(())
    }

    async fn send_button(&mut self, button: &str) -> TvResult<()> {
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
    let mut slot = state.slot.try_lock().map_err(|_| BUSY)?;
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
    let mut slot = state.slot.try_lock().map_err(|_| BUSY)?;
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
    fn source_commands_use_standard_platform_keys() {
        assert_eq!(android_key(Key::Source).raw(), 178);
        assert_eq!(android_key(Key::LiveTv).raw(), 170);
        assert_eq!(android_key(Key::Satellite).raw(), 237);
        assert_eq!(android_key(Key::AntennaCable).raw(), 242);
        assert_eq!(android_key(Key::ChannelUp).raw(), 166);
        assert_eq!(tizen_key(Key::Source).unwrap().as_str(), "KEY_SOURCE");
    }

    #[test]
    fn discovery_uses_only_known_advertisements() {
        let response = format!("HTTP/1.1 200 OK\r\nsT: {WEBOS_SERVICE}\r\n\r\n");
        assert!(matches!(ssdp_platform(response.as_bytes()), Some((Platform::Webos, _))));
        assert!(ssdp_platform(b"HTTP/1.1 200 OK\r\nST: upnp:rootdevice\r\n\r\n").is_none());
    }

    #[test]
    fn channel_numbers_keep_their_digits_and_reject_other_keys() {
        assert_eq!(channel_digits("0017").unwrap().collect::<Vec<_>>(), [0, 0, 1, 7]);
        for invalid in ["", "10000", "-1", "3 4", "3.1", "４"] {
            assert!(channel_digits(invalid).is_err());
        }
    }

    #[test]
    fn volume_targets_respect_the_televisions_steps() {
        assert_eq!(volume_target(35, 25), 9);
        assert_eq!(volume_percent(9, 25), 36);
        assert_eq!(volume_target(0, 25), 0);
        assert_eq!(volume_target(100, 25), 25);
    }
}
