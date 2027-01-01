/* What Blood's library does not offer yet: a descriptor that tells of ended children, child
 * processes whose pipes can be polled, and two facts about this process. POSIX only. */
#ifndef _GNU_SOURCE
#define _GNU_SOURCE
#endif
#if defined(__APPLE__) && !defined(_DARWIN_C_SOURCE)
#define _DARWIN_C_SOURCE
#endif
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#ifdef __GLIBC__
#include <malloc.h>
#endif
#include <pwd.h>
#include <signal.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/select.h>
#include <sys/time.h>
#include <sys/wait.h>
#include <unistd.h>

static int child_pipe[2] = {-1, -1};

static int set_flags(int fd, int nonblock) {
  if (fcntl(fd, F_SETFD, FD_CLOEXEC) < 0) return -1;
  return nonblock ? fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK) : 0;
}

/* A pipe whose ends are above 2, so that giving a child its 0, 1 and 2 cannot overwrite them. */
static int open_pipe(int ends[2]) {
  if (pipe(ends) < 0) return -1;
  for (int i = 0; i < 2; i++) {
    if (ends[i] > 2) continue;
    int moved = fcntl(ends[i], F_DUPFD, 3);
    if (moved < 0) return -1;
    close(ends[i]);
    ends[i] = moved;
  }
  return 0;
}

/* Keeps every open file but 0, 1 and 2 from the programs started from now on. The one that
 * started us may have left some open, and a server would hold on to them for its whole life. */
void wt_keep_files(void) {
  DIR *dir = opendir("/dev/fd");
  if (!dir) {
    struct rlimit lim;
    int top = getrlimit(RLIMIT_NOFILE, &lim) < 0 || lim.rlim_cur > 65536 ? 65536 : (int)lim.rlim_cur;
    for (int fd = 3; fd < top; fd++) (void)fcntl(fd, F_SETFD, FD_CLOEXEC);
    return;
  }
  for (struct dirent *e; (e = readdir(dir));) {
    int fd = atoi(e->d_name);
    if (fd > 2) (void)fcntl(fd, F_SETFD, FD_CLOEXEC);
  }
  closedir(dir);
}

/* Lets glibc give freed memory back to the system. Blood has it keep up to 64 MB, in a heap that
 * the buffers of tabs and sessions leave full of holes. To be called after Blood's own setting. Like
 * Blood, it leaves alone what the user has set. */
void wt_return_memory(void) {
#ifdef __GLIBC__
  if (getenv("MALLOC_MMAP_THRESHOLD_") || getenv("MALLOC_TRIM_THRESHOLD_") || getenv("GLIBC_TUNABLES")) return;
  (void)mallopt(M_MMAP_THRESHOLD, 128 * 1024);
  (void)mallopt(M_TRIM_THRESHOLD, 256 * 1024);
#endif
}

static void on_child(int sig) {
  (void)sig;
  int saved = errno;
  ssize_t n = write(child_pipe[1], "c", 1); /* a full pipe already tells enough */
  (void)n;
  errno = saved;
}

/* A descriptor that is readable once a child has ended, or -1. */
int32_t wt_child_events(void) {
  if (child_pipe[0] >= 0) return child_pipe[0];
  if (pipe(child_pipe) < 0) return -1;
  if (set_flags(child_pipe[0], 1) < 0 || set_flags(child_pipe[1], 1) < 0) return -1;
  struct sigaction act;
  memset(&act, 0, sizeof act);
  act.sa_handler = on_child;
  act.sa_flags = SA_RESTART | SA_NOCLDSTOP;
  sigemptyset(&act.sa_mask);
  return sigaction(SIGCHLD, &act, NULL) < 0 ? -1 : child_pipe[0];
}

/* Empties that descriptor. */
void wt_child_events_clear(void) {
  char buf[256];
  while (read(child_pipe[0], buf, sizeof buf) > 0) {
  }
}

/* The soft limit of open files, raised as far as the system allows. */
uint64_t wt_raise_open_files(void) {
  struct rlimit lim;
  if (getrlimit(RLIMIT_NOFILE, &lim) < 0) return 0;
  rlim_t want = lim.rlim_max;
#ifdef OPEN_MAX
  if (want == RLIM_INFINITY || want > OPEN_MAX) want = OPEN_MAX;
#else
  if (want == RLIM_INFINITY || want > 1048576) want = 1048576;
#endif
  if (want > lim.rlim_cur) {
    lim.rlim_cur = want;
    (void)setrlimit(RLIMIT_NOFILE, &lim);
  }
  return getrlimit(RLIMIT_NOFILE, &lim) < 0 ? 0 : (uint64_t)lim.rlim_cur;
}

