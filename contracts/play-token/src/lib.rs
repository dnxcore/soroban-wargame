#![no_std]
//! Worthless tokens the examiner mints so that an examination of level 5 has
//! something to deposit. One instance per examination.

use soroban_sdk::{contract, contractimpl, contracttype, Address, Env};

#[contracttype]
enum Key {
    Admin,
    Balance(Address),
}

#[contract]
pub struct PlayToken;

#[contractimpl]
impl PlayToken {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&Key::Admin, &admin);
    }

    pub fn mint(env: Env, to: Address, amount: i128) {
        let admin: Address = env
            .storage()
            .instance()
            .get(&Key::Admin)
            .expect("set by the constructor");
        admin.require_auth();
        Self::add(&env, to, amount);
    }

    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
        from.require_auth();
        assert!(amount >= 0 && amount <= Self::balance(env.clone(), from.clone()));
        Self::add(&env, from, -amount);
        Self::add(&env, to, amount);
    }

    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage()
            .temporary()
            .get(&Key::Balance(id))
            .unwrap_or(0)
    }
}

impl PlayToken {
    /// Temporary storage: these balances only need to outlive one transaction.
    fn add(env: &Env, who: Address, delta: i128) {
        let balance = Self::balance(env.clone(), who.clone()) + delta;
        env.storage().temporary().set(&Key::Balance(who), &balance);
    }
}
