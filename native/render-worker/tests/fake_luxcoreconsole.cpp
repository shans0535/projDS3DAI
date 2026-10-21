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
  const fs::path output = fs::u8path(match[1].str());
  fs::create_directories(output.parent_path());
  static constexpr unsigned char png[] = {
      137,80,78,71,13,10,26,10, 0,0,0,13,73,72,68,82,
      0,0,0,1,0,0,0,1,8,2,0,0,0,144,119,83,222};
  std::ofstream image(output, std::ios::binary | std::ios::trunc);
  image.write(reinterpret_cast<const char*>(png), sizeof(png));
  return image ? 0 : 4;
}
