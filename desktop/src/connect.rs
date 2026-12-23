//! Finds phones on this network and keeps a connection to each paired one.
use mdns_sd::{ServiceDaemon, ServiceEvent};
use memotack_core::{Core, PairReply};
use std::collections::{HashMap, HashSet};
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

pub fn run(core: Arc<Core>) {
    let found: Arc<Mutex<HashMap<String, HashSet<SocketAddr>>>> = Default::default();
    // For testing over a USB cable, where the phone cannot be discovered.
    if let Some(a) = std::env::var("MEMOTACK_ADDR").ok().and_then(|a| a.parse().ok()) {
        found.lock().unwrap().insert("fixed".into(), HashSet::from([a]));
    }
    // The daemon stops when dropped, so it lives as long as this function.
    let _daemon = ServiceDaemon::new().ok().and_then(|d| {
        let events = d.browse("_memotack._tcp.local.").ok()?;
        let found = found.clone();
        thread::spawn(move || {
            while let Ok(ev) = events.recv() {
                match ev {
                    ServiceEvent::ServiceResolved(i) => {
                        let at = i.get_addresses().iter().filter(|a| a.is_ipv4()).map(|a| SocketAddr::new(*a, i.get_port())).collect();
                        found.lock().unwrap().insert(i.get_fullname().into(), at);
                    }
                    ServiceEvent::ServiceRemoved(_, name) => {
                        found.lock().unwrap().remove(&name);
                    }
                    _ => {}
                }
            }
        });
        Some(d)
    });
    let trying: Arc<Mutex<HashSet<String>>> = Default::default();
    loop {
        if !core.wifi() {
            thread::sleep(Duration::from_secs(2));
            continue;
        }
        let at: Vec<SocketAddr> = found.lock().unwrap().values().flatten().copied().collect();
        if core.is_pairing() {
            for a in &at {
                if let Ok(PairReply::Paired(_)) = core.pair_with(*a) {
                    break;
                }
            }
        }
        for p in core.peers().unwrap_or_default() {
            if at.is_empty() || !trying.lock().unwrap().insert(p.id.clone()) {
                continue;
            }
            let (core, at, trying) = (core.clone(), at.clone(), trying.clone());
            thread::spawn(move || {
                for a in at {
                    let _ = core.sync_with(&p.id, a);
                }
                trying.lock().unwrap().remove(&p.id);
            });
        }
        thread::sleep(Duration::from_secs(2));
    }
}
