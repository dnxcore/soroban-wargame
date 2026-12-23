#![no_std]
//! Level 2: Wrong Signature
//!
//! INTENTIONALLY VULNERABLE. A training target for the Soroban Wargame.
//! Do not copy this code into anything that holds value.
//!
//! A tiny bank. The house holds 1,000 play units and you hold none.
//! Every transfer is signed. Goal: hold the house's 1,000 units yourself.

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, Address, Env,
};

const OPENING_BALANCE: i128 = 1_000;

#[contracttype]
enum Key {
    Player,
    House,
    Balance(Address),
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    BadAmount = 1,
}

#[contract]
pub struct WrongSignature;

#[contractimpl]
impl WrongSignature {
    pub fn __constructor(env: Env, player: Address, house: Address, _token: Address) {
        env.storage().instance().set(&Key::Player, &player);
        env.storage()
            .persistent()
            .set(&Key::Balance(house.clone()), &OPENING_BALANCE);
        env.storage().instance().set(&Key::House, &house);
    }

    /// Move `amount` from `from` to `to`.
    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
        to.require_auth();

        if amount <= 0 || amount > Self::balance(env.clone(), from.clone()) {
            panic_with_error!(&env, Error::BadAmount);
        }
        Self::add(&env, from, -amount);
        Self::add(&env, to, amount);
    }

    pub fn house(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&Key::House)
            .expect("set by the constructor")
    }

    pub fn balance(env: Env, who: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&Key::Balance(who))
            .unwrap_or(0)
    }

    /// The player who owns this instance holds everything the house had.
    pub fn is_solved(env: Env) -> bool {
        let player: Address = env
            .storage()
            .instance()
            .get(&Key::Player)
            .expect("set by the constructor");
        Self::balance(env, player) >= OPENING_BALANCE
    }
}

impl WrongSignature {
    fn add(env: &Env, who: Address, delta: i128) {
        let balance = Self::balance(env.clone(), who.clone()) + delta;
        env.storage().persistent().set(&Key::Balance(who), &balance);
    }
}

#[cfg(test)]
mod test;
