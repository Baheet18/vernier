/// SOL/USD price feed id published by Pyth.
/// 0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d
pub const SOL_USD_FEED_ID: [u8; 32] = [
    0xef, 0x0d, 0x8b, 0x6f, 0xda, 0x2c, 0xeb, 0xa4, 0x1d, 0xa1, 0x5d, 0x40, 0x95, 0xd1, 0xda, 0x39,
    0x2a, 0x0d, 0x2f, 0x8e, 0xd0, 0xc6, 0xc7, 0xbc, 0x0f, 0x4c, 0xfa, 0xc8, 0xc2, 0x80, 0xb5, 0x6d,
];

pub const POOL_SEED: &[u8] = b"pool";
pub const ENTRY_SEED: &[u8] = b"entry";
pub const VAULT_SEED: &[u8] = b"vault";

/// A settlement price is accepted only when
/// `settle_ts <= publish_time <= settle_ts + SETTLEMENT_WINDOW_SECS`.
pub const SETTLEMENT_WINDOW_SECS: i64 = 30;

/// If that window produces no settlement, anyone may open a full refund
/// `REFUND_GRACE_SECS` after `settle_ts`.
pub const REFUND_GRACE_SECS: i64 = 300;

/// `settle_ts` must be at least this far after `lock_ts`.
/// The 3-minute demo locks 120 seconds before settlement, so 60 still fits.
pub const MIN_LOCK_GAP_SECS: i64 = 60;

pub const MIN_SIGMA_BPS: u32 = 1;
pub const MAX_SIGMA_BPS: u32 = 100_000;
pub const MAX_EXACT_BAND_BPS: u32 = 100_000;
pub const MIN_BONUS_BPS: u32 = 10_000;
pub const MAX_BONUS_BPS: u32 = 100_000;

/// V1 keeps the fee at zero. The field exists so a later version can split a
/// builder-code fee without a new account layout.
pub const FEE_BPS_V1: u16 = 0;

/// Pyth's Solana receiver posts partial Wormhole verification when a full
/// guardian set will not fit in one transaction. Five signatures is the
/// level that client uses. Full verification is also accepted.
pub const MIN_PYTH_SIGNATURES: u8 = 5;
