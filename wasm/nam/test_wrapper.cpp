// Usage: test_wrapper <testdata-dir> <nam-render-binary> <scratch-dir>
#include <sys/wait.h>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <random>
#include <sstream>
#include <string>
#include <vector>

#include "json.hpp"

#include "nam_wrapper.h"

namespace fs = std::filesystem;
static int failures = 0;
#define CHECK(c, msg) do { if (!(c)) { std::cerr << "FAIL: " << msg << "\n"; failures++; } } while (0)

static std::string slurp(const fs::path& p)
{
  std::ifstream f(p, std::ios::binary);
  std::stringstream ss;
  ss << f.rdbuf();
  return ss.str();
}

int main(int argc, char** argv)
{
  if (argc != 4) { std::cerr << "usage\n"; return 64; }
  const fs::path dir = argv[1], cli = argv[2], scratch = argv[3];
  fs::create_directories(scratch);
  char err[256];
  int models = 0;
  for (auto& e : fs::directory_iterator(dir))
  {
    if (e.path().extension() != ".nam") continue;
    models++;
    const std::string name = e.path().filename().string();
    const std::string js = slurp(e.path());
    NamModel* m = nam_load(js.data(), js.size(), err, sizeof err);
    CHECK(m != nullptr, name << " loads: " << err);
    if (!m) continue;
    const double sr = nam_sample_rate(m);
    CHECK(sr == 44100 || sr == 48000 || sr == 96000, name << " rate " << sr);
    CHECK(nam_prewarm(m) == 0, name << " prewarm");
    std::mt19937 rng(12345);
    std::uniform_real_distribution<float> d(-0.3f, 0.3f);
    std::vector<float> in(48000), out(48000, 0.f);
    for (auto& x : in) x = d(rng);
    CHECK(nam_process(m, in.data(), out.data(), (int)in.size()) == 0, name << " process");
    bool finite = true;
    for (float x : out) if (!std::isfinite(x)) finite = false;
    CHECK(finite, name << " output finite");
    for (int n : {0, 1500})
    {
      std::vector<float> i2(n + 1, 0.1f), o2(n + 1, 0.f);
      CHECK(nam_process(m, i2.data(), o2.data(), n) == 0, name << " process n=" << n);
      bool f2 = true;
      for (float x : o2) if (!std::isfinite(x)) f2 = false;
      CHECK(f2, name << " finite n=" << n);
    }
    nam_free(m);
  }
  CHECK(models >= 4, "found at least 4 test models, got " << models);

  // missing sample_rate -> 48000
  {
    auto j = nlohmann::json::parse(slurp(dir / "wavenet.nam"));
    j.erase("sample_rate");
    const std::string js = j.dump();
    NamModel* m = nam_load(js.data(), js.size(), err, sizeof err);
    CHECK(m != nullptr, "no-rate model loads");
    if (m) { CHECK(nam_sample_rate(m) == 48000.0, "default rate 48000"); nam_free(m); }
  }
  // broken JSON
  {
    const std::string js = "{ not json";
    err[0] = 0;
    NamModel* m = nam_load(js.data(), js.size(), err, sizeof err);
    CHECK(m == nullptr, "broken JSON -> NULL");
    CHECK(err[0] != 0, "broken JSON sets err");
    if (m) nam_free(m);
  }
  // nam_load rejects 22050
  {
    auto j = nlohmann::json::parse(slurp(dir / "wavenet.nam"));
    j["sample_rate"] = 22050;
    const std::string js = j.dump();
    err[0] = 0;
    NamModel* m = nam_load(js.data(), js.size(), err, sizeof err);
    CHECK(m == nullptr, "22050 -> NULL");
    CHECK(std::string(err).find("unsupported sample rate") != std::string::npos, "22050 err text: " << err);
    if (m) nam_free(m);
  }
  // CLI: 22050 -> exit 2; good model -> exit 0
  {
    auto j = nlohmann::json::parse(slurp(dir / "wavenet.nam"));
    j["sample_rate"] = 22050;
    const fs::path bad = fs::path(scratch) / "bad.nam", in = fs::path(scratch) / "in.f32", out = fs::path(scratch) / "out.f32";
    std::ofstream(bad) << j.dump();
    std::vector<float> noise(1000, 0.1f);
    std::ofstream(in, std::ios::binary).write((const char*)noise.data(), noise.size() * 4);
    int rc = std::system(("\"" + cli.string() + "\" \"" + bad.string() + "\" \"" + in.string() + "\" \"" + out.string() + "\" 2>/dev/null").c_str());
    CHECK(WIFEXITED(rc) && WEXITSTATUS(rc) == 2, "CLI exit 2 for 22050, status " << rc);
    rc = std::system(("\"" + cli.string() + "\" \"" + (dir / "wavenet.nam").string() + "\" \"" + in.string() + "\" \"" + out.string() + "\"").c_str());
    CHECK(WIFEXITED(rc) && WEXITSTATUS(rc) == 0, "CLI exit 0 for wavenet");
    CHECK(fs::exists(out) && fs::file_size(out) == 4000, "CLI output length");
  }
  std::cerr << (failures ? "FAILED\n" : "OK\n");
  return failures ? 1 : 0;
}
