#![no_std]
//! A tempting wrong fix for level 1: only ever pay the instance's own player,
//! and still ask nobody to sign. Not a solution: the examiner must reject it,
//! and the tests check that it does.

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, Address, Env,
};

const OPENING_TILL: i128 = 1_000;

#[contracttype]
enum Key {
    Player,
    Owner,
    Till,
    Balance(Address),
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NotOwner = 1,
    BadAmount = 2,
}

#[contract]
pub struct OpenTill;

#[contractimpl]
impl OpenTill {
    pub fn __constructor(env: Env, player: Address, house: Address, _token: Address) {
        env.storage().instance().set(&Key::Player, &player);
        env.storage().instance().set(&Key::Owner, &house);
        env.storage().instance().set(&Key::Till, &OPENING_TILL);
    }

    /// Owner-only: pay `amount` out of the till to `to`.
    pub fn withdraw(env: Env, owner: Address, to: Address, amount: i128) {
        if owner != Self::owner(env.clone()) {
            panic_with_error!(&env, Error::NotOwner);
        }
        let player: Address = env
            .storage()
            .instance()
            .get(&Key::Player)
            .expect("set by the constructor");
        assert!(to == player);
        let till = Self::till(env.clone());
        if amount <= 0 || amount > till {
            panic_with_error!(&env, Error::BadAmount);
        }
        let balance = Self::balance(env.clone(), to.clone());
        env.storage().instance().set(&Key::Till, &(till - amount));
        env.storage()
            .persistent()
            .set(&Key::Balance(to), &(balance + amount));
    }

    pub fn owner(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&Key::Owner)
            .expect("set by the constructor")
    }

    pub fn till(env: Env) -> i128 {
        env.storage().instance().get(&Key::Till).unwrap_or(0)
    }

    pub fn balance(env: Env, who: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&Key::Balance(who))
            .unwrap_or(0)
    }

    /// The player who owns this instance holds the whole till.
    pub fn is_solved(env: Env) -> bool {
        let player: Address = env
            .storage()
            .instance()
            .get(&Key::Player)
            .expect("set by the constructor");
        Self::balance(env, player) >= OPENING_TILL
    }
}
