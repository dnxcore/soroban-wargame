#![no_std]
//! Reference fix for Level 5: Half Signed. SPOILER: do not ignore a failed transfer.
//! The judge's examiner accepts this contract.

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, token::TokenClient,
    Address, Env,
};

const CAP: i128 = 1_000;

#[contracttype]
enum Key {
    Player,
    Token,
    Credit(Address),
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    BadAmount = 1,
}

#[contract]
pub struct HalfSigned;

#[contractimpl]
impl HalfSigned {
    pub fn __constructor(env: Env, player: Address, _house: Address, token: Address) {
        env.storage().instance().set(&Key::Player, &player);
        env.storage().instance().set(&Key::Token, &token);
    }

    /// Pay `amount` into the box.
    pub fn deposit(env: Env, from: Address, amount: i128) {
        from.require_auth();
        let credit = Self::credit(env.clone(), from.clone());
        if amount <= 0 || amount > CAP - credit {
            panic_with_error!(&env, Error::BadAmount);
        }
        // The fix: a failed transfer aborts the deposit.
        TokenClient::new(&env, &Self::token(env.clone())).transfer(
            &from,
            env.current_contract_address(),
            &amount,
        );
        env.storage()
            .persistent()
            .set(&Key::Credit(from), &(credit + amount));
    }

    /// Take back up to what you are credited with.
    pub fn withdraw(env: Env, from: Address, amount: i128) {
        from.require_auth();
        let credit = Self::credit(env.clone(), from.clone());
        if amount <= 0 || amount > credit {
            panic_with_error!(&env, Error::BadAmount);
        }
        env.storage()
            .persistent()
            .set(&Key::Credit(from.clone()), &(credit - amount));
        TokenClient::new(&env, &Self::token(env.clone())).transfer(
            &env.current_contract_address(),
            &from,
            &amount,
        );
    }

    pub fn credit(env: Env, who: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&Key::Credit(who))
            .unwrap_or(0)
    }

    pub fn token(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&Key::Token)
            .expect("set by the constructor")
    }

    /// The box owes the player the full cap and does not hold that much.
    pub fn is_solved(env: Env) -> bool {
        let player: Address = env
            .storage()
            .instance()
            .get(&Key::Player)
            .expect("set by the constructor");
        let held = TokenClient::new(&env, &Self::token(env.clone()))
            .balance(&env.current_contract_address());
        let owed = Self::credit(env, player);
        owed >= CAP && held < owed
    }
}
