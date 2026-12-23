#![no_std]
//! Checks players' work on-chain and keeps the public scoreboard.
//!
//! Two kinds of work count: *breaking* a level (`submit`, checked from the
//! instance's state) and *fixing* it (`submit_patch`, checked by the examiner,
//! which deploys the patched code and attacks it again).
//!
//! There is no admin: the factory the judge trusts is fixed at deployment.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env,
    IntoVal, Val, Vec,
};
use wargame_common::{
    keep_instance_alive, ExaminerClient, FactoryClient, LevelClient, Verdict, DAY_IN_LEDGERS,
    RECORD_TTL,
};

/// Most rows returned by one `solves` or `patches` call.
const PAGE_LIMIT: u32 = 50;

#[contracttype]
enum Key {
    Factory,
    SolveCount,
    Solve(u32),
    Cleared(Address),
    Examiner,
    PatchCount,
    Patch(u32),
    Patched(Address),
}

/// One row of the scoreboard.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Solve {
    pub player: Address,
    pub level: u32,
    pub instance: Address,
    pub ledger: u32,
    pub timestamp: u64,
}

/// One accepted fix. The patched code stays on-chain under `wasm_hash`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Patch {
    pub player: Address,
    pub level: u32,
    pub wasm_hash: BytesN<32>,
    pub ledger: u32,
    pub timestamp: u64,
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// The factory did not deploy this address.
    UnknownInstance = 1,
    /// The level's win condition does not hold yet.
    NotSolved = 2,
    /// This player already cleared this level.
    AlreadyCleared = 3,
    /// There is no level with that number.
    UnknownLevel = 4,
    /// The attack still works against the patched contract.
    PatchStillExploitable = 5,
    /// The patched contract no longer does what honest users need.
    PatchBreaksFeature = 6,
    /// This player already patched this level.
    AlreadyPatched = 7,
}

#[contractevent]
pub struct LevelCleared {
    #[topic]
    pub player: Address,
    #[topic]
    pub level: u32,
    pub instance: Address,
}

#[contractevent]
pub struct LevelPatched {
    #[topic]
    pub player: Address,
    #[topic]
    pub level: u32,
    pub wasm_hash: BytesN<32>,
}

#[contract]
pub struct WargameJudge;

#[contractimpl]
impl WargameJudge {
    pub fn __constructor(env: Env, factory: Address, examiner: Address) {
        env.storage().instance().set(&Key::Factory, &factory);
        env.storage().instance().set(&Key::Examiner, &examiner);
    }

    /// Verify `instance` and record the solve for the player who owns it.
    pub fn submit(env: Env, instance: Address) -> Result<Solve, Error> {
        // Only instances from our factory count, so a look-alike contract that
        // simply answers "solved" cannot reach the scoreboard.
        let info = FactoryClient::new(&env, &Self::factory(env.clone()))
            .instance(&instance)
            .ok_or(Error::UnknownInstance)?;
        info.player.require_auth();

        let mut cleared = Self::cleared(env.clone(), info.player.clone());
        if cleared.contains(info.level) {
            return Err(Error::AlreadyCleared);
        }
        if !LevelClient::new(&env, &instance).is_solved() {
            return Err(Error::NotSolved);
        }

        let solve = Solve {
            player: info.player.clone(),
            level: info.level,
            instance: instance.clone(),
            ledger: env.ledger().sequence(),
            timestamp: env.ledger().timestamp(),
        };
        cleared.push_back(info.level);
        Self::append(&env, Key::SolveCount, Key::Solve, &solve.into_val(&env));
        Self::keep(&env, &Key::Cleared(info.player.clone()), &cleared);

        LevelCleared {
            player: info.player,
            level: info.level,
            instance,
        }
        .publish(&env);
        Ok(solve)
    }

