import { findAccountById, publicAccount } from "./accounts";
import { getOrCreateDeviceId, readUserId } from "./session";

export async function getIdentity() {
  const device = await getOrCreateDeviceId();
  const userId = await readUserId();
  const account = userId ? await findAccountById(userId) : null;
  return {
    device,
    user: account ? publicAccount(account) : null,
    subjectId: account?.id ?? device.id,
  };
}
