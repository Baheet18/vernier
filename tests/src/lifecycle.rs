//! Program tests against LiteSVM. Pyth is mocked as a PriceUpdateV2 account
//! owned by the receiver program. The receiver itself is not executed: settlement
//! only reads an account the receiver would have written.

use {
    anchor_lang::{
        solana_program::{program_option::COption, program_pack::Pack},
        AccountDeserialize, AccountSerialize, InstructionData, Owner, ToAccountMetas,
    },
    litesvm::LiteSVM,
    precision_pools::{
        accounts, instruction, Entry, InitializePoolArgs, Pool, ENTRY_SEED, FEE_BPS_V1,
        MAX_BONUS_BPS, MIN_LOCK_GAP_SECS, POOL_SEED, REFUND_GRACE_SECS,
        SETTLEMENT_WINDOW_SECS, SOL_USD_FEED_ID, VAULT_SEED,
    },
    pyth_solana_receiver_sdk::price_update::{PriceFeedMessage, PriceUpdateV2, VerificationLevel},
    solana_account::Account,
    solana_clock::Clock,
    solana_instruction::Instruction,
    solana_keypair::Keypair,
    solana_message::Message,
    solana_signer::Signer,
    solana_transaction::Transaction,
    spl_token_interface::{
        state::{Account as TokenAccount, AccountState, Mint},
        ID as TOKEN_PROGRAM_ID,
    },
};

use solana_address::Address;

const START_TS: i64 = 1_800_000_000;
const STAKE: u64 = 1_000_000;
const SETTLEMENT: u64 = 6_952_000_000;

fn program_bytes() -> Vec<u8> {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../target/deploy/precision_pools.so"
    );
    std::fs::read(path).unwrap_or_else(|err| panic!("build the program before tests ({path}): {err}"))
}

fn svm() -> LiteSVM {
    let mut svm = LiteSVM::new();
    svm.add_program(precision_pools::ID, &program_bytes())
        .expect("program loads");
    let mut clock = svm.get_sysvar::<Clock>();
    clock.unix_timestamp = START_TS;
    svm.set_sysvar(&clock);
    svm
}

fn set_time(svm: &mut LiteSVM, ts: i64) {
    let mut clock = svm.get_sysvar::<Clock>();
    clock.unix_timestamp = ts;
    svm.set_sysvar(&clock);
}

fn now(svm: &LiteSVM) -> i64 {
    svm.get_sysvar::<Clock>().unix_timestamp
}

fn send(svm: &mut LiteSVM, signers: &[&Keypair], ixs: &[Instruction]) {
    svm.expire_blockhash();
    let payer = signers[0].pubkey();
    let tx = Transaction::new(
        signers,
        Message::new(ixs, Some(&payer)),
        svm.latest_blockhash(),
    );
    match svm.send_transaction(tx) {
        Ok(_) => {}
        Err(err) => panic!("{}\n{}", err.err, err.meta.pretty_logs()),
    }
}

fn send_fails(svm: &mut LiteSVM, signers: &[&Keypair], ixs: &[Instruction]) -> String {
    svm.expire_blockhash();
    let payer = signers[0].pubkey();
    let tx = Transaction::new(
        signers,
        Message::new(ixs, Some(&payer)),
        svm.latest_blockhash(),
    );
    match svm.send_transaction(tx) {
        Ok(meta) => panic!("expected failure, logs:\n{}", meta.pretty_logs()),
        Err(err) => format!("{}\n{}", err.err, err.meta.pretty_logs()),
    }
}

fn ix(program_accounts: impl ToAccountMetas, data: impl InstructionData) -> Instruction {
    Instruction {
        program_id: precision_pools::ID,
        accounts: program_accounts.to_account_metas(None),
        data: data.data(),
    }
}

fn pda(seeds: &[&[u8]]) -> Address {
    Address::find_program_address(seeds, &precision_pools::ID).0
}

fn airdrop(svm: &mut LiteSVM, kp: &Keypair) {
    svm.airdrop(&kp.pubkey(), 10_000_000_000).unwrap();
}

fn create_mint(svm: &mut LiteSVM, authority: &Address) -> Address {
    let mint = Address::new_unique();
    let mint_state = Mint {
        mint_authority: COption::Some(*authority),
        supply: u64::MAX / 4,
        decimals: 6,
        is_initialized: true,
        freeze_authority: COption::None,
    };
    let mut data = vec![0u8; Mint::LEN];
    Mint::pack(mint_state, &mut data).unwrap();
    svm.set_account(
        mint,
        Account {
            lamports: svm.minimum_balance_for_rent_exemption(data.len()),
            data,
            owner: TOKEN_PROGRAM_ID,
            executable: false,
            rent_epoch: 0,
        },
    )
    .unwrap();
    mint
}

