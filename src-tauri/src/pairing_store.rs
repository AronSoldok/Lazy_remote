use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::net::Ipv4Addr;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::tv::Platform;

const STORE_FILE: &str = "tv-pairing-v1";
const MAX_BYTES: usize = 512 * 1024;
type StoreResult<T> = Result<T, &'static str>;

#[derive(Serialize, Deserialize)]
pub struct SavedPairing {
    pub address: Ipv4Addr,
    pub name: String,
    pub credential: Credential,
}

#[derive(Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(tag = "platform", rename_all = "camelCase")]
pub enum Credential {
    AndroidTv { certificate: Vec<u8>, private_key: Vec<u8> },
    Webos { fingerprint: String, client_key: String },
    Tizen { fingerprint: String, token: String },
}

impl SavedPairing {
    pub fn platform(&self) -> Platform {
        match &self.credential {
            Credential::AndroidTv { .. } => Platform::AndroidTv,
            Credential::Webos { .. } => Platform::Webos,
            Credential::Tizen { .. } => Platform::Tizen,
        }
    }
}

fn location(app: &AppHandle) -> StoreResult<PathBuf> {
    let dir = app.path().app_local_data_dir()
        .map_err(|_| "Не удалось открыть папку данных приложения.")?;
    // Tauri resolves app-local data on Android to Context.getDataDir().
    // Android excludes its no_backup subdirectory from device and cloud backup.
    #[cfg(target_os = "android")]
    let dir = dir.join("no_backup");
    Ok(dir.join(STORE_FILE))
}

pub fn load(app: &AppHandle) -> StoreResult<Option<SavedPairing>> {
    read_pairing(&location(app)?).map_err(|_| "Не удалось прочитать сохранённое подключение.")
}

fn read_pairing(path: &Path) -> io::Result<Option<SavedPairing>> {
    let file = match File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    let mut bytes = Zeroizing::new(Vec::new());
    file.take(MAX_BYTES as u64 + 1).read_to_end(&mut bytes)?;
    if bytes.len() > MAX_BYTES {
        return Err(io::Error::from(io::ErrorKind::InvalidData));
    }
    let json = protect(bytes, false)?;
    let pairing: SavedPairing = serde_json::from_slice(&json)?;
    if !pairing.address.is_private() {
        return Err(io::Error::from(io::ErrorKind::InvalidData));
    }
    Ok(Some(pairing))
}

pub fn save(app: &AppHandle, pairing: &SavedPairing) -> bool {
    location(app).is_ok_and(|path| write_pairing(&path, pairing).is_ok())
}

fn write_pairing(path: &Path, pairing: &SavedPairing) -> io::Result<()> {
    let parent = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    fs::create_dir_all(parent)?;
    let json = Zeroizing::new(serde_json::to_vec(pairing)?);
    if json.len() > MAX_BYTES {
        return Err(io::Error::from(io::ErrorKind::InvalidData));
    }
    let bytes = protect(json, true)?;
    if bytes.len() > MAX_BYTES {
        return Err(io::Error::from(io::ErrorKind::InvalidData));
    }
    let mut file = tempfile::NamedTempFile::new_in(parent)?;
    file.write_all(&bytes)?;
    file.as_file().sync_all()?;
    file.persist(path)?;
    Ok(())
}

pub fn forget(app: &AppHandle) -> StoreResult<()> {
    remove_pairing(&location(app)?).map_err(|_| "Не удалось удалить сохранённое подключение.")
}

fn remove_pairing(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

#[cfg(not(windows))]
fn protect(bytes: Zeroizing<Vec<u8>>, _encrypt: bool) -> io::Result<Zeroizing<Vec<u8>>> {
    Ok(bytes)
}

#[cfg(windows)]
fn protect(mut bytes: Zeroizing<Vec<u8>>, encrypt: bool) -> io::Result<Zeroizing<Vec<u8>>> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let input = CRYPT_INTEGER_BLOB { cbData: bytes.len() as u32, pbData: bytes.as_mut_ptr() };
    let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
    // No machine flag: Windows binds the saved data to the current user's DPAPI profile.
    // Both APIs allocate output with LocalAlloc. Clear it before returning it to Windows.
    unsafe {
        let success = if encrypt {
            CryptProtectData(&input, null(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        } else {
            CryptUnprotectData(&input, null_mut(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        };
        if success == 0 {
            return Err(io::Error::last_os_error());
        }
        if output.pbData.is_null() {
            return if output.cbData == 0 { Ok(Zeroizing::new(Vec::new())) }
                else { Err(io::Error::from(io::ErrorKind::InvalidData)) };
        }
        let data = std::slice::from_raw_parts_mut(output.pbData, output.cbData as usize);
        let copy = Zeroizing::new(data.to_vec());
        data.zeroize();
        LocalFree(output.pbData.cast());
        Ok(copy)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pairings_can_be_replaced_and_forgotten() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(STORE_FILE);
        assert!(read_pairing(&path).unwrap().is_none());
        let mut pairing = SavedPairing {
            address: Ipv4Addr::new(192, 168, 55, 4),
            name: "Test".to_owned(),
            credential: Credential::Tizen {
                fingerprint: "test fingerprint".to_owned(),
                token: "test token".to_owned(),
            },
        };
        write_pairing(&path, &pairing).unwrap();
        pairing.address = Ipv4Addr::new(192, 168, 55, 5);
        write_pairing(&path, &pairing).unwrap();
        let restored = read_pairing(&path).unwrap().unwrap();
        assert_eq!(restored.address, pairing.address);
        assert!(matches!(&restored.credential, Credential::Tizen { token, .. } if token == "test token"));
        #[cfg(windows)]
        assert!(!fs::read(&path).unwrap().windows(10).any(|bytes| bytes == b"test token"));
        remove_pairing(&path).unwrap();
        remove_pairing(&path).unwrap();
        assert!(read_pairing(&path).unwrap().is_none());
    }
}
