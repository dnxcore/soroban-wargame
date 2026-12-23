#![no_std]
//! A stand-in for an honest user during an examination. The level under test
//! sees it as a normal account: calls it makes carry its own authorization. It
//! obeys only the examiner that deployed it.

use soroban_sdk::{
    auth::InvokerContractAuthEntry, contract, contractimpl, contracttype, Address, Env, Symbol,
    Val, Vec,
};

#[contracttype]
enum Key {
    Boss,
}

#[contract]
pub struct Puppet;

#[contractimpl]
impl Puppet {
    pub fn __constructor(env: Env, boss: Address) {
        env.storage().instance().set(&Key::Boss, &boss);
    }

    /// Call `func` on `target`. `auths` lists the calls `target` will make on
    /// this puppet's behalf, such as moving its tokens.
    pub fn act(
        env: Env,
        target: Address,
        func: Symbol,
        args: Vec<Val>,
        auths: Vec<InvokerContractAuthEntry>,
    ) -> Val {
        let boss: Address = env
            .storage()
            .instance()
            .get(&Key::Boss)
            .expect("set by the constructor");
        boss.require_auth();
        env.authorize_as_current_contract(auths);
        env.invoke_contract(&target, &func, args)
    }
}
