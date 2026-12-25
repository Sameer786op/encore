import { ACCOUNT_NAMES, type AccountService } from "@shared/types";
import { toast } from "@/ui/toast";

/** opens the service's own sign-in page and waits for the person there; true once the account is connected */
export async function connectAccount(service: AccountService): Promise<boolean> {
  const connected = await window.encore.accounts.connect(service);
  if (connected) toast(`${ACCOUNT_NAMES[service]} is connected. Your playlists are on their way.`);
  return connected;
}
