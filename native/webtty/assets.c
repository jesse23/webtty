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
#embed "assets/ghostty-vt-small.wasm"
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
FILE_DATA(version) = {
#embed "assets/version"
};

FILE_DATA(own_license) = {
#embed "assets/LICENSE"
};
FILE_DATA(program_licenses) = {
#embed "LICENSES.txt"
};
FILE_DATA(blood_js) = {
#embed "assets/client-blood.js"
};
FILE_DATA(blood_wasm) = {
#embed "assets/blood-vt.wasm"
};

#define ENTRY(a) {a, sizeof a}
static const struct {
  const unsigned char *data;
  size_t size;
} files[] = {ENTRY(client_html), ENTRY(client_css), ENTRY(client_js),  ENTRY(vt_wasm),
             ENTRY(licenses),    ENTRY(bash_marks), ENTRY(zsh_marks), ENTRY(version),
             ENTRY(own_license), ENTRY(program_licenses), ENTRY(blood_js), ENTRY(blood_wasm)};
#define COUNT (sizeof files / sizeof files[0])

uint64_t wt_asset_len(uint32_t i) { return i < COUNT ? files[i].size : 0; }

uint64_t wt_asset_copy(uint32_t i, uint8_t *dst, size_t n) {
  if (i >= COUNT || n != files[i].size) return 0;
  memcpy(dst, files[i].data, n);
  return n;
}
