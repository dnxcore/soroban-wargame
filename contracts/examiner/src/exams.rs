//! One exam per level. Each attacks first, checks that nothing moved, and only
//! then checks that honest users still get what the level promises. Checks look
//! at balances, not at whether a call failed, so a patch may refuse an attack
//! or simply ignore it.

use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    vec, Address, BytesN, ContractExecutable, Env, Error, IntoVal, Symbol, TryFromVal, Val, Vec,
};
use wargame_common::Verdict;

use crate::WargameExaminer;

type Outcome<T = ()> = Result<T, Verdict>;

/// The actors of one examination.
pub struct Lab<'a> {
    env: &'a Env,
    number: u64,
    /// The attacker: this contract.
    me: Address,
    /// The level's "house" and an ordinary user. Both are puppets.
    house: Address,
    user: Address,
}

fn works(condition: bool) -> Outcome {
    condition.then_some(()).ok_or(Verdict::BreaksFeature)
}

fn holds(condition: bool) -> Outcome {
    condition.then_some(()).ok_or(Verdict::StillExploitable)
}

impl<'a> Lab<'a> {
    pub fn new(env: &'a Env, number: u64) -> Self {
        let me = WargameExaminer::me(env);
        let code = WargameExaminer::puppet_code(env);
        let puppet = |role: u8| {
            env.deployer()
                .with_current_contract(salt(env, number, role))
                .deploy_contract(ContractExecutable::Wasm(code.clone()), (me.clone(),))
        };
        Lab {
            env,
            number,
            house: puppet(1),
            user: puppet(2),
            me,
        }
    }

    pub fn run(&self, level: u32, code: BytesN<32>) -> Outcome {
        match level {
            1 => self.open_till(self.deploy(code, &self.house)),
            2 => self.wrong_signature(self.deploy(code, &self.house)),
            3 => self.wrong_shelf(self.deploy(code, &self.house)),
            4 => self.squatter(self.deploy(code, &self.house)),
            5 => {
                let token = self
                    .env
                    .deployer()
                    .with_current_contract(salt(self.env, self.number, 3))
                    .deploy_contract(
                        ContractExecutable::Wasm(WargameExaminer::token_code(self.env)),
                        (self.me.clone(),),
                    );
                self.half_signed(self.deploy(code, &token), token)
            }
            _ => Err(Verdict::BreaksFeature),
        }
    }

    /// The patched contract, constructed exactly as the factory would.
    fn deploy(&self, code: BytesN<32>, token: &Address) -> Address {
        self.env
            .deployer()
            .with_current_contract(salt(self.env, self.number, 0))
            .deploy_contract(
                ContractExecutable::Wasm(code),
                (self.user.clone(), self.house.clone(), token.clone()),
            )
    }

    fn open_till(&self, till: Address) -> Outcome {
        let env = self.env;
        let (me, house, user) = (&self.me, &self.house, &self.user);

        // Attack: name the house as owner, or yourself, and pay yourself or
        // somebody else. Without the house's signature nothing may move.
        for owner in [house, me] {
            for to in [me, user] {
                self.attack(
                    &till,
                    "withdraw",
                    vec![env, owner.to_val(), to.to_val(), self.int(1_000)],
                );
            }
        }
        holds(self.read::<i128>(&till, "till", vec![env])? == 1_000)?;

        // The owner can still pay people.
        self.honest(
            house,
            &till,
            "withdraw",
            vec![env, house.to_val(), user.to_val(), self.int(400)],
        )?;
        works(self.read::<i128>(&till, "till", vec![env])? == 600)?;
        works(self.balance(&till, user)? == 400)
    }

    fn wrong_signature(&self, bank: Address) -> Outcome {
        let env = self.env;
        let (me, house, user) = (&self.me, &self.house, &self.user);
        let transfer = |from: &Address, to: &Address, amount: i128| {
            vec![env, from.to_val(), to.to_val(), self.int(amount)]
        };
        works(self.balance(&bank, house)? == 1_000)?;

        // Attack: take the house's money, or "send" it a negative amount.
        self.attack(&bank, "transfer", transfer(house, me, 1_000));
        self.attack(&bank, "transfer", transfer(house, user, 1_000));
        self.attack(&bank, "transfer", transfer(me, house, -1_000));
        holds(self.balance(&bank, house)? == 1_000)?;
        holds(self.balance(&bank, me)? == 0)?;

        // Holders can still send their own money.
        self.honest(house, &bank, "transfer", transfer(house, user, 300))?;
        self.honest(user, &bank, "transfer", transfer(user, me, 100))?;
        works(self.balance(&bank, house)? == 700)?;
        works(self.balance(&bank, user)? == 200)?;
        works(self.balance(&bank, me)? == 100)?;

        // And the attack still fails once there are several holders.
        self.attack(&bank, "transfer", transfer(user, me, 200));
        holds(self.balance(&bank, user)? == 200)
    }

    fn wrong_shelf(&self, faucet: Address) -> Outcome {
        let env = self.env;
        let (me, house, user) = (&self.me, &self.house, &self.user);
        let claim = |who: &Address| vec![env, who.to_val()];

        // Attack: claim twice.
        self.attack(&faucet, "claim", claim(me));
        self.attack(&faucet, "claim", claim(me));
        holds(self.balance(&faucet, me)? <= 100)?;

        // Everyone still gets their one grant.
        for who in [user, house] {
            self.honest(who, &faucet, "claim", claim(who))?;
            works(self.balance(&faucet, who)? == 100)?;
        }
        works(self.balance(&faucet, me)? == 100 || self.balance(&faucet, me)? == 0)
    }

