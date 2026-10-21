#include <windows.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <limits>
#include <sstream>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <vector>

#include <nlohmann/json.hpp>

namespace fs = std::filesystem;
using json = nlohmann::json;

namespace {
constexpr std::uintmax_t kMaxSceneBytes = 16u * 1024u * 1024u;
constexpr std::size_t kMaxPrimitives = 250000;
constexpr std::size_t kMaxDiagnostics = 64u * 1024u;
constexpr DWORD kRendererTimeoutMs = 170000;

struct Vec3 { double x; double y; double z; };
struct Material { std::string id; Vec3 color; double roughness; double metallic; };
struct Primitive { std::string id; Vec3 size; Vec3 position; double rotationY; std::string material; };
struct Scene {
  std::string quality;
  int width;
  int height;
  Vec3 cameraPosition;
  Vec3 cameraTarget;
  double fieldOfView;
  Vec3 sunDirection;
  double sunIntensity;
  double skyIntensity;
  std::vector<Material> materials;
  std::vector<Primitive> primitives;
};

[[noreturn]] void fail(const std::string& message) { throw std::runtime_error(message); }

std::string readText(const fs::path& path) {
  const auto size = fs::file_size(path);
  if (size > kMaxSceneBytes) fail("scene exceeds the 16 MiB limit");
  std::ifstream input(path, std::ios::binary);
  if (!input) fail("unable to open scene: " + path.string());
  return {std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>()};
}

void writeText(const fs::path& path, const std::string& value) {
  std::ofstream output(path, std::ios::binary | std::ios::trunc);
  if (!output) fail("unable to write " + path.string());
  output << value;
  if (!output) fail("unable to finish writing " + path.string());
}

double finiteNumber(const json& value, const char* name, double minimum, double maximum) {
  if (!value.is_number()) fail(std::string(name) + " must be numeric");
  const double number = value.get<double>();
  if (!std::isfinite(number) || number < minimum || number > maximum)
    fail(std::string(name) + " is outside the supported range");
  return number;
}

Vec3 vec3(const json& value, const char* name, double maximumMagnitude = 1000000.0) {
  if (!value.is_array() || value.size() != 3) fail(std::string(name) + " must contain three numbers");
  return {finiteNumber(value[0], name, -maximumMagnitude, maximumMagnitude),
          finiteNumber(value[1], name, -maximumMagnitude, maximumMagnitude),
          finiteNumber(value[2], name, -maximumMagnitude, maximumMagnitude)};
}

std::string identifier(const std::string& source, const std::string& prefix, std::size_t index) {
  std::string result = prefix;
  result.push_back('_');
  for (const unsigned char character : source) {
    if ((character >= 'a' && character <= 'z') || (character >= 'A' && character <= 'Z') ||
        (character >= '0' && character <= '9') || character == '_') result.push_back(static_cast<char>(character));
    else result.push_back('_');
    if (result.size() >= 96) break;
  }
  result.push_back('_');
  result += std::to_string(index);
  return result;
}

Scene parseScene(const json& root) {
  if (!root.is_object() || root.value("schemaVersion", 0) != 1) fail("unsupported render scene schema");
  Scene scene{};
  scene.quality = root.value("quality", "");
  if (scene.quality != "preview" && scene.quality != "final") fail("quality must be preview or final");
  scene.width = root.value("width", 0);
  scene.height = root.value("height", 0);
  if (scene.width < 320 || scene.width > 8192 || scene.height < 240 || scene.height > 8192)
    fail("render dimensions are outside the supported range");

  const auto& camera = root.at("camera");
  scene.cameraPosition = vec3(camera.at("position"), "camera.position");
  scene.cameraTarget = vec3(camera.at("target"), "camera.target");
  scene.fieldOfView = finiteNumber(camera.at("fieldOfView"), "camera.fieldOfView", 5.0, 150.0);
  const double cameraDistance = std::hypot(std::hypot(scene.cameraPosition.x - scene.cameraTarget.x,
                                                       scene.cameraPosition.y - scene.cameraTarget.y),
                                           scene.cameraPosition.z - scene.cameraTarget.z);
  if (cameraDistance < 0.001) fail("camera position and target must differ");

  const auto& environment = root.at("environment");
  scene.sunDirection = vec3(environment.at("sunDirection"), "environment.sunDirection", 1000.0);
  const double sunLength = std::hypot(std::hypot(scene.sunDirection.x, scene.sunDirection.y), scene.sunDirection.z);
  if (sunLength < 0.001) fail("sun direction must be non-zero");
  scene.sunDirection = {scene.sunDirection.x / sunLength, scene.sunDirection.y / sunLength,
                        scene.sunDirection.z / sunLength};
  scene.sunIntensity = finiteNumber(environment.at("sunIntensity"), "environment.sunIntensity", 0.0, 1000.0);
  scene.skyIntensity = finiteNumber(environment.at("skyIntensity"), "environment.skyIntensity", 0.0, 1000.0);

  const auto& materials = root.at("materials");
  if (!materials.is_object() || materials.size() > 4096) fail("materials must be a bounded object");
  std::size_t materialIndex = 0;
  std::unordered_map<std::string, std::string> materialNames;
  for (const auto& [key, value] : materials.items()) {
    Material material{identifier(key, "mat", materialIndex++), vec3(value.at("baseColor"), "material.baseColor", 1.0),
                      finiteNumber(value.at("roughness"), "material.roughness", 0.0, 1.0),
                      finiteNumber(value.at("metallic"), "material.metallic", 0.0, 1.0)};
    materialNames.emplace(key, material.id);
    scene.materials.push_back(material);
  }
  if (scene.materials.empty()) {
    scene.materials.push_back({"mat_default_0", {0.7, 0.7, 0.7}, 0.8, 0.0});
    materialNames.emplace("", scene.materials.front().id);
  }

  const auto& primitives = root.at("primitives");
  if (!primitives.is_array() || primitives.size() > kMaxPrimitives) fail("primitives must be a bounded array");
  std::size_t primitiveIndex = 0;
  for (const auto& value : primitives) {
    if (value.value("kind", "") != "box") fail("only box primitives are supported");
    Primitive primitive{identifier(value.value("id", "object"), "obj", primitiveIndex++),
                        vec3(value.at("size"), "primitive.size"), vec3(value.at("position"), "primitive.position"),
                        finiteNumber(value.at("rotationY"), "primitive.rotationY", -100000.0, 100000.0), ""};
    if (primitive.size.x <= 0.0 || primitive.size.y <= 0.0 || primitive.size.z <= 0.0)
      fail("primitive size must be positive");
    const std::string sourceMaterial = value.value("material", "");
    const auto found = materialNames.find(sourceMaterial);
    primitive.material = found == materialNames.end() ? scene.materials.front().id : found->second;
    scene.primitives.push_back(primitive);
  }
  return scene;
}

std::string numbers(const std::vector<double>& values) {
  std::ostringstream output;
  output << std::setprecision(10);
  for (std::size_t index = 0; index < values.size(); ++index) {
    if (index) output << ' ';
    output << values[index];
  }
  return output.str();
}

std::array<Vec3, 8> boxVertices(const Primitive& box) {
  const double cosine = std::cos(box.rotationY), sine = std::sin(box.rotationY);
  std::array<Vec3, 8> vertices{};
  std::size_t index = 0;
  for (const double y : {-0.5, 0.5}) for (const double z : {-0.5, 0.5}) for (const double x : {-0.5, 0.5}) {
    const double localX = x * box.size.x, localY = y * box.size.y, localZ = z * box.size.z;
    vertices[index++] = {box.position.x + cosine * localX + sine * localZ, box.position.y + localY,
                         box.position.z - sine * localX + cosine * localZ};
  }
  return vertices;
}

std::string makeScene(const Scene& scene) {
  std::ostringstream output;
  output << std::setprecision(10);
  output << "scene.camera.type = perspective\n"
         << "scene.camera.lookat.orig = " << scene.cameraPosition.x << ' ' << scene.cameraPosition.y << ' ' << scene.cameraPosition.z << "\n"
         << "scene.camera.lookat.target = " << scene.cameraTarget.x << ' ' << scene.cameraTarget.y << ' ' << scene.cameraTarget.z << "\n"
         << "scene.camera.up = 0 1 0\nscene.camera.fieldofview = " << scene.fieldOfView << "\n"
         << "scene.camera.cliphither = 0.01\nscene.camera.clipyon = 100000\n";
  for (const auto& material : scene.materials) {
    output << "scene.materials." << material.id << ".type = disney\n"
           << "scene.materials." << material.id << ".basecolor = " << material.color.x << ' ' << material.color.y << ' ' << material.color.z << "\n"
           << "scene.materials." << material.id << ".roughness = " << material.roughness << "\n"
           << "scene.materials." << material.id << ".metallic = " << material.metallic << "\n";
  }
  static constexpr std::array<unsigned, 36> triangles = {
      0,1,3, 0,3,2, 4,6,7, 4,7,5, 0,4,5, 0,5,1,
      2,3,7, 2,7,6, 0,2,6, 0,6,4, 1,5,7, 1,7,3};
  for (const auto& primitive : scene.primitives) {
    const auto vertices = boxVertices(primitive);
    std::vector<double> flat;
    flat.reserve(vertices.size() * 3);
    for (const auto& vertex : vertices) flat.insert(flat.end(), {vertex.x, vertex.y, vertex.z});
    output << "scene.objects." << primitive.id << ".material = " << primitive.material << "\n"
           << "scene.objects." << primitive.id << ".shape = " << primitive.id << "_shape\n"
           << "scene.shapes." << primitive.id << "_shape.type = inlinedmesh\n"
           << "scene.shapes." << primitive.id << "_shape.vertices = " << numbers(flat) << "\n"
           << "scene.shapes." << primitive.id << "_shape.faces = ";
    for (std::size_t index = 0; index < triangles.size(); ++index) output << (index ? " " : "") << triangles[index];
    output << "\n";
  }
  // LuxCore's sun direction points from the scene toward the sun; the contract stores incoming light direction.
  output << "scene.lights.formai_sun.type = sun\nscene.lights.formai_sun.dir = "
         << -scene.sunDirection.x << ' ' << -scene.sunDirection.y << ' ' << -scene.sunDirection.z << "\n"
         << "scene.lights.formai_sun.gain = " << scene.sunIntensity << ' ' << scene.sunIntensity << ' ' << scene.sunIntensity << "\n"
         << "scene.lights.formai_sky.type = sky2\nscene.lights.formai_sky.dir = "
         << -scene.sunDirection.x << ' ' << -scene.sunDirection.y << ' ' << -scene.sunDirection.z << "\n"
         << "scene.lights.formai_sky.gain = " << scene.skyIntensity << ' ' << scene.skyIntensity << ' ' << scene.skyIntensity << "\n"
         << "scene.lights.formai_sky.turbidity = 2.4\nscene.lights.formai_sky.ground.enable = 1\n"
         << "scene.lights.formai_sky.ground.autoscale = 1\n";
  return output.str();
}

std::string escapedSdlPath(const fs::path& path) {
  std::string value = path.generic_string();
  if (value.find_first_of("\r\n\"") != std::string::npos) fail("output path contains unsupported characters");
  return value;
}

std::string makeConfig(const Scene& scene, const fs::path& scenePath, const fs::path& rendererOutput) {
  const bool preview = scene.quality == "preview";
  std::ostringstream output;
  output << "renderengine.type = PATHCPU\nrenderengine.seed = 1\nsampler.type = SOBOL\n"
         << "batch.haltspp = " << (preview ? 16 : 96) << "\n"
         << "path.pathdepth.total = " << (preview ? 6 : 10) << "\npath.pathdepth.diffuse = 4\n"
         << "path.pathdepth.glossy = 4\npath.pathdepth.specular = 6\npath.clamping.variance.maxvalue = 10\n"
         << "film.width = " << scene.width << "\nfilm.height = " << scene.height << "\n"
         << "film.filter.type = BLACKMANHARRIS\nfilm.filter.width = 1.5\n"
         << "film.imagepipelines.0.0.type = INTEL_OIDN\n"
         << "film.imagepipelines.0.0.quality = " << (preview ? "FAST" : "HIGH") << "\n"
         << "film.imagepipelines.0.1.type = TONEMAP_REINHARD02\n"
         << "film.imagepipelines.0.1.prescale = 1\nfilm.imagepipelines.0.1.postscale = 1.2\nfilm.imagepipelines.0.1.burn = 3.75\n"
         << "film.imagepipelines.0.2.type = GAMMA_CORRECTION\nfilm.imagepipelines.0.2.value = 2.2\n"
         << "film.outputs.0.type = RGB_IMAGEPIPELINE\nfilm.outputs.0.index = 0\n"
         << "film.outputs.0.filename = \"" << escapedSdlPath(rendererOutput) << "\"\n"
         << "scene.file = \"" << escapedSdlPath(scenePath) << "\"\n";
  return output.str();
}

bool isPng(const fs::path& path) {
  static constexpr std::array<unsigned char, 8> signature = {137,80,78,71,13,10,26,10};
  std::ifstream input(path, std::ios::binary);
  std::array<unsigned char, 8> actual{};
  return input.read(reinterpret_cast<char*>(actual.data()), static_cast<std::streamsize>(actual.size())) && actual == signature;
}

std::wstring quoteArgument(const std::wstring& value) {
  if (value.find_first_of(L" \t\"") == std::wstring::npos) return value;
  std::wstring result = L"\"";
  std::size_t slashes = 0;
  for (const wchar_t character : value) {
    if (character == L'\\') { ++slashes; continue; }
    if (character == L'\"') { result.append(slashes * 2 + 1, L'\\'); result.push_back(character); slashes = 0; continue; }
    result.append(slashes, L'\\'); slashes = 0; result.push_back(character);
  }
  result.append(slashes * 2, L'\\');
  result.push_back(L'\"');
  return result;
}

std::string readDiagnostics(const fs::path& path) {
  std::ifstream input(path, std::ios::binary);
  std::string value(kMaxDiagnostics, '\0');
  input.read(value.data(), static_cast<std::streamsize>(value.size()));
  value.resize(static_cast<std::size_t>(input.gcount()));
  return value;
}

int runRenderer(const fs::path& executable, const fs::path& config, const fs::path& workingDirectory,
                const fs::path& diagnostics) {
  SECURITY_ATTRIBUTES security{sizeof(SECURITY_ATTRIBUTES), nullptr, TRUE};
  HANDLE log = CreateFileW(diagnostics.c_str(), GENERIC_WRITE, FILE_SHARE_READ, &security, CREATE_ALWAYS,
                           FILE_ATTRIBUTE_NORMAL, nullptr);
  if (log == INVALID_HANDLE_VALUE) fail("unable to create renderer diagnostics");
  HANDLE job = CreateJobObjectW(nullptr, nullptr);
  if (!job) { CloseHandle(log); fail("unable to create renderer job object"); }
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
  limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof(limits))) {
    CloseHandle(job); CloseHandle(log); fail("unable to configure renderer job object");
  }
  std::wstring command = quoteArgument(executable.wstring()) + L" -o " + quoteArgument(config.wstring());
  std::vector<wchar_t> mutableCommand(command.begin(), command.end());
  mutableCommand.push_back(L'\0');
  STARTUPINFOW startup{};
  startup.cb = sizeof(startup);
  startup.dwFlags = STARTF_USESTDHANDLES;
  startup.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
  startup.hStdOutput = log;
  startup.hStdError = log;
  PROCESS_INFORMATION process{};
  const BOOL created = CreateProcessW(executable.c_str(), mutableCommand.data(), nullptr, nullptr, TRUE,
                                      CREATE_NO_WINDOW | CREATE_SUSPENDED, nullptr, workingDirectory.c_str(),
                                      &startup, &process);
  CloseHandle(log);
  if (!created) { CloseHandle(job); fail("unable to start luxcoreconsole.exe (error " + std::to_string(GetLastError()) + ")"); }
  if (!AssignProcessToJobObject(job, process.hProcess)) {
    TerminateProcess(process.hProcess, 1); CloseHandle(process.hThread); CloseHandle(process.hProcess); CloseHandle(job);
    fail("unable to contain LuxCore process");
  }
  ResumeThread(process.hThread);
  const DWORD wait = WaitForSingleObject(process.hProcess, kRendererTimeoutMs);
  if (wait != WAIT_OBJECT_0) {
    TerminateJobObject(job, 1); WaitForSingleObject(process.hProcess, 5000);
    CloseHandle(process.hThread); CloseHandle(process.hProcess); CloseHandle(job);
    fail(wait == WAIT_TIMEOUT ? "LuxCore renderer timed out" : "unable to wait for LuxCore renderer");
  }
  DWORD exitCode = 1;
  GetExitCodeProcess(process.hProcess, &exitCode);
  CloseHandle(process.hThread); CloseHandle(process.hProcess); CloseHandle(job);
  return static_cast<int>(exitCode);
}

