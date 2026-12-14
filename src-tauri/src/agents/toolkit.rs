//! Downloads what agents need and the computer may not have: Node.js (runs
//! Pi) and Python (makes project environments). Only when the user clicks
//! for it, only these pinned versions from their makers, and each file is
//! checked against its known SHA-256 before anything is unpacked.

use std::fs;
use std::io::{Read, Write as _};
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::ai::http::{build_client, Cancel};
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kit {
    Node,
    Python,
}

/// How far a download is (event `toolkit-progress`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub kit: Kit,
    pub received: u64,
    pub total: Option<u64>,
    /// All received; checking and unpacking.
    pub unpacking: bool,
}

struct Pack {
    url: &'static str,
    sha256: &'static str,
    /// The folder inside the archive that becomes the tool's folder.
    inside: &'static str,
}

const NODE_BASE: &str = "https://nodejs.org/dist/v24.24.0/";
const PYTHON_BASE: &str = "https://github.com/astral-sh/python-build-standalone/releases/download/20261215/";

impl Kit {
    fn label(self) -> &'static str {
        match self {
            Kit::Node => "Node.js",
            Kit::Python => "Python",
        }
    }

    fn folder(self) -> &'static str {
        match self {
            Kit::Node => "node",
            Kit::Python => "python",
        }
    }

    fn pack(self) -> Option<Pack> {
        let (os, arch) = (std::env::consts::OS, std::env::consts::ARCH);
        Some(match (self, os, arch) {
            (Kit::Node, "windows", "x86_64") => Pack {
                url: "node-v24.24.0-win-x64.zip",
                sha256: "97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc",
                inside: "node-v24.24.0-win-x64",
            },
            (Kit::Node, "linux", "x86_64") => Pack {
                url: "node-v24.24.0-linux-x64.tar.gz",
                sha256: "dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937",
                inside: "node-v24.24.0-linux-x64/bin",
            },
            (Kit::Python, "windows", "x86_64") => Pack {
                url: "cpython-3.13.18%2B20261215-x86_64-pc-windows-msvc-install_only_stripped.tar.gz",
                sha256: "8eeb270d51cc9cd544cb6c314719f170b251859b61016ec7915494d016ef5932",
                inside: "python",
            },
            (Kit::Python, "linux", "x86_64") => Pack {
                url: "cpython-3.13.18%2B20261215-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz",
                sha256: "ff74eb4cbfedf13968cb04545b4626bbcd1c05bf976f7dbaa625cb5143ef44b7",
                inside: "python",
            },
            _ => return None,
        })
    }

    pub fn available(self) -> bool {
        self.pack().is_some()
    }

    /// Downloads, checks and unpacks it into `tools_dir`. A download cut
    /// short goes on from where it stopped, also after a restart.
    pub async fn install(self, tools_dir: &Path, cancel: &Cancel, progress: &(dyn Fn(Progress) + Sync)) -> AppResult<()> {
        let label = self.label();
        let pack = self.pack().ok_or_else(|| AppError::msg(format!("Texo has no {label} for this computer. Install it yourself, then try again.")))?;
        let base = if self == Kit::Node { NODE_BASE } else { PYTHON_BASE };
        fs::create_dir_all(tools_dir)?;
        let part = tools_dir.join(format!("{}.part", self.folder()));
        download(self, &format!("{base}{}", pack.url), &part, pack.sha256, cancel, progress).await?;
        let total = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
        progress(Progress { kit: self, received: total, total: Some(total), unpacking: true });
        let (dest, zip) = (tools_dir.join(self.folder()), pack.url.ends_with(".zip"));
        tokio::task::spawn_blocking(move || {
            let done = check(&part, pack.sha256, label).and_then(|()| unpack(&part, zip, pack.inside, &dest));
            // Wrong or used up: either way the next try starts afresh.
            let _ = fs::remove_file(&part);
            done
        })
        .await
        .map_err(|_| AppError::msg("Something went wrong inside Texo. Try again."))?
    }
}

const TRIES: u32 = 6;
/// No data for this long counts as a lost connection.
const QUIET: Duration = Duration::from_secs(45);