/* The home directory of this user from the user database; returns its length, 0 if unknown. */
uint64_t wt_home(uint8_t *dst, size_t cap) {
  const struct passwd *pw = getpwuid(getuid());
  size_t n = pw && pw->pw_dir ? strlen(pw->pw_dir) : 0;
  if (n == 0 || n > cap) return 0;
  memcpy(dst, pw->pw_dir, n);
  return n;
}

/* ---- Child processes */

enum { MODE_PIPES = 0, MODE_DETACHED = 1, MODE_INHERIT = 2 };

/* Replaces the process, looking the program up in the PATH of its own environment. Only
 * async-signal-safe calls. Returns the error. */
static int exec_in(char **argv, char **envp, char **script) {
  const char *name = argv[0];
  const char *path = "/usr/bin:/bin";
  for (char **e = envp; *e; e++) {
    if (strncmp(*e, "PATH=", 5) == 0) path = *e + 5;
  }
  if (strchr(name, '/')) path = "";
  int found = ENOENT;
  size_t len = strlen(name);
  if (len == 0) return ENOENT;
  for (const char *p = path;;) {
    const char *end = strchr(p, ':');
    size_t dir = end ? (size_t)(end - p) : strlen(p);
    char full[PATH_MAX];
    if (dir + len + 2 <= sizeof full) {
      memcpy(full, p, dir);
      if (dir) full[dir++] = '/';
      memcpy(full + dir, name, len + 1);
      execve(full, argv, envp);
      if (errno == ENOEXEC) { /* a script without #!, as execvp runs it */
        script[1] = full;
        execve("/bin/sh", script, envp);
      }
      if (errno == EACCES) found = EACCES;
      else if (errno != ENOENT && errno != ENOTDIR) return errno;
    }
    if (!end) return found;
    p = end + 1;
  }
}

static void child_main(const char *cwd, const char *log, char **argv, char **envp, char **script,
                       int mode, int pipes[3][2], int err_fd) {
  sigset_t none;
  sigemptyset(&none);
  for (int s = 1; s < 32; s++) signal(s, SIG_DFL);
  sigprocmask(SIG_SETMASK, &none, NULL);
  int fail = 0;
  if (mode == MODE_PIPES) {
    if (dup2(pipes[0][0], 0) < 0 || dup2(pipes[1][1], 1) < 0 || dup2(pipes[2][1], 2) < 0) fail = errno;
  } else if (mode == MODE_DETACHED) {
    setsid();
    int in = open("/dev/null", O_RDWR);
    int out = log[0] ? open(log, O_WRONLY | O_CREAT | O_APPEND, 0644) : in;
    if (in < 0 || out < 0 || dup2(in, 0) < 0 || dup2(out, 1) < 0 || dup2(out, 2) < 0) fail = errno;
    if (in > 2) close(in);
    if (out > 2 && out != in) close(out);
  }
  if (!fail && cwd[0] && chdir(cwd) < 0) fail = errno;
  if (!fail) fail = exec_in(argv, envp, script);
  ssize_t n = write(err_fd, &fail, sizeof fail);
  (void)n;
  _exit(127);
}

/* Starts a program. `blob` holds NUL-ended strings: the directory, the log file, `argc`
 * arguments, then `envc` NAME=value pairs. In MODE_PIPES `fds` gets this side of stdin, stdout
 * and stderr, non-blocking. Returns the process id, or the error as a negative number. */