fs::path executableDirectory() {
  std::wstring value(32768, L'\0');
  const DWORD length = GetModuleFileNameW(nullptr, value.data(), static_cast<DWORD>(value.size()));
  if (length == 0 || length >= value.size()) fail("unable to resolve worker executable path");
  value.resize(length);
  return fs::path(value).parent_path();
}

void atomicReplace(const fs::path& source, const fs::path& destination) {
  fs::create_directories(destination.parent_path());
  if (!MoveFileExW(source.c_str(), destination.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH))
    fail("unable to move rendered PNG to requested output");
}

int selfTest() {
  const json valid = {
    {"schemaVersion", 1}, {"quality", "preview"}, {"width", 320}, {"height", 240},
    {"camera", {{"position", {4,3,4}}, {"target", {0,1,0}}, {"fieldOfView", 48}}},
    {"environment", {{"sunDirection", {-0.4,-0.8,-0.3}}, {"sunIntensity", 3}, {"skyIntensity", 0.75}}},
    {"materials", {{"warm plaster", {{"baseColor", {0.7,0.6,0.5}}, {"roughness", 0.8}, {"metallic", 0}}}}},
    {"primitives", {{{"id", "wall one"}, {"kind", "box"}, {"size", {4,3,0.2}}, {"position", {0,1.5,0}}, {"rotationY", 0.5}, {"material", "warm plaster"}}}}
  };
  const Scene preview = parseScene(valid);
  const std::string scene = makeScene(preview);
  const std::string config = makeConfig(preview, "scene.scn", "result.png");
  if (scene.find("inlinedmesh") == std::string::npos || scene.find("disney") == std::string::npos ||
      scene.find("scene.lights.formai_sun") == std::string::npos || config.find("batch.haltspp = 16") == std::string::npos ||
      config.find("INTEL_OIDN") == std::string::npos || config.find("quality = FAST") == std::string::npos)
    fail("preview translation self-test failed");
  json finalJson = valid;
  finalJson["quality"] = "final";
  const std::string finalConfig = makeConfig(parseScene(finalJson), "scene.scn", "result.png");
  if (finalConfig.find("batch.haltspp = 96") == std::string::npos || finalConfig.find("quality = HIGH") == std::string::npos)
    fail("final preset self-test failed");
  json invalid = valid;
  invalid["primitives"][0]["size"][0] = 0;
  try { (void)parseScene(invalid); fail("invalid primitive was accepted"); } catch (const std::runtime_error&) {}
  std::cout << "Render worker self-tests passed.\n";
  return 0;
}

