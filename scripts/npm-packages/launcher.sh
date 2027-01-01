#!/bin/sh
# Starts the webtty program for this system, from the package that npm or Bun installed with
# this one (ADR 082). Its variables start with wt_, as the program gets the environment.

wt_self=$0
case $wt_self in */*) ;; *) wt_self=./$wt_self ;; esac
while [ -L "$wt_self" ]; do
  wt_link=$(readlink "$wt_self")
  case $wt_link in
    /*) wt_self=$wt_link ;;
    *) wt_self=${wt_self%/*}/$wt_link ;;
  esac
done
wt_home=$(unset CDPATH && cd -P "${wt_self%/*}/.." && pwd -P)

wt_fail() {
  printf '%s\n' "$@" >&2
  exit 1
}

wt_system=$(uname -srm)
case ${wt_system##* } in
  arm64 | aarch64) wt_cpu=arm64 ;;
  x86_64 | amd64) wt_cpu=x64 ;;
  *) wt_cpu= ;;
esac
case $wt_system in
  Darwin*) wt_os=darwin ;;
  Linux*) wt_os=linux ;;
  *) wt_cpu= ;;
esac
if [ -z "$wt_cpu" ]; then
  wt_fail "webtty: version 3 runs on macOS and Linux, on arm64 and x64, and not on ${wt_system%% *} ${wt_system##* }." \
    'Version 2 may, with Node: npx webtty@2'
fi

wt_other=
if [ $wt_os = darwin ]; then
  wt_release=${wt_system#* }
  # Darwin 24 is macOS 15
  if [ "${wt_release%%.*}" -lt 24 ]; then
    wt_fail 'webtty: version 3 needs macOS 15 or later.' 'Version 2 runs on older ones, with Node: npx webtty@2'
  fi
  # An Intel Node on an arm64 Mac installs the program for Intel, and all it starts says x86_64
  if [ $wt_cpu = x64 ] && [ "$(/usr/sbin/sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; then wt_cpu=arm64; fi
  if [ $wt_cpu = arm64 ]; then wt_other=x64; fi
fi

# Looks where Node would: in this package, beside it, and in every folder above
wt_find() {
  wt_dir=$wt_home
  while :; do
    wt_program=$wt_dir/node_modules/SYSTEM_PACKAGE$1/webtty
    if [ -x "$wt_program" ]; then return 0; fi
    if [ -z "$wt_dir" ]; then return 1; fi
    wt_dir=${wt_dir%/*}
  done
}

if wt_find "$wt_os-$wt_cpu"; then exec "$wt_program" "$@"; fi
if [ -n "$wt_other" ] && wt_find "$wt_os-$wt_other"; then
  if /usr/bin/arch -x86_64 /usr/bin/true 2>/dev/null; then exec "$wt_program" "$@"; fi
  wt_fail 'webtty: only the program for Intel is installed, and this Mac has no Rosetta to run it.' \
    'Install webtty again with a Node or Bun for Apple silicon.'
fi
wt_fail "webtty: its program for this system, the package SYSTEM_PACKAGE$wt_os-$wt_cpu, is not installed." \
  'Install webtty again with optional packages, in npm with --include=optional, and not by copying node_modules.'