    /// Have the examiner test `wasm_hash`, a fixed version of `level` that the
    /// player uploaded, and record it for them if it passes.
    pub fn submit_patch(
        env: Env,
        player: Address,
        level: u32,
        wasm_hash: BytesN<32>,
    ) -> Result<Patch, Error> {
        player.require_auth();
        let factory = FactoryClient::new(&env, &Self::factory(env.clone()));
        if level == 0 || level > factory.level_count() {
            return Err(Error::UnknownLevel);
        }
        let mut patched = Self::patched(env.clone(), player.clone());
        if patched.contains(level) {
            return Err(Error::AlreadyPatched);
        }
        match ExaminerClient::new(&env, &Self::examiner(env.clone())).examine(&level, &wasm_hash) {
            Verdict::Passed => {}
            Verdict::StillExploitable => return Err(Error::PatchStillExploitable),
            Verdict::BreaksFeature => return Err(Error::PatchBreaksFeature),
        }

        let patch = Patch {
            player: player.clone(),
            level,
            wasm_hash: wasm_hash.clone(),
            ledger: env.ledger().sequence(),
            timestamp: env.ledger().timestamp(),
        };
        patched.push_back(level);
        Self::append(&env, Key::PatchCount, Key::Patch, &patch.into_val(&env));
        Self::keep(&env, &Key::Patched(player.clone()), &patched);

        LevelPatched {
            player,
            level,
            wasm_hash,
        }
        .publish(&env);
        Ok(patch)
    }

    pub fn factory(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&Key::Factory)
            .expect("set by the constructor")
    }

    pub fn examiner(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&Key::Examiner)
            .expect("set by the constructor")
    }

    pub fn solve_count(env: Env) -> u32 {
        env.storage().instance().get(&Key::SolveCount).unwrap_or(0)
    }

    /// Scoreboard rows `start..start + limit`, oldest first, at most 50 per call.
    pub fn solves(env: Env, start: u32, limit: u32) -> Vec<Solve> {
        let count = Self::solve_count(env.clone());
        Self::page(&env, Key::Solve, count, start, limit)
    }

    /// Levels `player` has cleared, in the order they cleared them.
    pub fn cleared(env: Env, player: Address) -> Vec<u32> {
        Self::levels_in(&env, &Key::Cleared(player))
    }

    pub fn patch_count(env: Env) -> u32 {
        env.storage().instance().get(&Key::PatchCount).unwrap_or(0)
    }

    /// Accepted patches `start..start + limit`, oldest first, at most 50 per call.
    pub fn patches(env: Env, start: u32, limit: u32) -> Vec<Patch> {
        let count = Self::patch_count(env.clone());
        Self::page(&env, Key::Patch, count, start, limit)
    }

    /// Levels `player` has patched, in the order they patched them.
    pub fn patched(env: Env, player: Address) -> Vec<u32> {
        Self::levels_in(&env, &Key::Patched(player))
    }
}

impl WargameJudge {
    /// Add a row to one of the two numbered lists and bump its counter.
    fn append(env: &Env, counter: Key, row: fn(u32) -> Key, value: &Val) {
        let index: u32 = env.storage().instance().get(&counter).unwrap_or(0);
        Self::keep(env, &row(index), value);
        env.storage().instance().set(&counter, &(index + 1));
        keep_instance_alive(env, RECORD_TTL);
    }

    /// Store a record and give it the scoreboard's lifetime.
    fn keep<V: IntoVal<Env, Val>>(env: &Env, key: &Key, value: &V) {
        let storage = env.storage().persistent();
        storage.set(key, value);
        storage.extend_ttl(key, RECORD_TTL - DAY_IN_LEDGERS, RECORD_TTL);
    }

    fn page<T>(env: &Env, row: fn(u32) -> Key, count: u32, start: u32, limit: u32) -> Vec<T>
    where
        T: IntoVal<Env, Val> + soroban_sdk::TryFromVal<Env, Val>,
    {
        let end = start.saturating_add(limit.min(PAGE_LIMIT)).min(count);
        let mut page = Vec::new(env);
        for index in start..end {
            if let Some(value) = env.storage().persistent().get(&row(index)) {
                page.push_back(value);
            }
        }
        page
    }

    fn levels_in(env: &Env, key: &Key) -> Vec<u32> {
        env.storage()
            .persistent()
            .get(key)
            .unwrap_or_else(|| Vec::new(env))
    }
}
