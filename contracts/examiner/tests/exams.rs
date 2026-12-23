//! The examiner against real WASM: every vulnerable level, every reference fix
//! and a "fix" that simply locks everything. Nothing is mocked: no signatures
//! are faked, so the examiner has only the powers it has on-chain.
//! Run `stellar contract build` first (`npm test` does both).

use soroban_sdk::{Bytes, BytesN, Env};
use wargame_common::Verdict;
use wargame_examiner::{WargameExaminer, WargameExaminerClient};

const LEVELS: [&str; 5] = [
    "open_till",
    "wrong_signature",
    "wrong_shelf",
    "squatter",
    "half_signed",
];

fn upload(env: &Env, name: &str) -> BytesN<32> {
    let path = format!(
        "{}/../../target/wasm32v1-none/release/{name}.wasm",
        env!("CARGO_MANIFEST_DIR")
    );
    let wasm = std::fs::read(&path)
        .unwrap_or_else(|e| panic!("{path}: {e}. Run `stellar contract build` first."));
    env.deployer()
        .upload_contract_wasm(Bytes::from_slice(env, &wasm))
}

fn verdicts(prefix: &str) -> Vec<Verdict> {
    LEVELS
        .iter()
        .zip(1..)
        .map(|(name, level)| {
            // A fresh host per exam keeps each one within a single call's budget.
            let env = Env::default();
            let id = env.register(
                WargameExaminer,
                (
                    upload(&env, "wargame_puppet"),
                    upload(&env, "wargame_play_token"),
                ),
            );
            let wasm = if prefix == "patch_locked" {
                upload(&env, prefix)
            } else {
                upload(&env, &format!("{prefix}_{name}"))
            };
            WargameExaminerClient::new(&env, &id).examine(&level, &wasm)
        })
        .collect()
}

#[test]
fn every_vulnerable_level_fails_the_exam_because_the_attack_works() {
    assert_eq!(verdicts("level"), [Verdict::StillExploitable; 5]);
}

#[test]
fn every_reference_fix_passes() {
    assert_eq!(verdicts("patch"), [Verdict::Passed; 5]);
}

#[test]
fn locking_everything_is_not_a_fix() {
    assert_eq!(verdicts("patch_locked"), [Verdict::BreaksFeature; 5]);
}

#[test]
fn restricting_the_payee_is_not_the_same_as_asking_the_owner() {
    let env = Env::default();
    let id = env.register(
        WargameExaminer,
        (
            upload(&env, "wargame_puppet"),
            upload(&env, "wargame_play_token"),
        ),
    );
    let wasm = upload(&env, "patch_payee_only");
    assert_eq!(
        WargameExaminerClient::new(&env, &id).examine(&1, &wasm),
        Verdict::StillExploitable
    );
}
