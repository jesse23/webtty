/* The client's files inside the binary. Blood has no embed of its own, so C23 #embed does it.
 * scripts/build-native.ts copies them from dist/ to assets/. */
#include <stddef.h>
#include <stdint.h>
#include <string.h>

#define FILE_DATA(name) static const unsigned char name[]
FILE_DATA(client_html) = {
#embed "assets/client.html"
};
FILE_DATA(client_css) = {
#embed "assets/client.css"
};
FILE_DATA(client_js) = {
#embed "assets/client-browser.js"
};
FILE_DATA(vt_wasm) = {
#embed "assets/blood-vt.wasm"
};
FILE_DATA(licenses) = {
#embed "assets/THIRD_PARTY_LICENSES"
};
FILE_DATA(bash_marks) = {
#embed "assets/webtty.bash"
};
FILE_DATA(zsh_marks) = {
#embed "assets/zshenv"
};
/* Marked, so that one can tell a program's version without running it
 * (scripts/npm-packages/folders.ts). */
#define MARK "webtty-version="
FILE_DATA(version) = {
#embed "assets/version" prefix('w', 'e', 'b', 't', 't', 'y', '-', 'v', 'e', 'r', 's', 'i', 'o', 'n', '=', ) suffix(, 0)
};

FILE_DATA(own_license) = {
#embed "assets/LICENSE"
};
FILE_DATA(program_licenses) = {
#embed "LICENSES.txt"
};

#define ENTRY(a) {a, sizeof a}
static const struct {
  const unsigned char *data;
  size_t size;
} files[] = {ENTRY(client_html), ENTRY(client_css), ENTRY(client_js),  ENTRY(vt_wasm),
             ENTRY(licenses),    ENTRY(bash_marks), ENTRY(zsh_marks),
             {version + sizeof MARK - 1, sizeof version - sizeof MARK},
             ENTRY(own_license), ENTRY(program_licenses)};
#define COUNT (sizeof files / sizeof files[0])

uint64_t wt_asset_len(uint32_t i) { return i < COUNT ? files[i].size : 0; }

uint64_t wt_asset_copy(uint32_t i, uint8_t *dst, size_t n) {
  if (i >= COUNT || n != files[i].size) return 0;
  memcpy(dst, files[i].data, n);
  return n;
}