fn create_token_account(svm: &mut LiteSVM, mint: &Address, owner: &Address, amount: u64) -> Address {
    let address = Address::new_unique();
    let state = TokenAccount {
        mint: *mint,
        owner: *owner,
        amount,
        delegate: COption::None,
        state: AccountState::Initialized,
        is_native: COption::None,
        delegated_amount: 0,
        close_authority: COption::None,
    };
    let mut data = vec![0u8; TokenAccount::LEN];
    TokenAccount::pack(state, &mut data).unwrap();
    svm.set_account(
        address,
        Account {
            lamports: svm.minimum_balance_for_rent_exemption(data.len()),
            data,
            owner: TOKEN_PROGRAM_ID,
            executable: false,
            rent_epoch: 0,
        },
    )
    .unwrap();
    address
}

fn token_amount(svm: &LiteSVM, address: &Address) -> u64 {
    let raw = svm.get_account(address).unwrap();
    TokenAccount::unpack(&raw.data).unwrap().amount
}

fn load_pool(svm: &LiteSVM, address: &Address) -> Pool {
    let raw = svm.get_account(address).unwrap();
    Pool::try_deserialize(&mut raw.data.as_slice()).unwrap()
}

fn load_entry(svm: &LiteSVM, address: &Address) -> Entry {
    let raw = svm.get_account(address).unwrap();
    Entry::try_deserialize(&mut raw.data.as_slice()).unwrap()
}

#[allow(dead_code)]
struct World {
    svm: LiteSVM,
    authority: Keypair,
    mint: Address,
    pool_id: u64,
    pool: Address,
    vault: Address,
    lock_ts: i64,
    settle_ts: i64,
}

fn open_pool(pool_id: u64, lock_offset: i64, settle_offset: i64, sigma_bps: u32) -> World {
    let mut svm = svm();
    let authority = Keypair::new();
    airdrop(&mut svm, &authority);
    let mint = create_mint(&mut svm, &authority.pubkey());
    let lock_ts = now(&svm) + lock_offset;
    let settle_ts = now(&svm) + settle_offset;
    let (pool, _) = Address::find_program_address(
        &[POOL_SEED, &pool_id.to_le_bytes()],
        &precision_pools::ID,
    );
    let (vault, _) = Address::find_program_address(&[VAULT_SEED, pool.as_ref()], &precision_pools::ID);
    let init = ix(
        accounts::InitializePool {
            authority: authority.pubkey(),
            pool,
            usdc_mint: mint,
            vault,
            token_program: TOKEN_PROGRAM_ID,
            system_program: anchor_lang::system_program::ID,
        },
        instruction::InitializePool {
            args: InitializePoolArgs {
                pool_id,
                lock_ts,
                settle_ts,
                sigma_bps,
                exact_band_bps: 2_500,
                bonus_multiplier_bps: 15_000,
                pyth_feed_id: SOL_USD_FEED_ID,
            },
        },
    );
    send(&mut svm, &[&authority], &[init]);
    let stored = load_pool(&svm, &pool);
    assert_eq!(stored.fee_bps, FEE_BPS_V1);
    assert_eq!(stored.min_lock_gap_secs, MIN_LOCK_GAP_SECS);
    assert!(!stored.is_settled);
    World {
        svm,
        authority,
        mint,
        pool_id,
        pool,
        vault,
        lock_ts,
        settle_ts,
    }
}

fn enter(world: &mut World, user: &Keypair, token: &Address, target: u64, code: &str) -> Address {
    let (entry, _) = Address::find_program_address(
        &[ENTRY_SEED, world.pool.as_ref(), user.pubkey().as_ref()],
        &precision_pools::ID,
    );
    let mut builder = [0u8; 16];
    let bytes = code.as_bytes();
    builder[..bytes.len().min(16)].copy_from_slice(&bytes[..bytes.len().min(16)]);
    let ix = ix(
        accounts::EnterPool {
            user: user.pubkey(),
            pool: world.pool,
            entry,
            user_token: *token,
            vault: world.vault,
            token_program: TOKEN_PROGRAM_ID,
            system_program: anchor_lang::system_program::ID,
        },
        instruction::EnterPool {
            args: precision_pools::EnterPoolArgs {
                target_price: target,
                stake: STAKE,
                builder_code: builder,
            },
        },
    );
    send(&mut world.svm, &[user], &[ix]);
    entry
}