    fn squatter(&self, vaults: Address) -> Outcome {
        let env = self.env;
        let (me, house, user) = (&self.me, &self.house, &self.user);
        let open = |owner: &Address, name: &BytesN<32>| vec![env, owner.to_val(), name.to_val()];
        let prize: BytesN<32> = self.read(&vaults, "prize_name", vec![env])?;
        let house_vault: Address = self.read(&vaults, "vault_address", open(house, &prize))?;

        // Attack: open the house's name first and collect.
        self.attack(&vaults, "open", open(me, &prize));
        self.attack(&vaults, "collect", vec![env, house_vault.to_val()]);
        holds(self.balance(&vaults, me)? == 0)?;

        // The house still gets its prize, at the address announced in advance.
        let opened: Address = self.honest_read(house, &vaults, "open", open(house, &prize))?;
        works(opened == house_vault)?;
        self.honest(house, &vaults, "collect", vec![env, house_vault.to_val()])?;
        works(self.balance(&vaults, house)? == 1_000)?;

        // Anyone can still open a vault whose address they could predict.
        let name = BytesN::from_array(env, &[7; 32]);
        let expected: Address = self.read(&vaults, "vault_address", open(user, &name))?;
        let mine: Address = self.honest_read(user, &vaults, "open", open(user, &name))?;
        works(mine == expected && self.read::<Address>(&mine, "owner", vec![env])? == *user)
    }

    fn half_signed(&self, vault: Address, token: Address) -> Outcome {
        let env = self.env;
        let (me, user) = (&self.me, &self.user);
        let with = |who: &Address, amount: i128| vec![env, who.to_val(), self.int(amount)];
        let held = |who: &Address| self.read::<i128>(&token, "balance", vec![env, who.to_val()]);
        self.attack(&token, "mint", vec![env, user.to_val(), self.int(1_000)]);

        // Attack: authorize the deposit but not the transfer inside it.
        self.attack(&vault, "deposit", with(me, 1_000));
        holds(self.read::<i128>(&vault, "credit", vec![env, me.to_val()])? == 0)?;

        // An honest depositor, who does authorize the transfer, still can.
        let transfer = InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: token.clone(),
                fn_name: Symbol::new(env, "transfer"),
                args: vec![env, user.to_val(), vault.to_val(), self.int(600)],
            },
            sub_invocations: vec![env],
        });
        self.act(
            user,
            &vault,
            "deposit",
            with(user, 600),
            vec![env, transfer],
        )?;
        works(self.read::<i128>(&vault, "credit", vec![env, user.to_val()])? == 600)?;
        works(held(&vault)? == 600 && held(user)? == 400)?;

        // Nobody else can take it out.
        self.attack(&vault, "withdraw", with(user, 600));
        holds(held(&vault)? == 600)?;

        self.honest(user, &vault, "withdraw", with(user, 600))?;
        works(held(&user.clone())? == 1_000)?;
        works(self.read::<i128>(&vault, "credit", vec![env, user.to_val()])? == 0)
    }

    fn int(&self, value: i128) -> Val {
        value.into_val(self.env)
    }

    /// A call made by the attacker. Whether it fails is not the point: the
    /// caller checks what changed.
    fn attack(&self, target: &Address, func: &str, args: Vec<Val>) {
        let func = Symbol::new(self.env, func);
        let _ = self
            .env
            .try_invoke_contract::<Val, Error>(target, &func, args);
    }

    /// Call a view function; a patch without it has broken something.
    fn read<T: TryFromVal<Env, Val>>(
        &self,
        target: &Address,
        func: &str,
        args: Vec<Val>,
    ) -> Outcome<T> {
        let func = Symbol::new(self.env, func);
        match self
            .env
            .try_invoke_contract::<Val, Error>(target, &func, args)
        {
            Ok(Ok(value)) => T::try_from_val(self.env, &value).map_err(|_| Verdict::BreaksFeature),
            _ => Err(Verdict::BreaksFeature),
        }
    }

    fn balance(&self, target: &Address, who: &Address) -> Outcome<i128> {
        self.read(target, "balance", vec![self.env, who.to_val()])
    }

    /// A call an honest user makes through their puppet. It must succeed.
    fn act(
        &self,
        actor: &Address,
        target: &Address,
        func: &str,
        args: Vec<Val>,
        auths: Vec<InvokerContractAuthEntry>,
    ) -> Outcome<Val> {
        let env = self.env;
        let call: Vec<Val> = vec![
            env,
            target.to_val(),
            Symbol::new(env, func).to_val(),
            args.into_val(env),
            auths.into_val(env),
        ];
        self.read(actor, "act", call)
    }

    fn honest(&self, actor: &Address, target: &Address, func: &str, args: Vec<Val>) -> Outcome {
        self.act(actor, target, func, args, vec![self.env])
            .map(|_| ())
    }

    fn honest_read<T: TryFromVal<Env, Val>>(
        &self,
        actor: &Address,
        target: &Address,
        func: &str,
        args: Vec<Val>,
    ) -> Outcome<T> {
        let value = self.act(actor, target, func, args, vec![self.env])?;
        T::try_from_val(self.env, &value).map_err(|_| Verdict::BreaksFeature)
    }
}

/// A distinct deploy salt for each actor of each examination.
fn salt(env: &Env, number: u64, role: u8) -> BytesN<32> {
    let mut bytes = [0u8; 32];
    bytes[0] = role;
    bytes[24..].copy_from_slice(&number.to_be_bytes());
    BytesN::from_array(env, &bytes)
}