async fn download(kit: Kit, url: &str, part: &Path, sha256: &str, cancel: &Cancel, progress: &(dyn Fn(Progress) + Sync)) -> AppResult<()> {
    let client = build_client(true).map_err(|e| AppError::msg(e.message))?;
    let lost = || AppError::msg(format!("The connection was lost while downloading {}. Try again: it goes on from where it stopped.", kit.label()));
    // A part of another version would never match.
    let mark = part.with_extension("sha");
    if fs::read_to_string(&mark).ok().as_deref() != Some(sha256) {
        let _ = fs::remove_file(part);
        fs::write(&mark, sha256)?;
    }
    let mut failed = 0;
    loop {
        let have = fs::metadata(part).map(|m| m.len()).unwrap_or(0);
        let mut req = client.get(url);
        if have > 0 {
            req = req.header("range", format!("bytes={have}-"));
        }
        let step = async {
            let mut resp = tokio::time::timeout(QUIET, req.send()).await.ok()?.ok()?;
            let status = resp.status().as_u16();
            if status == 416 {
                return Some(Ok(true)); // Nothing is missing.
            }
            if !resp.status().is_success() {
                return Some(Err(AppError::msg(format!("{} can't be downloaded right now (the server answered {status}).", kit.label()))));
            }
            let resumed = status == 206;
            let mut got = if resumed { have } else { 0 };
            let total = resp.content_length().map(|n| n + got);
            let mut file = match fs::OpenOptions::new().create(true).write(true).append(resumed).truncate(!resumed).open(part) {
                Ok(f) => f,
                Err(e) => return Some(Err(e.into())),
            };
            let mut shown = std::time::Instant::now();
            progress(Progress { kit, received: got, total, unpacking: false });
            loop {
                match tokio::time::timeout(QUIET, resp.chunk()).await {
                    Ok(Ok(Some(c))) => {
                        if let Err(e) = file.write_all(&c) {
                            return Some(Err(e.into()));
                        }
                        got += c.len() as u64;
                        if shown.elapsed() > Duration::from_millis(200) {
                            shown = std::time::Instant::now();
                            progress(Progress { kit, received: got, total, unpacking: false });
                        }
                    }
                    Ok(Ok(None)) => return Some(Ok(total.is_none_or(|t| got >= t))),
                    _ => return None,
                }
            }
        };
        let result = cancel.run(async { Ok(step.await) }).await.map_err(|_| AppError::msg("Stopped."))?;
        match result {
            Some(Ok(true)) => return Ok(()),
            Some(Err(e)) => return Err(e),
            Some(Ok(false)) | None => {}
        }
        // A try that got something doesn't count.
        failed = if fs::metadata(part).map(|m| m.len()).unwrap_or(0) > have { 0 } else { failed + 1 };
        if failed >= TRIES {
            return Err(lost());
        }
        let wait = Duration::from_secs(1 << failed.min(4));
        cancel.run(async { Ok(tokio::time::sleep(wait).await) }).await.map_err(|_| AppError::msg("Stopped."))?;
    }
}

fn check(file: &Path, sha256: &str, label: &str) -> AppResult<()> {
    let mut hash = Sha256::new();
    let mut f = fs::File::open(file)?;
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hash.update(&buf[..n]);
    }
    let got: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if got == sha256 {
        Ok(())
    } else {
        Err(AppError::msg(format!("The {label} download was damaged or changed on the way, so Texo didn't use it. Try again.")))
    }
}

/// Unpacks the folder `inside` of the archive as `dest`.
fn unpack(archive: &Path, zip: bool, inside: &str, dest: &Path) -> AppResult<()> {
    let fresh = dest.with_extension("new");
    let _ = fs::remove_dir_all(&fresh);
    fs::create_dir_all(&fresh)?;
    let file = fs::File::open(archive)?;
    if zip {
        zip::ZipArchive::new(file)
            .and_then(|mut z| z.extract(&fresh))
            .map_err(|e| AppError::msg(format!("The download couldn't be unpacked: {e}")))?;
    } else {
        tar::Archive::new(flate2::read::GzDecoder::new(file)).unpack(&fresh)?;
    }
    let from: PathBuf = inside.split('/').fold(fresh.clone(), |p, part| p.join(part));
    if dest.exists() {
        fs::remove_dir_all(dest).map_err(|_| AppError::msg("The old version is in use. Stop the running tasks and try again."))?;
    }
    // A virus scanner may hold a new file for a moment.
    let mut moved = fs::rename(&from, dest);
    for _ in 0..20 {
        if moved.is_ok() {
            break;
        }
        std::thread::sleep(Duration::from_millis(250));
        moved = fs::rename(&from, dest);
    }
    moved?;
    let _ = fs::remove_dir_all(&fresh);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_changed_download_is_refused() {
        let d = tempfile::tempdir().unwrap();
        let f = d.path().join("x");
        fs::write(&f, "abc").unwrap();
        let good = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        check(&f, good, "X").unwrap();
        fs::write(&f, "abd").unwrap();
        assert!(check(&f, good, "X").unwrap_err().to_string().contains("didn't use it"));
    }

    #[test]
    fn the_wanted_folder_replaces_the_old_one() {
        let d = tempfile::tempdir().unwrap();
        let archive = d.path().join("a.tar.gz");
        let mut b = tar::Builder::new(flate2::write::GzEncoder::new(fs::File::create(&archive).unwrap(), Default::default()));
        let mut h = tar::Header::new_gnu();
        h.set_size(3);
        h.set_mode(0o755);
        h.set_cksum();
        b.append_data(&mut h, "pkg/bin/node", &b"new"[..]).unwrap();
        b.into_inner().unwrap().finish().unwrap();
        let dest = d.path().join("node");
        fs::create_dir_all(&dest).unwrap();
        fs::write(dest.join("old"), "").unwrap();
        unpack(&archive, false, "pkg/bin", &dest).unwrap();
        assert_eq!(fs::read_to_string(dest.join("node")).unwrap(), "new");
        assert!(!dest.join("old").exists() && !d.path().join("node.new").exists());
    }

    /// Real downloads (about 60 MB): `TEXO_KIT_DIR=<folder> cargo test -- --ignored real_kits`.
    #[test]
    #[ignore]
    fn real_kits_download_and_start() {
        let dir = PathBuf::from(std::env::var_os("TEXO_KIT_DIR").expect("TEXO_KIT_DIR"));
        crate::ai::mock::runtime().block_on(async {
            for kit in [Kit::Node, Kit::Python] {
                kit.install(&dir, &Cancel::default(), &|_| {}).await.unwrap();
            }
        });
        assert!(super::super::pi::node_version(&super::super::pi::own_node(&dir)).is_some());
        let py = super::super::project_env::find_python(&dir).unwrap();
        assert!(py.program.starts_with(&dir), "{py:?}");
    }
}