fn post_price(svm: &mut LiteSVM, publish_time: i64, price: i64, level: VerificationLevel) -> Address {
    let update = PriceUpdateV2 {
        write_authority: Address::default(),
        verification_level: level,
        price_message: PriceFeedMessage {
            feed_id: SOL_USD_FEED_ID,
            price,
            conf: 1,
            exponent: -8,
            publish_time,
            prev_publish_time: publish_time - 1,
            ema_price: price,
            ema_conf: 1,
        },
        posted_slot: 1,
    };
    let mut data = Vec::new();
    update.try_serialize(&mut data).unwrap();
    let address = Address::new_unique();
    svm.set_account(
        address,
        Account {
            lamports: svm.minimum_balance_for_rent_exemption(data.len()),
            data,
            owner: PriceUpdateV2::owner(),
            executable: false,
            rent_epoch: 0,
        },
    )
    .unwrap();
    address
}

fn settle(world: &mut World, price_update: Address) {
    let payer = Keypair::new();
    airdrop(&mut world.svm, &payer);
    let ix = ix(
        accounts::SettlePool {
            pool: world.pool,
            price_update,
        },
        instruction::SettlePool {},
    );
    send(&mut world.svm, &[&payer], &[ix]);
}

fn score(world: &mut World, entry: Address) {
    let payer = Keypair::new();
    airdrop(&mut world.svm, &payer);
    let ix = ix(
        accounts::ScoreEntry {
            pool: world.pool,
            entry,
        },
        instruction::ScoreEntry {},
    );
    send(&mut world.svm, &[&payer], &[ix]);
}

fn claim(world: &mut World, user: &Keypair, entry: Address, user_token: Address) {
    let ix = ix(
        accounts::Claim {
            user: user.pubkey(),
            pool: world.pool,
            entry,
            vault: world.vault,
            user_token,
            token_program: TOKEN_PROGRAM_ID,
        },
        instruction::Claim {},
    );
    send(&mut world.svm, &[user], &[ix]);
}

fn trader(world: &mut World, amount: u64) -> (Keypair, Address) {
    let user = Keypair::new();
    airdrop(&mut world.svm, &user);
    let token = create_token_account(&mut world.svm, &world.mint, &user.pubkey(), amount);
    (user, token)
}

#[test]
fn rejects_a_lock_that_is_not_before_settlement() {
    let mut world_svm = svm();
    let authority = Keypair::new();
    airdrop(&mut world_svm, &authority);
    let mint = create_mint(&mut world_svm, &authority.pubkey());
    let pool_id = 1u64;
    let lock_ts = now(&world_svm) + 10;
    let settle_ts = lock_ts + MIN_LOCK_GAP_SECS - 1;
    let (pool, _) = Address::find_program_address(&[POOL_SEED, &pool_id.to_le_bytes()], &precision_pools::ID);
    let (vault, _) = Address::find_program_address(&[VAULT_SEED, pool.as_ref()], &precision_pools::ID);
    let init = ix(
        accounts::InitializePool {
            authority: authority.pubkey(),
            pool,
            usdc_mint: mint,
            vault,
            token_program: TOKEN_PROGRAM_ID,
            system_program: anchor_lang::system_program::ID,
        },
        instruction::InitializePool {
            args: InitializePoolArgs {
                pool_id,
                lock_ts,
                settle_ts,
                sigma_bps: 600,
                exact_band_bps: 2_500,
                bonus_multiplier_bps: 15_000,
                pyth_feed_id: SOL_USD_FEED_ID,
            },
        },
    );
    let logs = send_fails(&mut world_svm, &[&authority], &[init]);
    assert!(logs.contains("minimum gap") || logs.contains("LockGapTooSmall"), "{logs}");
}

