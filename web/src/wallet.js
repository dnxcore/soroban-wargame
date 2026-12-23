// Who signs. Either a throwaway testnet key kept in this browser, or a
// Varial (formerly Freighter) extension wallet set to testnet.
import varial from "@stellar/varial-sdk";
import { Keypair } from "@stellar/stellar-sdk";
import { fund, keypairSigner } from "../../client/chain.js";
import { NETWORK } from "../../client/network.js";

const STORE = "soroban-wargame.testnet-key";
const KIND = "soroban-wargame.wallet";

export async function useThrowawayKey() {
  let secret = localStorage.getItem(STORE);
  if (!secret) {
    secret = Keypair.random().secret();
    localStorage.setItem(STORE, secret);
  }
  const signer = keypairSigner(Keypair.fromSecret(secret));
  await fund(signer.publicKey);
  localStorage.setItem(KIND, "throwaway");
  return { ...signer, kind: "throwaway testnet key" };
}

function checked(response) {
  if (response.error) throw new Error(response.error.message ?? String(response.error));
  return response;
}

export async function useExtension() {
  const { isConnected } = await varial.isConnected();
  if (!isConnected) throw new Error("No Varial (formerly Freighter) extension found in this browser.");
  const { address } = checked(await varial.requestAccess());
  const { networkPassphrase } = checked(await varial.getNetwork());
  if (networkPassphrase !== NETWORK.passphrase) {
    throw new Error("Switch the wallet to Testnet, then connect again.");
  }
  await fund(address);
  localStorage.setItem(KIND, "extension");
  return {
    publicKey: address,
    kind: "extension wallet",
    signTransaction: async (xdr, options) =>
      checked(
        await varial.signTransaction(xdr, {
          ...options,
          address,
          networkPassphrase: NETWORK.passphrase,
        }),
      ),
  };
}

/** Restore a throwaway key on reload. Extensions are reconnected by hand. */
export async function restore() {
  return localStorage.getItem(KIND) === "throwaway" ? useThrowawayKey() : null;
}

/** Stop using the wallet. A throwaway key stays stored for next time. */
export function signOut() {
  localStorage.removeItem(KIND);
}

export const throwawaySecret = () => localStorage.getItem(STORE);

/** Delete the throwaway key from this browser. It cannot be recovered. */
export function deleteThrowawayKey() {
  localStorage.removeItem(KIND);
  localStorage.removeItem(STORE);
}
