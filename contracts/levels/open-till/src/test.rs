use super::*;
use soroban_sdk::testutils::Address as _;

fn setup() -> (Env, OpenTillClient<'static>, Address, Address) {
    let env = Env::default();
    let player = Address::generate(&env);
    let house = Address::generate(&env);
    let id = env.register(OpenTill, (&player, &house, &house));
    let client = OpenTillClient::new(&env, &id);
    (env, client, player, house)
}

#[test]
fn starts_unsolved() {
    let (_, till, _, house) = setup();
    assert_eq!(till.till(), 1_000);
    assert_eq!(till.owner(), house);
    assert!(!till.is_solved());
}

/// The bug: nobody has authorized anything, yet the owner-only call succeeds.
#[test]
fn anyone_can_name_the_owner_and_withdraw() {
    let (env, till, player, house) = setup();

    till.withdraw(&house, &player, &1_000);

    assert!(env.auths().is_empty());
    assert_eq!(till.balance(&player), 1_000);
    assert!(till.is_solved());
}

#[test]
fn a_wrong_owner_argument_is_rejected() {
    let (_, till, player, _) = setup();
    assert_eq!(
        till.try_withdraw(&player, &player, &1),
        Err(Ok(Error::NotOwner.into()))
    );
}

#[test]
fn amounts_outside_the_till_are_rejected() {
    let (_, till, player, house) = setup();
    for amount in [-1, 0, 1_001] {
        assert_eq!(
            till.try_withdraw(&house, &player, &amount),
            Err(Ok(Error::BadAmount.into()))
        );
    }
}

#[test]
fn a_stranger_draining_the_till_solves_nothing() {
    let (env, till, _, house) = setup();
    till.withdraw(&house, &Address::generate(&env), &1_000);
    assert!(!till.is_solved());
}
