#![no_std]
//! Interfaces and lifetimes shared by the wargame's factory, judge and examiner.

use soroban_sdk::{contractclient, contracttype, Address, BytesN, Env};

/// What the judge needs from every level: whether its win condition holds now.
#[contractclient(name = "LevelClient")]
pub trait Level {
    fn is_solved(env: Env) -> bool;
}

/// What the judge needs from the factory.
#[contractclient(name = "FactoryClient")]
pub trait Factory {
    fn instance(env: Env, address: Address) -> Option<InstanceInfo>;
    fn level_count(env: Env) -> u32;
}

/// What the judge needs from the examiner: a verdict on a patched level.
#[contractclient(name = "ExaminerClient")]
pub trait Examiner {
    fn examine(env: Env, level: u32, wasm_hash: BytesN<32>) -> Verdict;
}

/// Recorded by the factory for every instance it deploys.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InstanceInfo {
    pub player: Address,
    pub level: u32,
}

/// The examiner's answer about one patched contract.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Verdict {
    /// The normal features still work and the attack no longer does.
    Passed = 0,
    /// The attack on this level still works.
    StillExploitable = 1,
    /// Something a legitimate user needs no longer works.
    BreaksFeature = 2,
}

/// Ledgers per day at about 5 seconds per ledger.
pub const DAY_IN_LEDGERS: u32 = 17_280;
/// Scoreboard rows and the judge's own entry are kept at least this long.
pub const RECORD_TTL: u32 = 120 * DAY_IN_LEDGERS;
/// The factory only needs an instance's owner until it is submitted.
pub const INSTANCE_RECORD_TTL: u32 = 30 * DAY_IN_LEDGERS;

/// Keep this contract's *instance* entry alive for `ttl` ledgers. Deliberately
/// not its code: code rent is far larger and is paid by whoever calls, so code
/// is kept alive from outside (see `scripts/keep-alive.mjs`).
pub fn keep_instance_alive(env: &Env, ttl: u32) {
    env.deployer().extend_ttl_for_contract_instance(
        env.current_contract_address(),
        ttl - DAY_IN_LEDGERS,
        ttl,
    );
}
