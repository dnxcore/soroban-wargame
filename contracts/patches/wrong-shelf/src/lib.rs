#![no_std]
//! Reference fix for Level 3: Wrong Shelf. SPOILER: keep the flag in persistent storage.
//! The judge's examiner accepts this contract.

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, Address, Env,
};

const POOL: i128 = 1_000;
const GRANT: i128 = 100;

#[contracttype]
enum Key {
    Player,
    Pool,
    Claimed(Address),
    Balance(Address),
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    AlreadyClaimed = 1,
    PoolEmpty = 2,
}

#[contract]
pub struct WrongShelf;

#[contractimpl]
impl WrongShelf {
    pub fn __constructor(env: Env, player: Address, _house: Address, _token: Address) {
        env.storage().instance().set(&Key::Player, &player);
        env.storage().instance().set(&Key::Pool, &POOL);
    }

    /// Claim the one-time welcome grant.
    pub fn claim(env: Env, who: Address) {
        who.require_auth();

        let claimed = Key::Claimed(who.clone());
        if env.storage().persistent().has(&claimed) {
            panic_with_error!(&env, Error::AlreadyClaimed);
        }
        // The fix: write the flag where it is read, and where it never lapses.
        env.storage().persistent().set(&claimed, &true);

        let pool = Self::pool(env.clone());
        if pool < GRANT {
            panic_with_error!(&env, Error::PoolEmpty);
        }
        let balance = Self::balance(env.clone(), who.clone());
        env.storage().instance().set(&Key::Pool, &(pool - GRANT));
        env.storage()
            .persistent()
            .set(&Key::Balance(who), &(balance + GRANT));
    }

    pub fn pool(env: Env) -> i128 {
        env.storage().instance().get(&Key::Pool).unwrap_or(0)
    }

    pub fn balance(env: Env, who: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&Key::Balance(who))
            .unwrap_or(0)
    }

    pub fn is_solved(env: Env) -> bool {
        let player: Address = env
            .storage()
            .instance()
            .get(&Key::Player)
            .expect("set by the constructor");
        Self::balance(env, player) >= 2 * GRANT
    }
}