int64_t wt_spawn(const uint8_t *blob, size_t size, uint32_t argc, uint32_t envc, int32_t mode,
                 int32_t *fds, size_t nfds) {
  if (size == 0 || blob[size - 1] != 0 || argc == 0 || nfds < 3) return -EINVAL;
  size_t want = (size_t)argc + envc + 2, have = 0;
  char **all = calloc(want + 2, sizeof *all);         /* cwd, log, argv, NULL, envp, NULL */
  char **script = calloc((size_t)argc + 2, sizeof *script); /* sh, the script, its arguments */
  if (!all || !script) {
    free(all);
    free(script);
    return -ENOMEM;
  }
  char **argv = all + 2, **envp = argv + argc + 1;
  for (size_t at = 0; at < size && have < want; have++) {
    char *s = (char *)(uintptr_t)(blob + at);
    all[have < 2 + (size_t)argc ? have : have + 1] = s;
    at += strlen(s) + 1;
  }
  script[0] = "sh";
  for (uint32_t i = 1; i < argc; i++) script[i + 1] = argv[i];

  int pipes[3][2] = {{-1, -1}, {-1, -1}, {-1, -1}}, err[2] = {-1, -1};
  int64_t result = 0;
  if (have < want) result = -EINVAL;
  if (!result && open_pipe(err) < 0) result = -errno;
  for (int i = 0; !result && mode == MODE_PIPES && i < 3; i++) {
    if (open_pipe(pipes[i]) < 0) result = -errno;
  }
  if (!result && (set_flags(err[0], 0) < 0 || set_flags(err[1], 0) < 0)) result = -errno;
  for (int i = 0; !result && mode == MODE_PIPES && i < 3; i++) {
    int ours = i == 0 ? 1 : 0;
    if (set_flags(pipes[i][ours], 1) < 0 || set_flags(pipes[i][!ours], 0) < 0) result = -errno;
  }
  pid_t pid = -1;
  if (!result) {
    /* No signal handler may run in the child before its handlers are reset. */
    sigset_t every, old;
    sigfillset(&every);
    sigprocmask(SIG_SETMASK, &every, &old);
    pid = fork();
    if (pid == 0) child_main(all[0], all[1], argv, envp, script, mode, pipes, err[1]);
    if (pid < 0) result = -errno;
    sigprocmask(SIG_SETMASK, &old, NULL);
  }
  if (err[1] >= 0) close(err[1]);
  if (!result) {
    int code = 0;
    ssize_t n;
    while ((n = read(err[0], &code, sizeof code)) < 0 && errno == EINTR) {
    }
    if (n == (ssize_t)sizeof code) {
      while (waitpid(pid, NULL, 0) < 0 && errno == EINTR) {
      }
      result = -(int64_t)(code ? code : EIO);
    } else {
      result = pid;
    }
  }
  if (err[0] >= 0) close(err[0]);
  for (int i = 0; i < 3; i++) {
    int ours = i == 0 ? 1 : 0;
    if (pipes[i][!ours] >= 0) close(pipes[i][!ours]);
    if (result > 0) fds[i] = pipes[i][ours];
    else if (pipes[i][ours] >= 0) close(pipes[i][ours]);
  }
  free(all);
  free(script);
  return result;
}

/* How the child `pid` ended: its exit code, 256 plus the signal, or -1 while it runs. Waits for
 * the end if `block` is set. */
int32_t wt_wait(int64_t pid, int32_t block) {
  int status = 0;
  pid_t got;
  while ((got = waitpid((pid_t)pid, &status, block ? 0 : WNOHANG)) < 0 && errno == EINTR) {
  }
  if (got == 0) return -1;
  if (got < 0) return 256; /* not ours any more */
  return WIFEXITED(status) ? WEXITSTATUS(status) : 256 + (WIFSIGNALED(status) ? WTERMSIG(status) : 0);
}

/* Reads or writes once: the count, 0 at the end, -1 when it would block, -2 for an error. */
int64_t wt_read(int32_t fd, uint8_t *dst, size_t n) {
  ssize_t got;
  while ((got = read(fd, dst, n)) < 0 && errno == EINTR) {
  }
  return got >= 0 ? got : errno == EAGAIN || errno == EWOULDBLOCK ? -1 : -2;
}

int64_t wt_write(int32_t fd, const uint8_t *src, size_t n) {
  ssize_t put;
  while ((put = write(fd, src, n)) < 0 && errno == EINTR) {
  }
  return put >= 0 ? put : errno == EAGAIN || errno == EWOULDBLOCK ? -1 : -2;
}

void wt_close(int32_t fd) { close(fd); }

/* The name of an error, as Node prints it. */
uint64_t wt_error_name(int32_t code, uint8_t *dst, size_t cap) {
  const char *s = code == ENOENT    ? "ENOENT"
                  : code == EACCES  ? "EACCES"
                  : code == ENOTDIR ? "ENOTDIR"
                  : code == E2BIG   ? "E2BIG"
                  : code == EAGAIN  ? "EAGAIN"
                  : code == ENOMEM  ? "ENOMEM"
                  : code == EMFILE  ? "EMFILE"
                  : code == ENFILE  ? "ENFILE"
                  : code == ENOEXEC ? "ENOEXEC"
                  : code == ELOOP   ? "ELOOP"
                                    : "EIO";
  size_t n = strlen(s);
  if (n > cap) return 0;
  memcpy(dst, s, n);
  return n;
}

/* Waits for input on `fd`: 1 when there is some, 0 after `ms` milliseconds, or -1. */
int32_t wt_wait_input(int32_t fd, int32_t ms) {
  fd_set set;
  FD_ZERO(&set);
  FD_SET(fd, &set);
  struct timeval t = {ms / 1000, (ms % 1000) * 1000};
  int n = select(fd + 1, &set, NULL, NULL, &t);
  return n < 0 ? (errno == EINTR ? 0 : -1) : n;
}
