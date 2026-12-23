#![no_std]
//! Tests a patched level on-chain. For each examination it deploys the player's
//! code, has honest users (puppets) use every feature, and attacks it itself.
//!
//! The examiner is the attacker. A call it makes carries its own
//! authorization and nobody else's, which is exactly what an outsider has.
//! Anyone may call `examine`; simulating it is a free dry run of a patch.

mod exams;

use soroban_sdk::{contract, contractimpl, contracttype, Address, BytesN, Env};
use wargame_common::{keep_instance_alive, Verdict, RECORD_TTL};

#[contracttype]
enum Key {
    Puppet,
    PlayToken,
    Examined,
}

#[contract]
pub struct WargameExaminer;

#[contractimpl]
impl WargameExaminer {
    pub fn __constructor(env: Env, puppet: BytesN<32>, play_token: BytesN<32>) {
        env.storage().instance().set(&Key::Puppet, &puppet);
        env.storage().instance().set(&Key::PlayToken, &play_token);
    }

    /// Deploy `wasm_hash` as a fresh copy of `level` and put it to the test.
    pub fn examine(env: Env, level: u32, wasm_hash: BytesN<32>) -> Verdict {
        let number: u64 = env.storage().instance().get(&Key::Examined).unwrap_or(0);
        env.storage().instance().set(&Key::Examined, &(number + 1));
        keep_instance_alive(&env, RECORD_TTL);

        let lab = exams::Lab::new(&env, number);
        match lab.run(level, wasm_hash) {
            Ok(()) => Verdict::Passed,
            Err(verdict) => verdict,
        }
    }
}

impl WargameExaminer {
    pub(crate) fn puppet_code(env: &Env) -> BytesN<32> {
        env.storage()
            .instance()
            .get(&Key::Puppet)
            .expect("set by the constructor")
    }

    pub(crate) fn token_code(env: &Env) -> BytesN<32> {
        env.storage()
            .instance()
            .get(&Key::PlayToken)
            .expect("set by the constructor")
    }

    pub(crate) fn me(env: &Env) -> Address {
        env.current_contract_address()
    }
}
