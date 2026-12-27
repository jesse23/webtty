# webtty shell integration for zsh: OSC 133 prompt marks (ADR 074). MIT, original to webtty.
#
# webtty starts zsh with ZDOTDIR set to this directory, so zsh reads this file as .zshenv.
# It puts the user's ZDOTDIR back, reads the user's .zshenv, and leaves .zprofile, .zshrc and
# .zlogin to zsh itself. The marks are set up by a `sched` event, which zsh runs after every
# startup file and the first round of precmd hooks, just before it prints the first prompt.

# First, so that nothing below can leave the user with the wrong directory.
if (( ${+WEBTTY_ZDOTDIR} )); then
  builtin export ZDOTDIR="$WEBTTY_ZDOTDIR"
  builtin unset WEBTTY_ZDOTDIR
else
  builtin unset ZDOTDIR
fi

# The functions are defined before the user's files run, so their aliases do not apply here.
# `emulate -LR zsh` gives each one zsh's default options and restores the user's on return.
# Variables are set only below it, or ALL_EXPORT would put them in the environment.

# Adds the hooks and succeeds, if the marks may be added: the hook arrays can change, no DEBUG
# or ZERR trap would run for webtty's functions, and neither the prompt, a hook nor a known
# integration already sends the marks.
__webtty_install() {
  builtin emulate -LR zsh
  [[ "${(t)precmd_functions} ${(t)preexec_functions}" == *readonly* ]] && return 1
  [[ "$(\builtin trap)" == *(DEBUG|ZERR|ERR)* ]] && return 1
  [[ "${PS1-}${PS2-}" == *']133;'* ]] && return 1
  # powerlevel10k's own switch, set by now. Its hooks name the marks even when it is off, so
  # the search below skips them.
  [[ ${_POWERLEVEL9K_TERM_SHELL_INTEGRATION-} == 1 ]] && return 1
  # ADR 058's snippet, then the integrations of Ghostty, kitty, WezTerm and iTerm2.
  local name
  for name in _webtty_precmd _ghostty_precmd _ksi_precmd __wezterm_semantic_precmd \
    iterm2_precmd; do
    (( ${+functions[$name]} )) && return 1
  done
  for name in precmd preexec ${precmd_functions-} ${preexec_functions-}; do
    [[ $name != _p9k_* && ${functions[$name]-} == *']133;'* ]] && return 1
  done
  precmd_functions+=(__webtty_precmd)
  preexec_functions+=(__webtty_preexec)
}

# Adds B (the command line starts) to the end of PS1. An exported PS1 is left alone, so the
# environment of the user's programs does not change, and so is one that ends in a lone `%`,
# which would join the `%{`; the other marks are enough without B.
__webtty_prompt_end() {
  [[ $PS1 == *']133;B'* || ${(t)PS1} == *(export|readonly)* ]] && return
  local percents=${PS1##*[^%]}
  (( ${#percents} % 2 )) || PS1+=$'%{\e]133;B\a%}'
}

# D (the last command's status), if a command ran since the last prompt, then A (prompt).
# Both hooks drop stderr so that `set -x` traces the user's commands only.
__webtty_precmd() {
  {
    builtin local ret=$? percent=0
    [[ -o prompt_percent ]] && percent=1
    builtin emulate -LR zsh
    (( ${__webtty_ran-0} )) && builtin printf '\e]133;D;%s\a' "$ret"
    __webtty_ran=0
    builtin printf '\e]133;A\a'
    (( percent )) && __webtty_prompt_end
    # A hook added since could rewrite PS1 after this one: go last again from the next prompt.
    if [[ ${precmd_functions[-1]-} != __webtty_precmd && ${(t)precmd_functions} != *readonly* ]]; then
      precmd_functions=("${(@)precmd_functions:#__webtty_precmd}" __webtty_precmd)
    fi
  } 2>/dev/null
  return 0
}

# C (the output starts).
__webtty_preexec() {
  {
    builtin emulate -LR zsh
    __webtty_ran=1
    builtin printf '\e]133;C\a'
  } 2>/dev/null
}

# The sched event. Every precmd hook has run for this prompt, so __webtty_precmd is called
# once by hand. Returns the status it was given, which the first prompt may show; not under
# ERR_EXIT, where that would end the shell.
__webtty_setup() {
  builtin local ret=$?
  if __webtty_install; then
    __webtty_precmd
  fi
  builtin unfunction __webtty_install __webtty_setup
  [[ -o err_exit ]] || return $ret
}

# One compound command, read whole before the user's file can define an alias.
{
  if [[ -r "${ZDOTDIR-$HOME}/.zshenv" ]]; then
    builtin source "${ZDOTDIR-$HOME}/.zshenv"
  fi
  if [[ -o interactive ]] && builtin zmodload zsh/sched 2>/dev/null; then
    builtin sched +0 __webtty_setup
  fi
}