int render(const fs::path& scenePath, const fs::path& outputPath, fs::path renderer) {
  const Scene scene = parseScene(json::parse(readText(scenePath)));
  fs::create_directories(outputPath.parent_path());
  const fs::path jobDirectory = outputPath.parent_path() / "luxcore-job";
  fs::create_directories(jobDirectory);
  const fs::path luxScene = jobDirectory / "scene.scn";
  const fs::path config = jobDirectory / "render.cfg";
  const fs::path rendererOutput = jobDirectory / "render.png";
  const fs::path diagnostics = jobDirectory / "luxcore.log";
  writeText(luxScene, makeScene(scene));
  writeText(config, makeConfig(scene, luxScene, rendererOutput));
  if (renderer.empty()) renderer = executableDirectory() / "luxcoreconsole.exe";
  if (!fs::is_regular_file(renderer)) fail("luxcoreconsole.exe is missing beside the render worker");
  std::cout << "Generated LuxCore scene with " << scene.primitives.size() << " primitives; starting " << scene.quality << " render.\n";
  const int exitCode = runRenderer(fs::absolute(renderer), fs::absolute(config), fs::absolute(jobDirectory), diagnostics);
  if (exitCode != 0) fail("LuxCore exited with code " + std::to_string(exitCode) + ": " + readDiagnostics(diagnostics));
  if (!isPng(rendererOutput)) fail("LuxCore did not produce a valid PNG image: " + readDiagnostics(diagnostics));
  atomicReplace(rendererOutput, outputPath);
  std::cout << "Render complete: " << outputPath.string() << '\n';
  return 0;
}
} // namespace

int wmain(int argc, wchar_t* argv[]) {
  try {
    if (argc == 2 && std::wstring(argv[1]) == L"--self-test") return selfTest();
    fs::path scene, output, renderer;
    for (int index = 1; index < argc; ++index) {
      const std::wstring argument = argv[index];
      if ((argument == L"--scene" || argument == L"--output" || argument == L"--luxcore-console") && index + 1 >= argc)
        fail("missing value for command-line argument");
      if (argument == L"--scene") scene = argv[++index];
      else if (argument == L"--output") output = argv[++index];
      else if (argument == L"--luxcore-console") renderer = argv[++index];
      else fail("unknown command-line argument");
    }
    if (scene.empty() || output.empty()) fail("usage: formai-render-worker --scene <scene.json> --output <render.png>");
    return render(fs::absolute(scene), fs::absolute(output), renderer);
  } catch (const json::exception& error) {
    std::cerr << "Invalid scene JSON: " << error.what() << '\n';
  } catch (const std::exception& error) {
    std::cerr << "Render worker error: " << error.what() << '\n';
  }
  return 1;
}