#[test]
fn entry_after_lock_and_second_entry_are_rejected() {
    let mut world = open_pool(2, 30, 120, 600);
    let (user, token) = trader(&mut world, 5_000_000);
    enter(&mut world, &user, &token, SETTLEMENT, "DIRECT");
    let entry = pda(&[ENTRY_SEED, world.pool.as_ref(), user.pubkey().as_ref()]);
    let again = ix(
        accounts::EnterPool {
            user: user.pubkey(),
            pool: world.pool,
            entry,
            user_token: token,
            vault: world.vault,
            token_program: TOKEN_PROGRAM_ID,
            system_program: anchor_lang::system_program::ID,
        },
        instruction::EnterPool {
            args: precision_pools::EnterPoolArgs {
                target_price: SETTLEMENT,
                stake: STAKE,
                builder_code: [0; 16],
            },
        },
    );
    let logs = send_fails(&mut world.svm, &[&user], &[again]);
    assert!(
        logs.contains("already in use") || logs.contains("already"),
        "{logs}"
    );

    let (late, late_token) = trader(&mut world, 5_000_000);
    set_time(&mut world.svm, world.lock_ts);
    let late_entry = pda(&[ENTRY_SEED, world.pool.as_ref(), late.pubkey().as_ref()]);
    let late_ix = ix(
        accounts::EnterPool {
            user: late.pubkey(),
            pool: world.pool,
            entry: late_entry,
            user_token: late_token,
            vault: world.vault,
            token_program: TOKEN_PROGRAM_ID,
            system_program: anchor_lang::system_program::ID,
        },
        instruction::EnterPool {
            args: precision_pools::EnterPoolArgs {
                target_price: SETTLEMENT,
                stake: STAKE,
                builder_code: *b"DIRECT\0\0\0\0\0\0\0\0\0\0",
            },
        },
    );
    let logs = send_fails(&mut world.svm, &[&late], &[late_ix]);
    assert!(logs.contains("entry window is closed"), "{logs}");
}

#[test]
fn settlement_window_and_double_settle() {
    let mut world = open_pool(3, 30, 120, 600);
    let (user, token) = trader(&mut world, 5_000_000);
    enter(&mut world, &user, &token, SETTLEMENT, "DIRECT");

    let early = post_price(
        &mut world.svm,
        world.settle_ts - 1,
        SETTLEMENT as i64,
        VerificationLevel::Full,
    );
    let payer = Keypair::new();
    airdrop(&mut world.svm, &payer);
    let early_ix = ix(
        accounts::SettlePool {
            pool: world.pool,
            price_update: early,
        },
        instruction::SettlePool {},
    );
    let logs = send_fails(&mut world.svm, &[&payer], &[early_ix]);
    assert!(logs.contains("30 second"), "{logs}");

    let late = post_price(
        &mut world.svm,
        world.settle_ts + SETTLEMENT_WINDOW_SECS + 1,
        SETTLEMENT as i64,
        VerificationLevel::Full,
    );
    let late_ix = ix(
        accounts::SettlePool {
            pool: world.pool,
            price_update: late,
        },
        instruction::SettlePool {},
    );
    let logs = send_fails(&mut world.svm, &[&payer], &[late_ix]);
    assert!(logs.contains("30 second"), "{logs}");

    let weak = post_price(
        &mut world.svm,
        world.settle_ts,
        SETTLEMENT as i64,
        VerificationLevel::Partial { num_signatures: 4 },
    );
    let weak_ix = ix(
        accounts::SettlePool {
            pool: world.pool,
            price_update: weak,
        },
        instruction::SettlePool {},
    );
    let logs = send_fails(&mut world.svm, &[&payer], &[weak_ix]);
    assert!(logs.contains("guardian"), "{logs}");

    // The transaction can land after the window, as long as the price was published inside it.
    set_time(&mut world.svm, world.settle_ts + SETTLEMENT_WINDOW_SECS + 15);
    let good = post_price(
        &mut world.svm,
        world.settle_ts + 10,
        SETTLEMENT as i64,
        VerificationLevel::Partial { num_signatures: 5 },
    );
    settle(&mut world, good);
    let pool = load_pool(&world.svm, &world.pool);
    assert!(pool.is_settled);
    assert_eq!(pool.settled_price, SETTLEMENT);
    assert_eq!(pool.settled_publish_time, world.settle_ts + 10);

    let again = post_price(
        &mut world.svm,
        world.settle_ts + 10,
        SETTLEMENT as i64,
        VerificationLevel::Full,
    );
    let again_ix = ix(
        accounts::SettlePool {
            pool: world.pool,
            price_update: again,
        },
        instruction::SettlePool {},
    );
    let logs = send_fails(&mut world.svm, &[&payer], &[again_ix]);
    assert!(logs.contains("already settled"), "{logs}");
}

