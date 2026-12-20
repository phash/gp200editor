#include "nam_wrapper.h"

#include <algorithm>
#include <cstdio>
#include <cstring>
#include <exception>
#include <stdexcept>
#include <memory>
#include <string>
#include <vector>

#include "json.hpp"

#include "NAM/dsp.h"
#include "NAM/get_dsp.h"

namespace
{
constexpr int kBlock = 1024;
constexpr double kDefaultRate = 48000.0;

void set_err(char* err, size_t errlen, const std::string& msg)
{
  if (err == nullptr || errlen == 0)
    return;
  const size_t n = std::min(errlen - 1, msg.size());
  std::memcpy(err, msg.data(), n);
  err[n] = '\0';
}
} // namespace

struct NamModel
{
  std::unique_ptr<nam::DSP> dsp;
  double sampleRate = kDefaultRate;
  std::vector<NAM_SAMPLE> in;
  std::vector<NAM_SAMPLE> out;
};

extern "C" NamModel* nam_load(const char* json, size_t len, char* err, size_t errlen)
{
  set_err(err, errlen, "");
  try
  {
    if (json == nullptr || len == 0)
      throw std::runtime_error("empty model buffer");
    nlohmann::json j = nlohmann::json::parse(json, json + len);
    nam::DspLoadOptions opts;
    opts.prewarm = false; // prewarm explicitly via nam_prewarm
    auto dsp = nam::get_dsp(j, opts);
    if (!dsp)
      throw std::runtime_error("model could not be created");
    auto m = std::make_unique<NamModel>();
    double rate = nam::get_sample_rate_from_nam_file(j);
    m->sampleRate = rate > 0.0 ? rate : kDefaultRate;
    if (m->sampleRate != 44100.0 && m->sampleRate != 48000.0 && m->sampleRate != 96000.0)
    {
      char buf[64];
      std::snprintf(buf, sizeof buf, "unsupported sample rate %g", m->sampleRate);
      throw std::runtime_error(buf);
    }
    dsp->SetPrewarmOnReset(false);
    dsp->Reset(m->sampleRate, kBlock);
    m->dsp = std::move(dsp);
    m->in.assign(kBlock, 0.0);
    m->out.assign(kBlock, 0.0);
    return m.release();
  }
  catch (const std::exception& e)
  {
    set_err(err, errlen, e.what()[0] ? e.what() : "unknown error");
  }
  catch (...)
  {
    set_err(err, errlen, "unknown error");
  }
  return nullptr;
}

extern "C" double nam_sample_rate(const NamModel* m)
{
  return m ? m->sampleRate : kDefaultRate;
}

extern "C" int nam_prewarm(NamModel* m)
{
  if (!m || !m->dsp)
    return 1;
  try
  {
    m->dsp->prewarm();
  }
  catch (...)
  {
    return 2;
  }
  return 0;
}

extern "C" int nam_process(NamModel* m, const float* in, float* out, int n)
{
  if (!m || !m->dsp || n < 0 || (n > 0 && (!in || !out)))
    return 1;
  try
  {
    // Loop on the remaining count and advance pointers: `pos += kBlock` would
    // overflow (UB) for n close to INT_MAX.
    for (int left = n; left > 0;)
    {
      const int c = std::min(kBlock, left);
      for (int i = 0; i < c; i++)
        m->in[i] = static_cast<NAM_SAMPLE>(in[i]);
      NAM_SAMPLE* ip = m->in.data();
      NAM_SAMPLE* op = m->out.data();
      m->dsp->process(&ip, &op, c);
      for (int i = 0; i < c; i++)
        out[i] = static_cast<float>(m->out[i]);
      in += c;
      out += c;
      left -= c;
    }
  }
  catch (...)
  {
    return 2;
  }
  return 0;
}

extern "C" void nam_free(NamModel* m)
{
  delete m;
}
