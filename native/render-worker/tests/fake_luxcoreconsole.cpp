#include <windows.h>

#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <regex>
#include <string>

namespace fs = std::filesystem;

int wmain(int argc, wchar_t* argv[]) {
  fs::path config;
  for (int index = 1; index + 1 < argc; ++index) {
    if (std::wstring(argv[index]) == L"-o") config = argv[++index];
  }
  if (config.empty()) {
    std::cerr << "missing -o config\n";
    return 2;
  }
  std::ifstream input(config, std::ios::binary);
  const std::string text{std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>()};
  std::smatch match;
  if (!std::regex_search(text, match, std::regex(R"re(film\.outputs\.0\.filename\s*=\s*"([^"]+)")re"))) {
    std::cerr << "missing output filename\n";
    return 3;
  }
  char* failGpu = nullptr;
  std::size_t failGpuLength = 0;
  const bool simulateGpuFailure = _dupenv_s(&failGpu, &failGpuLength, "FORMAI_FAKE_LUXCORE_FAIL_GPU") == 0 && failGpuLength > 1;
  std::free(failGpu);
  if (simulateGpuFailure && text.find("renderengine.type = PATHOCL") != std::string::npos) {
    std::cerr << "simulated GPU initialization failure\n";
    return 5;
  }
  const fs::path output = fs::u8path(match[1].str());
  fs::create_directories(output.parent_path());
  char* skipOutput = nullptr;
  std::size_t skipOutputLength = 0;
  const bool simulateMissingOutput =
      _dupenv_s(&skipOutput, &skipOutputLength, "FORMAI_FAKE_LUXCORE_SKIP_OUTPUT") == 0 &&
      skipOutputLength > 1;
  std::free(skipOutput);
  if (!simulateMissingOutput) {
    static constexpr unsigned char png[] = {
        137,80,78,71,13,10,26,10, 0,0,0,13,73,72,68,82,
        0,0,0,1,0,0,0,1,8,2,0,0,0,144,119,83,222};
    std::ofstream image(output, std::ios::binary | std::ios::trunc);
    image.write(reinterpret_cast<const char*>(png), sizeof(png));
    image.close();
    if (!image) return 4;
  }
  const std::regex outputPattern(R"re(film\.outputs\.\d+\.filename\s*=\s*"([^"]+\.exr)")re");
  for (std::sregex_iterator item(text.begin(), text.end(), outputPattern), end; item != end; ++item) {
    const fs::path aov = fs::u8path((*item)[1].str());
    fs::create_directories(aov.parent_path());
    const unsigned char exr[] = {0x76, 0x2f, 0x31, 0x01, 1};
    std::ofstream file(aov, std::ios::binary | std::ios::trunc);
    file.write(reinterpret_cast<const char*>(exr), sizeof(exr));
  }
  Sleep(200);
  return 0;
}
