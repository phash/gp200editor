// nam-render <model.nam> <in.f32> <out.f32>
// Raw float32 little-endian mono at the model's sample rate.
#include <cstdio>
#include <cstring>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>

#include "nam_wrapper.h"

int main(int argc, char** argv)
{
  if (argc != 4)
  {
    std::fprintf(stderr, "usage: nam-render <model.nam> <in.f32> <out.f32>\n");
    return 1;
  }
  std::ifstream mf(argv[1], std::ios::binary);
  if (!mf)
  {
    std::fprintf(stderr, "cannot read %s\n", argv[1]);
    return 1;
  }
  std::string json((std::istreambuf_iterator<char>(mf)), std::istreambuf_iterator<char>());
  char err[512];
  NamModel* m = nam_load(json.data(), json.size(), err, sizeof err);
  if (!m)
  {
    std::fprintf(stderr, "%s\n", err);
    return std::strncmp(err, "unsupported sample rate", 23) == 0 ? 2 : 1;
  }
  std::ifstream inf(argv[2], std::ios::binary);
  if (!inf)
  {
    std::fprintf(stderr, "cannot read %s\n", argv[2]);
    nam_free(m);
    return 1;
  }
  std::vector<char> raw((std::istreambuf_iterator<char>(inf)), std::istreambuf_iterator<char>());
  std::vector<float> in(raw.size() / sizeof(float));
  if (!in.empty())
    std::memcpy(in.data(), raw.data(), in.size() * sizeof(float));
  std::vector<float> out(in.size());
  if (nam_prewarm(m) != 0)
  {
    std::fprintf(stderr, "prewarm failed\n");
    nam_free(m);
    return 1;
  }
  if (nam_process(m, in.data(), out.data(), static_cast<int>(in.size())) != 0)
  {
    std::fprintf(stderr, "process failed\n");
    nam_free(m);
    return 1;
  }
  std::ofstream of(argv[3], std::ios::binary);
  of.write(reinterpret_cast<const char*>(out.data()), static_cast<std::streamsize>(out.size() * sizeof(float)));
  nam_free(m);
  return of ? 0 : 1;
}
