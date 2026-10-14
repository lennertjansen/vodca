#ifndef VODCA_CSTRETCH_H
#define VODCA_CSTRETCH_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct cstretch cstretch;

/// Mono time stretcher, float samples. Pitch preserved.
cstretch *cstretch_create(int sample_rate);
void cstretch_destroy(cstretch *s);
void cstretch_reset(cstretch *s);
/// Input/output latency in samples.
int cstretch_input_latency(cstretch *s);
int cstretch_output_latency(cstretch *s);
/// Consumes input_frames samples and produces output_frames samples. output_frames = input_frames / rate.
void cstretch_process(cstretch *s, const float *input, int input_frames, float *output, int output_frames);
/// Drains the stream: produces output_frames, feeding silence at `rate` past the end of the input.
void cstretch_flush(cstretch *s, float *output, int output_frames, float rate);

#ifdef __cplusplus
}
#endif

#endif
