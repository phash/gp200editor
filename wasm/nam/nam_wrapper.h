// C ABI around NeuralAmpModelerCore. Portable C++20 (the core needs C++20), no OS APIs,
// so the same file compiles natively and with Emscripten.
#ifndef NAM_WRAPPER_H
#define NAM_WRAPPER_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct NamModel NamModel;

/* Load a .nam model from a JSON buffer (no filesystem needed).
 * Rejects sample rates outside {44100, 48000, 96000} ("unsupported sample rate <x>").
 * Returns NULL on failure and writes a NUL-terminated message into err. */
NamModel* nam_load(const char* json, size_t len, char* err, size_t errlen);

/* Sample rate the model was trained at; 48000 if the file does not say. */
double nam_sample_rate(const NamModel* m);

/* Settle initial conditions (expensive; call outside the render loop). */
int nam_prewarm(NamModel* m); /* 0 ok, 1 bad handle, 2 exception */

/* Mono float processing. Blocks of at most 1024 frames are used internally.
 * Returns 0 on success, non-zero on error (n < 0 or exception). */
int nam_process(NamModel* m, const float* in, float* out, int n);

void nam_free(NamModel* m);

#ifdef __cplusplus
}
#endif
#endif
