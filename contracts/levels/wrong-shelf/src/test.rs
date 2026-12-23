use super::*;
use soroban_sdk::testutils::{Address as _, Ledger as _};

/// Testnet's minimum lifetime for a temporary entry, measured 2026-12-22.
const MIN_TEMP_TTL: u32 = 720;

fn setup() -> (Env, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();
    let player = Address::generate(&env);
    let house = Address::generate(&env);
    (env, player, house)
}

/// The bug: the flag is written to one storage type and read from another.
#[test]
fn the_grant_can_be_claimed_twice() {
    let (env, player, house) = setup();
    let id = env.register(WrongShelf, (&player, &house, &house));
    let faucet = WrongShelfClient::new(&env, &id);

    faucet.claim(&player);
    assert!(!faucet.is_solved());
    faucet.claim(&player);

    assert_eq!(faucet.balance(&player), 200);
    assert!(faucet.is_solved());
}

#[test]
fn other_claimers_cannot_solve_the_owners_level() {
    let (env, player, house) = setup();
    let id = env.register(WrongShelf, (&player, &house, &house));
    let faucet = WrongShelfClient::new(&env, &id);

    let stranger = Address::generate(&env);
    faucet.claim(&stranger);
    faucet.claim(&stranger);

    assert!(!faucet.is_solved());
}

/// The obvious one-word fix: read the flag from temporary storage too.
#[contract]
struct NaiveFix;

#[contractimpl]
impl NaiveFix {
    pub fn claim(env: Env, who: Address) -> bool {
        who.require_auth();
        if env.storage().temporary().has(&who) {
            return false;
        }
        env.storage().temporary().set(&who, &true);
        true
    }
}

/// Second lesson: temporary entries are deleted when their lifetime ends, so a
/// "once ever" flag there only means "once per hour or so". Use persistent.
#[test]
fn reading_temporary_storage_is_still_not_a_fix() {
    let (env, player, _) = setup();
    env.ledger().with_mut(|ledger| {
        ledger.min_temp_entry_ttl = MIN_TEMP_TTL;
        ledger.min_persistent_entry_ttl = 100 * MIN_TEMP_TTL;
    });
    let id = env.register(NaiveFix, ());
    let faucet = NaiveFixClient::new(&env, &id);

    assert!(faucet.claim(&player));
    assert!(!faucet.claim(&player));

    env.ledger()
        .with_mut(|ledger| ledger.sequence_number += MIN_TEMP_TTL);
    assert!(faucet.claim(&player), "the flag lapsed");
}