#[test]
fn claim_requires_full_scoring_and_cannot_be_repeated() {
    let mut world = open_pool(4, 30, 120, 150);
    let (exact, exact_token) = trader(&mut world, 5_000_000);
    let (wide, wide_token) = trader(&mut world, 5_000_000);
    let exact_entry = enter(&mut world, &exact, &exact_token, SETTLEMENT, "PHOENIX_PLUGIN");
    let wide_entry = enter(&mut world, &wide, &wide_token, SETTLEMENT * 2, "DIRECT");
    let price = post_price(
        &mut world.svm,
        world.settle_ts,
        SETTLEMENT as i64,
        VerificationLevel::Full,
    );
    settle(&mut world, price);

    let claim_ix = ix(
        accounts::Claim {
            user: exact.pubkey(),
            pool: world.pool,
            entry: exact_entry,
            vault: world.vault,
            user_token: exact_token,
            token_program: TOKEN_PROGRAM_ID,
        },
        instruction::Claim {},
    );
    let logs = send_fails(&mut world.svm, &[&exact], &[claim_ix.clone()]);
    assert!(logs.contains("scored"), "{logs}");

    score(&mut world, exact_entry);
    let logs = send_fails(&mut world.svm, &[&exact], &[claim_ix.clone()]);
    assert!(logs.contains("scored"), "{logs}");

    score(&mut world, wide_entry);
    let before = token_amount(&world.svm, &exact_token);
    claim(&mut world, &exact, exact_entry, exact_token);
    claim(&mut world, &wide, wide_entry, wide_token);
    let exact_paid = token_amount(&world.svm, &exact_token) - before;
    let wide_paid = token_amount(&world.svm, &wide_token) - (5_000_000 - STAKE);
    assert!(exact_paid > wide_paid);
    assert!(exact_paid + wide_paid <= STAKE * 2);
    assert_eq!(load_entry(&world.svm, &exact_entry).is_claimed, true);

    let logs = send_fails(&mut world.svm, &[&exact], &[claim_ix]);
    assert!(logs.contains("already been claimed"), "{logs}");

    let pool = load_pool(&world.svm, &world.pool);
    assert_eq!(pool.claimed_count, 2);
    assert_eq!(pool.scored_count, 2);
    let left = token_amount(&world.svm, &world.vault);
    assert_eq!(exact_paid + wide_paid + left, STAKE * 2);
}

#[test]
fn zero_weight_refunds_the_stake() {
    let mut world = open_pool(5, 30, 120, 1);
    let (user, token) = trader(&mut world, 5_000_000);
    let entry = enter(&mut world, &user, &token, 1, "DIRECT");
    let price = post_price(
        &mut world.svm,
        world.settle_ts,
        SETTLEMENT as i64,
        VerificationLevel::Full,
    );
    settle(&mut world, price);
    score(&mut world, entry);
    let stored = load_entry(&world.svm, &entry);
    assert_eq!(stored.weight, 0);
    assert_eq!(load_pool(&world.svm, &world.pool).total_weight, 0);
    let before = token_amount(&world.svm, &token);
    claim(&mut world, &user, entry, token);
    assert_eq!(token_amount(&world.svm, &token), before + STAKE);
    assert_eq!(token_amount(&world.svm, &world.vault), 0);
}

#[test]
fn missed_oracle_refunds_every_stake_and_blocks_settlement() {
    let mut world = open_pool(6, 30, 90, 150);
    let (user, token) = trader(&mut world, 5_000_000);
    let entry = enter(&mut world, &user, &token, SETTLEMENT, "DIRECT");

    let payer = Keypair::new();
    airdrop(&mut world.svm, &payer);
    set_time(&mut world.svm, world.settle_ts + REFUND_GRACE_SECS - 1);
    let too_soon = ix(
        accounts::EnableRefund { pool: world.pool },
        instruction::EnableRefund {},
    );
    let logs = send_fails(&mut world.svm, &[&payer], &[too_soon.clone()]);
    assert!(logs.contains("not open yet"), "{logs}");

    set_time(&mut world.svm, world.settle_ts + REFUND_GRACE_SECS);
    send(&mut world.svm, &[&payer], &[too_soon]);
    assert!(load_pool(&world.svm, &world.pool).refund_enabled);

    let price = post_price(
        &mut world.svm,
        world.settle_ts,
        SETTLEMENT as i64,
        VerificationLevel::Full,
    );
    let settle_ix = ix(
        accounts::SettlePool {
            pool: world.pool,
            price_update: price,
        },
        instruction::SettlePool {},
    );
    let logs = send_fails(&mut world.svm, &[&payer], &[settle_ix]);
    assert!(logs.contains("refunds are open") || logs.contains("already"), "{logs}");

    let before = token_amount(&world.svm, &token);
    claim(&mut world, &user, entry, token);
    assert_eq!(token_amount(&world.svm, &token), before + STAKE);
}

