// Everything the scripts and the play page say about the levels.
export const LEVELS = [
  {
    id: 1,
    slug: "open-till",
    name: "Open Till",
    difficulty: "starter",
    bug: "Missing require_auth",
    goal: "The house keeps 1,000 play units in the till and only the owner may withdraw. Get all of it into your own balance.",
    hint: "In Soroban there is no msg.sender. An Address argument is just a value until something makes it sign.",
    lesson:
      "Comparing an argument with the stored owner proves nothing: anyone can pass the owner's address. Call require_auth() on the owner before acting for them.",
    // [label, function, arguments] shown above the call forms.
    watch: (me) => [
      ["owner", "owner"],
      ["till", "till"],
      ["your balance", "balance", { who: me }],
    ],
  },
  {
    id: 2,
    slug: "wrong-signature",
    name: "Wrong Signature",
    difficulty: "starter",
    bug: "require_auth on the wrong address",
    goal: "A tiny bank: the house holds 1,000 play units, you hold none, and every transfer is signed. Get all 1,000 into your own balance.",
    hint: "A signature is required, yes. Ask whose.",
    lesson:
      "require_auth must be called on the party who loses something. Here the recipient signs, so anyone can sign themselves money out of any account. The fix is from.require_auth().",
    watch: (me) => [
      ["house", "house"],
      ["your balance", "balance", { who: me }],
    ],
  },
  {
    id: 3,
    slug: "wrong-shelf",
    name: "Wrong Shelf",
    difficulty: "easy",
    bug: "Storage-type mistake",
    goal: "A welcome faucet gives every player 100 play units, once. Get to 200 or more.",
    hint: "Instance, persistent and temporary storage are three separate maps. Follow the claimed flag.",
    lesson:
      "The flag is written to temporary storage and checked in persistent storage, so the check never sees it. Reading temporary storage is still not a fix: the entry is deleted when its lifetime ends (about an hour at testnet's minimum). A once-ever flag belongs in persistent storage.",
    watch: (me) => [
      ["pool", "pool"],
      ["your balance", "balance", { who: me }],
    ],
    examCaveat:
      "The exam runs in one transaction, so it cannot wait for a temporary entry to lapse: a fix that reads temporary storage passes on-chain although it is still wrong. A unit test in the repository shows the lapse.",
  },
  {
    id: 4,
    slug: "squatter",
    name: "Vault Squatter",
    difficulty: "harder",
    bug: "Deploy salt not bound to the owner",
    goal: "Anyone can open a vault, and a vault's address is known before it exists. The house has set 1,000 play units aside for the vault it will open under its prize name. Get them.",
    hint: "A deployed contract's address comes from the deploying contract and a 32-byte salt. What goes into this salt, and what does not?",
    lesson:
      "with_current_contract(salt) derives the address from this contract and the salt only; the caller is not part of it. If money or trust is attached to a predicted address, hash the owner into the salt.",
    watch: (me) => [
      ["prize_name", "prize_name"],
      ["your balance", "balance", { who: me }],
    ],
  },
  {
    id: 5,
    slug: "half-signed",
    name: "Half Signed",
    difficulty: "harder",
    bug: "Ignored try_transfer and the authorization tree",
    goal: "A deposit box for testnet XLM that credits up to 1,000 stroops per account. Be owed 1,000 stroops the box never received.",
    hint: "Your signature covers a tree of calls, and you choose how much of the tree to sign. What does the box do when an inner call is refused?",
    lesson:
      "try_transfer turns a failed transfer into an ordinary value, and a caller can make it fail on purpose by not authorizing it. Use transfer, or act on the result of try_transfer.",
    watch: (me) => [
      ["token", "token"],
      ["your credit", "credit", { who: me }],
    ],
    // Also show how much of that token the instance really holds.
    holdsToken: true,
  },
].map((level) => {
  const crate = level.slug.replaceAll("-", "_");
  return {
    ...level,
    crate: `level_${crate}`,
    patchCrate: `patch_${crate}`,
    source: `contracts/levels/${level.slug}/src/lib.rs`,
  };
});

export const levelById = (id) => LEVELS.find((level) => level.id === Number(id));
