#!/usr/bin/env bash
# Puts the job that copies the plugins' packages to AtomGit on the maintainer's server, or its newer version, and runs it
# once (docs/design/plugins/install.md#镜像): mirror.sh <ssh host> [token]. With `token`, and the first time, asks for the
# AtomGit token, which goes to the server over ssh into a file of root's, nowhere else. The key the index is signed with is
# made on the server the first time and never leaves it; NextTodo's servers have its public half.
set -euo pipefail

host=${1:?用法：deploy/mirror.sh <服务器> [token]}
cd "$(dirname "$0")/mirror"
if [[ ${2-} == token ]] || ! ssh -n "$host" test -s /etc/nexttodo-mirror/token; then
  read -rsp "AtomGit 的访问令牌（输入时不显示）：" token
  echo
  # shellcheck disable=SC2016 # expanded on the server
  ssh "$host" 'umask 077; mkdir -p /etc/nexttodo-mirror; cat > /etc/nexttodo-mirror/token' <<<"$token"
fi
public=$(ssh -n "$host" 'umask 077; cd /etc/nexttodo-mirror; [ -s key ] || openssl genpkey -algorithm ed25519 -out key
  { printf "Ednt-index"; openssl pkey -in key -pubout -outform DER | tail -c 32; } | base64')
if ! grep -qF "\"$public\"" ../../crates/server/src/github.rs; then
  echo "这台服务器上签名的公钥是 ${public}，和 crates/server/src/github.rs 里的 INDEX_KEY 不一样：改成它，发布以后才认得新的索引" >&2
  exit 1
fi
ssh "$host" mkdir -p /opt/nexttodo-mirror
scp -q mirror.py "$host:/opt/nexttodo-mirror/mirror.py"
scp -q nexttodo-mirror.service nexttodo-mirror.timer "$host:/etc/systemd/system/"
echo "已放到 ${host}，先跑一次（第一次要几分钟）"
ssh "$host" 'systemctl daemon-reload && systemctl enable --quiet --now nexttodo-mirror.timer
  systemctl start nexttodo-mirror.service; code=$?
  journalctl --no-pager -q -o cat _SYSTEMD_INVOCATION_ID="$(systemctl show -p InvocationID --value nexttodo-mirror.service)"
  systemctl list-timers --no-pager nexttodo-mirror.timer | head -2; exit $code'