#[test]
fn empty_pool_and_single_entrant_resolve_without_loss() {
    let mut empty = open_pool(7, 30, 90, 600);
    let payer = Keypair::new();
    airdrop(&mut empty.svm, &payer);
    set_time(&mut empty.svm, empty.settle_ts + REFUND_GRACE_SECS);
    send(
        &mut empty.svm,
        &[&payer],
        &[ix(
            accounts::EnableRefund { pool: empty.pool },
            instruction::EnableRefund {},
        )],
    );
    let pool = load_pool(&empty.svm, &empty.pool);
    assert!(pool.refund_enabled);
    assert_eq!(pool.entry_count, 0);
    assert_eq!(token_amount(&empty.svm, &empty.vault), 0);

    let mut solo = open_pool(8, 30, 120, 600);
    let (user, token) = trader(&mut solo, 5_000_000);
    let entry = enter(&mut solo, &user, &token, SETTLEMENT, "DIRECT");
    let price = post_price(
        &mut solo.svm,
        solo.settle_ts + SETTLEMENT_WINDOW_SECS,
        SETTLEMENT as i64,
        VerificationLevel::Full,
    );
    settle(&mut solo, price);
    score(&mut solo, entry);
    let before = token_amount(&solo.svm, &token);
    claim(&mut solo, &user, entry, token);
    assert_eq!(token_amount(&solo.svm, &token), before + STAKE);
    assert_eq!(token_amount(&solo.svm, &solo.vault), 0);
}

#[test]
fn three_way_pool_matches_the_fixed_point_score_and_stays_solvent() {
    let mut world = open_pool(9, 30, 120, 150);
    let targets = [
        (SETTLEMENT, "PHOENIX_PLUGIN"),
        (SETTLEMENT + SETTLEMENT / 50, "DIRECT"),
        (SETTLEMENT + SETTLEMENT / 2, "DEMO_WIDE"),
    ];
    let mut traders = Vec::new();
    for (target, code) in targets {
        let (user, token) = trader(&mut world, 5_000_000);
        let entry = enter(&mut world, &user, &token, target, code);
        traders.push((user, token, entry, target));
    }
    let price = post_price(
        &mut world.svm,
        world.settle_ts,
        SETTLEMENT as i64,
        VerificationLevel::Full,
    );
    settle(&mut world, price);
    for (_, _, entry, _) in &traders {
        score(&mut world, *entry);
    }
    let pool = load_pool(&world.svm, &world.pool);
    let mut expect_weight = 0u128;
    let mut weights = Vec::new();
    for (_, _, entry, target) in &traders {
        let stored = load_entry(&world.svm, entry);
        let expect = precision_math::score(
            *target,
            SETTLEMENT,
            STAKE,
            150,
            2_500,
            15_000,
        )
        .unwrap();
        assert_eq!(stored.weight, expect.weight);
        assert_eq!(
            &stored.builder_code[..code_len(stored.builder_code)],
            code_of(stored.builder_code).as_bytes()
        );
        expect_weight += expect.weight;
        weights.push(expect.weight);
    }
    assert_eq!(pool.total_weight, expect_weight);
    assert!(weights[0] > weights[1]);
    assert!(weights[1] > weights[2]);

    let mut paid = 0u64;
    for (user, token, entry, _) in &traders {
        let before = token_amount(&world.svm, token);
        claim(&mut world, user, *entry, *token);
        paid += token_amount(&world.svm, token) - before;
    }
    let dust = token_amount(&world.svm, &world.vault);
    assert_eq!(paid + dust, STAKE * 3);
    assert!(paid <= STAKE * 3);
}

fn code_len(code: [u8; 16]) -> usize {
    code.iter().position(|b| *b == 0).unwrap_or(16)
}

fn code_of(code: [u8; 16]) -> &'static str {
    match &code[..code_len(code)] {
        b"PHOENIX_PLUGIN" => "PHOENIX_PLUGIN",
        b"DIRECT" => "DIRECT",
        b"DEMO_WIDE" => "DEMO_WIDE",
        _ => "",
    }
}

// Keep the bonus cap referenced so a silent rename fails this file's compile.
#[allow(dead_code)]
const _BONUS_CAP: u32 = MAX_BONUS_BPS;
