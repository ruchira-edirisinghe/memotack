# Memotack security

## Report a problem

Please report a security problem privately, not in a public issue:

- on GitHub, open the Security tab of the memotack repository and choose **Report a vulnerability**, or
- write to ruchira.ed@proton.me.

Say what you did, what happened, and which version you used. Fixes are made for the latest version only.

## How your data is protected

- **Pairing:** a code has 8 characters, works for 5 minutes and stops after 5 wrong tries. The code itself is never sent (SPAKE2). It proves that both devices are yours before they exchange keys.
- **Same Wi-Fi:** every connection is encrypted and only paired devices are accepted (Noise protocol with Curve25519, ChaCha20-Poly1305 and BLAKE2s).
- **Your server:** changes and files are encrypted before they leave the device (XChaCha20-Poly1305). The server never gets the key.
- **Removing a device:** the server is emptied and your other devices get a new key. The removed device cannot read anything new.
- **Backups:** the whole file is encrypted with your password, in the open age format.
- **Saved backup password:** kept with Android Keystore on the phone and in Windows Credential Manager on the PC.
- **Cloudflare key:** used once to create the server and never saved.
- **Phone backups:** Android's own cloud backup, and the direct copy to a new phone, are switched off for Memotack.

## What it does not protect against

- **Someone using your unlocked device.** Tasks are not encrypted a second time on the device itself. Use a screen lock, and device encryption on Windows.
- **Copies on a removed device.** Tasks that were already on it stay there.
- **A forgotten backup password.** It cannot be recovered.

The app has not been checked by an independent security company.
