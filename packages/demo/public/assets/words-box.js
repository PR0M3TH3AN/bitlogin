/**
 * The box on My account that says BitLogin showed somebody their 12 words. Only an account BitLogin keeps ever had any:
 * a guest, or a key held by an extension or a remote signer, didn't. Hidden until `read` has found such an account.
 */
export const wordsBox = (box, read) => {
  let turn = 0;
  const look = async () => {
    const mine = ++turn;
    box.hidden = true;
    const account = await read().catch(() => null);
    if (mine === turn) box.hidden = !account;
  };
  /** They signed out: hidden at once, whatever a look still under way finds. */
  look.away = () => {
    turn++;
    box.hidden = true;
  };
  return look;
};
