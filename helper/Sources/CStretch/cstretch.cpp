#include "cstretch.h"
// The vendored Signalsmith header narrows a size_t to int in flush(); harmless for our block sizes.
// Silence that one warning for the vendored code only, so our own C++ keeps it.
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wshorten-64-to-32"
#include "vendor/signalsmith-stretch.h"
#pragma clang diagnostic pop
#include <vector>

struct cstretch {
    signalsmith::stretch::SignalsmithStretch<float> stretch;
};

extern "C" {

cstretch *cstretch_create(int sample_rate) {
    auto *s = new cstretch();
    s->stretch.presetDefault(1, (float)sample_rate);
    return s;
}

void cstretch_destroy(cstretch *s) { delete s; }

void cstretch_reset(cstretch *s) { s->stretch.reset(); }

int cstretch_input_latency(cstretch *s) { return s->stretch.inputLatency(); }
int cstretch_output_latency(cstretch *s) { return s->stretch.outputLatency(); }

void cstretch_process(cstretch *s, const float *input, int input_frames, float *output, int output_frames) {
    const float *in[1] = {input};
    float *out[1] = {output};
    s->stretch.process(in, input_frames, out, output_frames);
}

void cstretch_flush(cstretch *s, float *output, int output_frames, float rate) {
    float *out[1] = {output};
    s->stretch.flush(out, output_frames, rate);
}

}
