# webtty shell integration for bash: OSC 133 prompt marks (ADR 074). MIT, original to webtty.
#
# webtty starts an interactive, non-login bash with this file as --rcfile. It reads the
# user's ~/.bashrc, the one file --rcfile replaces, and then adds the marks. bash 4.3 and
# older (3.2 on macOS) have no PS0: without bash-preexec, C ends their prompt in place of B.

# The functions are defined before ~/.bashrc runs, so its aliases do not apply here. Bash reads
# $(…) again when it runs it, hence the backslashes there.

# Succeeds if the variable $1 may be changed: not read-only, and not exported, so that the
# environment of the user's programs stays as it was.
__webtty_free() {
  local flags
  flags=$(\builtin declare -p "$1" 2>/dev/null) || return 0
  flags=${flags#declare -}
  [[ ${flags%% *} != *[rx]* ]]
}

# Succeeds if the prompt, a hook or a known integration already sends the marks.
__webtty_marked() {
  local name names flags=$-
  [[ "${PS1-}${PS0-}${PROMPT_COMMAND[*]-}" == *']133;'* ]] && return 0
  # ADR 058's snippet, then the integrations of Ghostty, kitty, WezTerm and iTerm2.
  for name in _webtty_prompt __ghostty_precmd _ksi_prompt_command __wezterm_semantic_precmd \
    __iterm2_prompt_command; do
    builtin declare -F "$name" >/dev/null && return 0
  done
  # The functions PROMPT_COMMAND names, and bash-preexec's hooks: split into words, without
  # expanding a `*` in them.
  local IFS=$' \t\n;'
  builtin set -f
  names=(${PROMPT_COMMAND[*]-} ${precmd_functions[*]-} ${preexec_functions[*]-} :)
  [[ $flags == *f* ]] || builtin set +f
  for name in "${names[@]}"; do
    [[ $(\builtin declare -f -- "$name" 2>/dev/null) == *']133;'* ]] && return 0
  done
  return 1
}

# D (the status $1) after the first prompt, then A (prompt).
__webtty_prompt_marks() {
  if [[ $__webtty_prompted == 1 ]]; then
    builtin printf '\e]133;D;%s\a' "$1"
  else
    __webtty_prompted=1
  fi
  builtin printf '\e]133;A\a'
}

# First in PROMPT_COMMAND. Returns the status it was given, so the user's own entries see it
# in $?; not under `set -e`, where a failing return would end the shell. The caller passes
# "$_", which bash then sets again.
__webtty_prompt_start() {
  local ret=$?
  __webtty_prompt_marks "$ret"
  [[ $- == *e* ]] || return "$ret"
}

# Last in PROMPT_COMMAND, after a theme has rebuilt PS1: adds B (the command line starts) to
# PS1 and C (the output starts) to PS0. Where nothing can send C when a command runs, PS1 gets
# C and no B: the terminal then sees a prompt only until Enter, not while a program runs.
__webtty_prompt_end() {
  if [[ $__webtty_ps1 == 1 && ${PS1-} != *"]133;$__webtty_mark"* ]]; then
    PS1="${PS1-}\\[\\e]133;$__webtty_mark\\a\\]"
  fi
  if [[ $__webtty_ps0 == 1 && ${PS0-} != *']133;C'* ]]; then
    PS0="${PS0-}"'\e]133;C\a'
  fi
}

# bash-preexec's hooks, for a shell that has it.
__webtty_precmd() {
  __webtty_prompt_marks "$?"
  __webtty_prompt_end
}
__webtty_preexec() {
  builtin printf '\e]133;C\a'
}

# Adds the marks to PROMPT_COMMAND. Joined by newlines: an entry may end in `;` or a comment.
# Bash 5.1 and later run every entry of an array, older ones only the first.
__webtty_hook() {
  local last=0 index
  PROMPT_COMMAND=${PROMPT_COMMAND-} # set, for `set -u`
  if ((BASH_VERSINFO[0] * 100 + BASH_VERSINFO[1] >= 501)); then
    for index in "${!PROMPT_COMMAND[@]}"; do last=$index; done
  fi
  # Their stderr is dropped so that `set -x` traces the user's commands only.
  PROMPT_COMMAND='{ __webtty_prompt_start "$_"; } 2>/dev/null'"${PROMPT_COMMAND:+$'\n'$PROMPT_COMMAND}"
  PROMPT_COMMAND[last]+=$'\n{ __webtty_prompt_end; } 2>/dev/null'
}

# Cmd+K at a prompt sends ^L for the shell to redraw. In vi mode bash would type it into the
# command line, so ^L clears the screen there too, unless the user bound it.
__webtty_bind() {
  if [[ $(\builtin bind -m vi-insert -p 2>/dev/null) == *'"\C-l": self-insert'* ]]; then
    builtin bind -m vi-insert '"\C-l": clear-screen' 2>/dev/null
  fi
}

# Adds the marks unless something could notice: marks already there, a PROMPT_COMMAND that is
# exported or read-only, a DEBUG or ERR trap (it would run for webtty's functions too), or
# `set -a` (it would export webtty's variables). $1 is ~/.bashrc's last status, for the first
# prompt's $?, and $2 the traps, which a function cannot see.
__webtty_setup() {
  if [[ $- != *a* ]] && ! __webtty_marked; then
    __webtty_prompted=0 __webtty_ps1=0 __webtty_ps0=0 __webtty_mark=B
    if __webtty_free PS1; then __webtty_ps1=1; fi
    if ((BASH_VERSINFO[0] * 100 + BASH_VERSINFO[1] >= 404)) && __webtty_free PS0; then
      __webtty_ps0=1
    fi
    if builtin declare -F __bp_precmd_invoke_cmd >/dev/null; then
      # bash-preexec takes a command after its own in PROMPT_COMMAND for one the user typed.
      precmd_functions+=(__webtty_precmd)
      if [[ $__webtty_ps0 == 0 ]]; then preexec_functions+=(__webtty_preexec); fi
      __webtty_bind
    elif [[ -z $2 && $__webtty_ps0$__webtty_ps1 != 00 ]] && __webtty_free PROMPT_COMMAND; then
      if [[ $__webtty_ps0 == 0 ]]; then __webtty_mark=C; fi
      __webtty_hook
      __webtty_bind
    fi
  fi
  builtin unset -f __webtty_free __webtty_marked __webtty_hook __webtty_bind __webtty_setup
  [[ $- == *e* ]] || return "$1"
}

# One compound command, read whole before ~/.bashrc can define an alias. `!` keeps a failing
# last line of a ~/.bashrc that uses `set -e` from ending the shell, as bash itself does.
{
  if [[ -e ~/.bashrc ]]; then
    ! builtin source ~/.bashrc
    __webtty_setup "${PIPESTATUS[0]}" "$(\builtin trap -p DEBUG ERR)"
  else
    __webtty_setup 0 ""
  fi
}
