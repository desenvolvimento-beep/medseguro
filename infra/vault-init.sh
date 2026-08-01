#!/bin/sh
set -eu

until vault status >/dev/null 2>&1; do
  sleep 1
done

if ! vault secrets list -format=json | grep -q '"transit/"'; then
  vault secrets enable transit >/dev/null
fi

if ! vault read "transit/keys/${VAULT_RECORD_KEY}" >/dev/null 2>&1; then
  vault write "transit/keys/${VAULT_RECORD_KEY}" derived=true type=aes256-gcm96 >/dev/null
fi

if ! vault read "transit/keys/${VAULT_MFA_KEY}" >/dev/null 2>&1; then
  vault write "transit/keys/${VAULT_MFA_KEY}" derived=true type=aes256-gcm96 >/dev/null
fi

cat >/tmp/medseguro-policy.hcl <<EOF
path "transit/encrypt/${VAULT_RECORD_KEY}" {
  capabilities = ["update"]
}
path "transit/decrypt/${VAULT_RECORD_KEY}" {
  capabilities = ["update"]
}
path "transit/encrypt/${VAULT_MFA_KEY}" {
  capabilities = ["update"]
}
path "transit/decrypt/${VAULT_MFA_KEY}" {
  capabilities = ["update"]
}
EOF

vault policy write medseguro-app /tmp/medseguro-policy.hcl >/dev/null
APP_TOKEN="$(vault token create -orphan -policy=medseguro-app -ttl=24h -field=token)"
umask 077
printf '%s' "$APP_TOKEN" >/vault/shared/app-token
chmod 0644 /vault/shared/app-token
echo "Vault Transit preparado para o MedSeguro."
