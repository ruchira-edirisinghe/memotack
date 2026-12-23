//! Storage, sync and backup shared by the phone and the PC.
mod api;
mod backup;
mod files;
mod net;
mod relay;
mod store;

#[cfg(target_os = "android")]
mod android;

pub use api::call;
pub use backup::Restore;
pub use net::{PairReply, PAIR_SECONDS, PAIR_TRIES};
pub use store::{Change, Core, Peer};
