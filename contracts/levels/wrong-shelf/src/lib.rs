#![no_std]
//! Level 3: Wrong Shelf
//!
//! INTENTIONALLY VULNERABLE. A training target for the Soroban Wargame.
//! Do not copy this code into anything that holds value.
//!
//! A welcome faucet: every player gets 100 play units, once.
//! Goal: hold 200 or more.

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
        // Temporary storage is cheap, and it is only a yes/no flag...
        env.storage().temporary().set(&claimed, &true);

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

#[cfg(test)]
mod test;
