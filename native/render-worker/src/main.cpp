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
#include "render_preset_catalog.hpp"

namespace fs = std::filesystem;
using json = nlohmann::json;

namespace {
constexpr std::uintmax_t kMaxSceneBytes = 32u * 1024u * 1024u;
constexpr std::size_t kMaxPrimitives = 250000;
constexpr std::size_t kMaxVerticesPerMesh = 1000000;
constexpr std::size_t kMaxIndicesPerMesh = 3000000;
constexpr std::size_t kMaxSceneVertices = 2000000;
constexpr std::size_t kMaxSceneIndices = 6000000;
constexpr std::size_t kMaxDiagnostics = 64u * 1024u;
constexpr DWORD kRendererTimeoutMs = 170000;
constexpr DWORD kGpuAttemptTimeoutMs = 45000;

enum class BackendMode { Auto, Gpu, Cpu };

struct Vec2 { double x; double y; };
struct Vec3 { double x; double y; double z; };
struct TextureSet {
  std::string id;
  fs::path albedo;
  fs::path normal;
  fs::path roughness;
  double scaleMeters{};
  double rotation{};
  Vec2 offset{};
};
struct Material {
  std::string id;
  Vec3 color;
  double roughness;
  double metallic;
  double normalStrength{1.0};
  double ambientOcclusionStrength{1.0};
  double displacementScale{};
  double opacity{1.0};
  double transmission{};
  double ior{1.5};
  double clearcoat{};
  double clearcoatRoughness{0.5};
  double sheen{};
  Vec3 sheenColor{1.0, 1.0, 1.0};
  Vec3 emissiveColor{};
  double emissiveIntensity{};
  bool doubleSided{};
  TextureSet textures;
};
enum class PrimitiveKind { Box, Mesh };
struct Primitive {
  std::string id;
  PrimitiveKind kind;
  Vec3 size{};
  Vec3 position{};
  double rotationY{};
  std::vector<Vec3> vertices;
  std::vector<unsigned> indices;
  std::vector<Vec2> uvs;
  std::string material;
};
enum class LightKind { Point, Spot, Area };
struct Light {
  std::string id;
  LightKind kind;
  Vec3 position{};
  Vec3 target{};
  double colorTemperature{};
  double luminousPower{};
  double efficacy{};
  double coneAngle{};
  double coneBlend{};
  double width{};
  double height{};
  bool enabled{};
  bool castShadow{};
  fs::path iesFile;
};
struct Scene {
  std::string quality;
  unsigned sampleLimit{};
  unsigned maxPathDepth{};
  bool denoise{true};
  unsigned progressiveIntervalMs{};
  BackendMode backend{BackendMode::Auto};
  double exposure{};
  std::vector<std::string> aovs;
  int width;
  int height;
  Vec3 cameraPosition;
  Vec3 cameraTarget;
  double fieldOfView;
  Vec3 sunDirection;
  double sunIntensity;
  double skyIntensity;
  fs::path environmentImage;
  double environmentRotation{};
  double environmentIntensity{};
  std::vector<Material> materials;
  std::vector<Primitive> primitives;
  std::vector<Light> lights;
};

[[noreturn]] void fail(const std::string& message) { throw std::runtime_error(message); }

std::string readText(const fs::path& path) {
  const auto size = fs::file_size(path);
  if (size > kMaxSceneBytes) fail("scene exceeds the 32 MiB limit");
  std::ifstream input(path, std::ios::binary);
  if (!input) fail("unable to open scene: " + path.u8string());
  return {std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>()};
}

void writeText(const fs::path& path, const std::string& value) {
  std::ofstream output(path, std::ios::binary | std::ios::trunc);
  if (!output) fail("unable to write " + path.u8string());
  output << value;
  if (!output) fail("unable to finish writing " + path.u8string());
}

double finiteNumber(const json& value, const char* name, double minimum, double maximum) {
  if (!value.is_number()) fail(std::string(name) + " must be numeric");
  const double number = value.get<double>();
  if (!std::isfinite(number) || number < minimum || number > maximum)
    fail(std::string(name) + " is outside the supported range");
  return number;
}

Vec2 vec2(const json& value, const char* name, double maximumMagnitude = 1000000.0) {
  if (!value.is_array() || value.size() != 2) fail(std::string(name) + " must contain two numbers");
  return {finiteNumber(value[0], name, -maximumMagnitude, maximumMagnitude),
          finiteNumber(value[1], name, -maximumMagnitude, maximumMagnitude)};
}

Vec3 vec3(const json& value, const char* name, double maximumMagnitude = 1000000.0) {
  if (!value.is_array() || value.size() != 3) fail(std::string(name) + " must contain three numbers");
  return {finiteNumber(value[0], name, -maximumMagnitude, maximumMagnitude),
          finiteNumber(value[1], name, -maximumMagnitude, maximumMagnitude),
          finiteNumber(value[2], name, -maximumMagnitude, maximumMagnitude)};
}

fs::path trustedAssetPath(const json& value, const char* name) {
  if (!value.is_string()) fail(std::string(name) + " must be a resolved path");
  const fs::path path = fs::path(value.get<std::string>());
  if (!path.is_absolute() || !fs::is_regular_file(path)) fail(std::string(name) + " is not a readable packaged asset");
  return path;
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
  if (!root.is_object()) fail("render scene must be an object");
  const int schemaVersion = root.value("schemaVersion", 0);
  if (schemaVersion < 1 || schemaVersion > 5) fail("unsupported render scene schema");
  Scene scene{};
  scene.quality = root.value("quality", "");
  if (scene.quality != "preview" && scene.quality != "final") fail("quality must be preview or final");
  scene.sampleLimit = scene.quality == "preview" ? render_preset_catalog::kPreviewSampleLimit : render_preset_catalog::kFinalSampleLimit;
  scene.maxPathDepth = scene.quality == "preview" ? render_preset_catalog::kPreviewPathDepth : render_preset_catalog::kFinalPathDepth;
  scene.progressiveIntervalMs = scene.quality == "preview" ? render_preset_catalog::kPreviewProgressiveIntervalMs : render_preset_catalog::kFinalProgressiveIntervalMs;
  scene.aovs = {"beauty"};
  if (schemaVersion >= 4) {
    const auto& preset = root.at("preset");
    if (preset.value("id", "") != scene.quality) fail("preset must match render quality");
    if (schemaVersion == 4) {
      scene.sampleLimit = preset.value("sampleLimit", 0u);
      scene.maxPathDepth = preset.value("maxPathDepth", 0u);
      scene.denoise = preset.value("denoise", false);
      scene.progressiveIntervalMs = preset.value("progressiveIntervalMs", 0u);
      const unsigned expectedSamples = scene.quality == "preview" ? render_preset_catalog::kPreviewSampleLimit : render_preset_catalog::kFinalSampleLimit;
      const unsigned expectedDepth = scene.quality == "preview" ? render_preset_catalog::kPreviewPathDepth : render_preset_catalog::kFinalPathDepth;
      const unsigned expectedInterval = scene.quality == "preview" ? render_preset_catalog::kPreviewProgressiveIntervalMs : render_preset_catalog::kFinalProgressiveIntervalMs;
      if (scene.sampleLimit != expectedSamples || scene.maxPathDepth != expectedDepth || !scene.denoise ||
          scene.progressiveIntervalMs != expectedInterval)
        fail("unsupported renderer-neutral preset");
    } else {
      if (preset.value("catalogVersion", 0u) != render_preset_catalog::kSchemaVersion)
        fail("unsupported render preset catalog version");
      const auto& settings = preset.at("settings");
      scene.sampleLimit = settings.value("sampleLimit", 0u);
      scene.maxPathDepth = settings.value("maxPathDepth", 0u);
      scene.denoise = settings.at("denoise").get<bool>();
      scene.progressiveIntervalMs = settings.value("progressiveIntervalMs", 0u);
      if (scene.sampleLimit < render_preset_catalog::kMinimumSampleLimit || scene.sampleLimit > render_preset_catalog::kMaximumSampleLimit ||
          scene.maxPathDepth < render_preset_catalog::kMinimumPathDepth || scene.maxPathDepth > render_preset_catalog::kMaximumPathDepth ||
          scene.progressiveIntervalMs < render_preset_catalog::kMinimumProgressiveIntervalMs ||
          scene.progressiveIntervalMs > render_preset_catalog::kMaximumProgressiveIntervalMs)
        fail("render preset settings are outside the supported range");
      const std::string backend = settings.value("backend", "");
      if (backend == "auto") scene.backend = BackendMode::Auto;
      else if (backend == "gpu") scene.backend = BackendMode::Gpu;
      else if (backend == "cpu") scene.backend = BackendMode::Cpu;
      else fail("unsupported render preset backend");
      if (settings.value("width", 0) != root.value("width", 0) || settings.value("height", 0) != root.value("height", 0))
        fail("render preset dimensions must match scene dimensions");
    }
    scene.aovs.clear();
    const auto& aovs = root.at("aovs");
    if (!aovs.is_array() || aovs.empty() || aovs.size() > 4) fail("AOVs must be a bounded non-empty array");
    for (const auto& aov : aovs) {
      const std::string name = aov.get<std::string>();
      if (name != "beauty" && name != "albedo" && name != "normal" && name != "depth")
        fail("unsupported renderer-neutral AOV");
      if (std::find(scene.aovs.begin(), scene.aovs.end(), name) != scene.aovs.end()) fail("duplicate AOV");
      scene.aovs.push_back(name);
    }
    if (std::find(scene.aovs.begin(), scene.aovs.end(), "beauty") == scene.aovs.end())
      fail("AOVs must include beauty");
  }
  if (schemaVersion >= 4)
    scene.exposure = finiteNumber(root.at("colorManagement").at("exposure"), "colorManagement.exposure", -20.0, 20.0);
  scene.width = root.value("width", 0);
  scene.height = root.value("height", 0);
  if (scene.width < static_cast<int>(render_preset_catalog::kMinimumWidth) ||
      scene.width > static_cast<int>(render_preset_catalog::kMaximumWidth) ||
      scene.height < static_cast<int>(render_preset_catalog::kMinimumHeight) ||
      scene.height > static_cast<int>(render_preset_catalog::kMaximumHeight))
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
  if (schemaVersion >= 3 && environment.contains("image")) {
    const auto& image = environment.at("image");
    scene.environmentImage = trustedAssetPath(image.at("resolvedPath"), "environment.image.resolvedPath");
    scene.environmentRotation = finiteNumber(image.at("rotation"), "environment.image.rotation", -6.283185307, 6.283185307);
    scene.environmentIntensity = finiteNumber(image.at("intensity"), "environment.image.intensity", 0.0, 100.0);
  }

  const auto& materials = root.at("materials");
  if (!materials.is_object() || materials.size() > 4096) fail("materials must be a bounded object");
  std::size_t materialIndex = 0;
  std::unordered_map<std::string, std::string> materialNames;
  for (const auto& [key, value] : materials.items()) {
    Material material{};
    material.id = identifier(key, "mat", materialIndex++);
    material.color = vec3(value.at("baseColor"), "material.baseColor", 1.0);
    material.roughness = finiteNumber(value.at("roughness"), "material.roughness", 0.0, 1.0);
    material.metallic = finiteNumber(value.at("metallic"), "material.metallic", 0.0, 1.0);
    material.transmission = finiteNumber(value.value("transmission", 0.0), "material.transmission", 0.0, 1.0);
    if (schemaVersion >= 5) {
      material.normalStrength = finiteNumber(value.at("normalStrength"), "material.normalStrength", 0.0, 1.0);
      material.ambientOcclusionStrength = finiteNumber(value.at("ambientOcclusionStrength"), "material.ambientOcclusionStrength", 0.0, 1.0);
      material.displacementScale = finiteNumber(value.at("displacementScale"), "material.displacementScale", 0.0, 1.0);
      material.opacity = finiteNumber(value.at("opacity"), "material.opacity", 0.0, 1.0);
      material.ior = finiteNumber(value.at("ior"), "material.ior", 1.0, 3.0);
      material.clearcoat = finiteNumber(value.at("clearcoat"), "material.clearcoat", 0.0, 1.0);
      material.clearcoatRoughness = finiteNumber(value.at("clearcoatRoughness"), "material.clearcoatRoughness", 0.0, 1.0);
      material.sheen = finiteNumber(value.at("sheen"), "material.sheen", 0.0, 1.0);
      material.sheenColor = vec3(value.at("sheenColor"), "material.sheenColor", 1.0);
      material.emissiveColor = vec3(value.at("emissiveColor"), "material.emissiveColor", 1.0);
      material.emissiveIntensity = finiteNumber(value.at("emissiveIntensity"), "material.emissiveIntensity", 0.0, 100000.0);
      if (!value.at("doubleSided").is_boolean()) fail("material.doubleSided must be boolean");
      material.doubleSided = value.at("doubleSided").get<bool>();
    }
    if (schemaVersion >= 3 && value.contains("textures")) {
      const auto& textures = value.at("textures");
      material.textures.id = identifier(textures.at("id").get<std::string>(), "tex", materialIndex);
      material.textures.scaleMeters = finiteNumber(textures.at("scaleMeters"), "material.textures.scaleMeters", 0.05, 100.0);
      material.textures.albedo = trustedAssetPath(textures.at("albedoPath"), "material.textures.albedoPath");
      material.textures.normal = trustedAssetPath(textures.at("normalPath"), "material.textures.normalPath");
      material.textures.roughness = trustedAssetPath(textures.at("roughnessPath"), "material.textures.roughnessPath");
      if (schemaVersion >= 5) {
        material.textures.rotation = finiteNumber(textures.at("rotation"), "material.textures.rotation", -6.283185307, 6.283185307);
        material.textures.offset = vec2(textures.at("offset"), "material.textures.offset");
        const std::string tier = textures.at("resolutionTier").get<std::string>();
        if (tier != "1k" && tier != "2k" && tier != "4k") fail("material texture resolution tier is unsupported");
      }
    }
    materialNames.emplace(key, material.id);
    scene.materials.push_back(material);
  }
  if (scene.materials.empty()) {
    Material fallback{};
    fallback.id = "mat_default_0";
    fallback.color = {0.7, 0.7, 0.7};
    fallback.roughness = 0.8;
    scene.materials.push_back(fallback);
    materialNames.emplace("", scene.materials.front().id);
  }

  if (schemaVersion >= 5) {
    const auto& lights = root.at("lights");
    if (!lights.is_array() || lights.size() > 4096) fail("lights must be a bounded array");
    std::size_t lightIndex = 0;
    for (const auto& value : lights) {
      Light light{};
      light.id = identifier(value.at("id").get<std::string>(), "light", lightIndex++);
      const std::string kind = value.at("kind").get<std::string>();
      if (kind == "point") light.kind = LightKind::Point;
      else if (kind == "spot") light.kind = LightKind::Spot;
      else if (kind == "area") light.kind = LightKind::Area;
      else fail("unsupported light kind");
      light.position = vec3(value.at("position"), "light.position");
      light.target = vec3(value.at("target"), "light.target");
      light.colorTemperature = finiteNumber(value.at("colorTemperature"), "light.colorTemperature", 1000.0, 20000.0);
      light.luminousPower = finiteNumber(value.at("luminousPower"), "light.luminousPower", 0.0, 10000000.0);
      light.efficacy = finiteNumber(value.at("efficacy"), "light.efficacy", 1.0, 500.0);
      light.coneAngle = finiteNumber(value.at("coneAngle"), "light.coneAngle", std::numeric_limits<double>::epsilon(), 3.14159265358979323846);
      light.coneBlend = finiteNumber(value.at("coneBlend"), "light.coneBlend", 0.0, 1.0);
      light.width = finiteNumber(value.at("width"), "light.width", std::numeric_limits<double>::epsilon(), 100.0);
      light.height = finiteNumber(value.at("height"), "light.height", std::numeric_limits<double>::epsilon(), 100.0);
      if (!value.at("enabled").is_boolean() || !value.at("castShadow").is_boolean())
        fail("light enabled and castShadow must be boolean");
      light.enabled = value.at("enabled").get<bool>();
      light.castShadow = value.at("castShadow").get<bool>();
      if (value.contains("resolvedIesPath"))
        light.iesFile = trustedAssetPath(value.at("resolvedIesPath"), "light.resolvedIesPath");
      scene.lights.push_back(std::move(light));
    }
  }

  const auto& primitives = root.at("primitives");
  if (!primitives.is_array() || primitives.size() > kMaxPrimitives) fail("primitives must be a bounded array");
  std::size_t primitiveIndex = 0;
  std::size_t sceneVertexCount = 0;
  std::size_t sceneIndexCount = 0;
  for (const auto& value : primitives) {
    Primitive primitive{};
    primitive.id = identifier(value.value("id", "object"), "obj", primitiveIndex++);
    const std::string kind = value.value("kind", "");
    if (kind == "box") {
      primitive.kind = PrimitiveKind::Box;
      primitive.size = vec3(value.at("size"), "primitive.size");
      primitive.position = vec3(value.at("position"), "primitive.position");
      primitive.rotationY = finiteNumber(value.at("rotationY"), "primitive.rotationY", -100000.0, 100000.0);
      if (primitive.size.x <= 0.0 || primitive.size.y <= 0.0 || primitive.size.z <= 0.0)
        fail("primitive size must be positive");
    } else if (kind == "mesh" && schemaVersion >= 2) {
      primitive.kind = PrimitiveKind::Mesh;
      const auto& vertices = value.at("vertices");
      const auto& indices = value.at("indices");
      if (!vertices.is_array() || vertices.size() < 3 || vertices.size() > kMaxVerticesPerMesh)
        fail("mesh vertices must be a bounded array with at least three entries");
      if (!indices.is_array() || indices.empty() || indices.size() % 3 != 0 || indices.size() > kMaxIndicesPerMesh)
        fail("mesh indices must be a bounded non-empty triangle array");
      if (sceneVertexCount > kMaxSceneVertices - vertices.size() ||
          sceneIndexCount > kMaxSceneIndices - indices.size())
        fail("aggregate mesh data exceeds the supported limit");
      primitive.vertices.reserve(vertices.size());
      for (const auto& vertex : vertices) primitive.vertices.push_back(vec3(vertex, "mesh.vertex"));
      primitive.indices.reserve(indices.size());
      for (const auto& index : indices) {
        if (!index.is_number_integer()) fail("mesh indices must be non-negative integers");
        const auto parsed = index.get<std::int64_t>();
        if (parsed < 0 || static_cast<std::uint64_t>(parsed) >= primitive.vertices.size() ||
            static_cast<std::uint64_t>(parsed) > std::numeric_limits<unsigned>::max())
          fail("mesh index is outside the vertex array");
        primitive.indices.push_back(static_cast<unsigned>(parsed));
      }
      if (schemaVersion >= 3) {
        const auto& uvs = value.at("uvs");
        if (!uvs.is_array() || uvs.size() != vertices.size()) fail("schema v3 mesh UV count must match vertices");
        primitive.uvs.reserve(uvs.size());
        for (const auto& uv : uvs) primitive.uvs.push_back(vec2(uv, "mesh.uv"));
      }
      sceneVertexCount += vertices.size();
      sceneIndexCount += indices.size();
    } else {
      fail(schemaVersion == 1 ? "schema v1 only supports box primitives" : "unsupported primitive kind");
    }
    const std::string sourceMaterial = value.value("material", "");
    const auto found = materialNames.find(sourceMaterial);
    primitive.material = found == materialNames.end() ? scene.materials.front().id : found->second;
    scene.primitives.push_back(std::move(primitive));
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

std::array<Vec3, 8> boxCorners(const Primitive& box) {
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

struct BoxMesh {
  std::vector<Vec3> vertices;
  std::vector<unsigned> indices;
  std::vector<Vec2> uvs;
};

BoxMesh boxMesh(const Primitive& box) {
  const auto corners = boxCorners(box);
  static constexpr std::array<std::array<unsigned, 4>, 6> faces = {{
      {{0, 1, 3, 2}}, {{4, 6, 7, 5}}, {{0, 4, 5, 1}},
      {{2, 3, 7, 6}}, {{0, 2, 6, 4}}, {{1, 5, 7, 3}}
  }};
  const std::array<Vec2, 6> dimensions = {{{box.size.x, box.size.z}, {box.size.x, box.size.z},
      {box.size.x, box.size.y}, {box.size.x, box.size.y}, {box.size.z, box.size.y}, {box.size.z, box.size.y}}};
  BoxMesh mesh;
  mesh.vertices.reserve(24);
  mesh.indices.reserve(36);
  mesh.uvs.reserve(24);
  for (std::size_t face = 0; face < faces.size(); ++face) {
    const unsigned base = static_cast<unsigned>(mesh.vertices.size());
    for (const unsigned corner : faces[face]) mesh.vertices.push_back(corners[corner]);
    mesh.indices.insert(mesh.indices.end(), {base, base + 1, base + 2, base, base + 2, base + 3});
    mesh.uvs.insert(mesh.uvs.end(), {{0.0, 0.0}, {dimensions[face].x, 0.0},
                                    {dimensions[face].x, dimensions[face].y}, {0.0, dimensions[face].y}});
  }
  return mesh;
}

std::string escapedSdlPath(const fs::path& path);

void imageTexture(std::ostringstream& output, const std::string& id, const fs::path& file,
                  double gamma, const TextureSet& textures) {
  output << "scene.textures." << id << ".type = imagemap\n"
         << "scene.textures." << id << ".file = \"" << escapedSdlPath(file) << "\"\n"
         << "scene.textures." << id << ".gamma = " << gamma << "\n"
         << "scene.textures." << id << ".wrap = repeat\n"
         << "scene.textures." << id << ".mapping.type = uvmapping2d\n"
         << "scene.textures." << id << ".mapping.uvscale = " << 1.0 / textures.scaleMeters << ' ' << 1.0 / textures.scaleMeters << "\n"
         << "scene.textures." << id << ".mapping.rotation = " << textures.rotation * 180.0 / 3.14159265358979323846 << "\n"
         << "scene.textures." << id << ".mapping.uvdelta = " << textures.offset.x << ' ' << textures.offset.y << "\n";
}

Vec3 blackbodyColor(double kelvin) {
  const double temperature = std::clamp(kelvin, 1000.0, 20000.0) / 100.0;
  const double red = temperature <= 66.0 ? 255.0 : 329.698727446 * std::pow(temperature - 60.0, -0.1332047592);
  const double green = temperature <= 66.0 ? 99.4708025861 * std::log(temperature) - 161.1195681661
                                           : 288.1221695283 * std::pow(temperature - 60.0, -0.0755148492);
  const double blue = temperature >= 66.0 ? 255.0 : temperature <= 19.0 ? 0.0
                                          : 138.5177312231 * std::log(temperature - 10.0) - 305.044792731;
  return {std::clamp(red, 0.0, 255.0) / 255.0, std::clamp(green, 0.0, 255.0) / 255.0,
          std::clamp(blue, 0.0, 255.0) / 255.0};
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
    const bool wrapTwoSided = material.doubleSided;
    const std::string surfaceId = wrapTwoSided ? material.id + "_surface" : material.id;
    const bool textured = !material.textures.id.empty();
    if (textured) {
      const std::string albedo = material.textures.id + "_albedo";
      const std::string normal = material.textures.id + "_normal";
      const std::string roughness = material.textures.id + "_roughness";
      imageTexture(output, albedo, material.textures.albedo, 2.2, material.textures);
      imageTexture(output, normal, material.textures.normal, 1.0, material.textures);
      imageTexture(output, roughness, material.textures.roughness, 1.0, material.textures);
      output << "scene.materials." << surfaceId << ".normaltex = " << normal << "\n"
             << "scene.materials." << surfaceId << ".normaltex.scale = " << material.normalStrength << "\n";
    }
    if (material.transmission >= 0.5) {
      output << "scene.materials." << surfaceId << ".type = archglass\n"
             << "scene.materials." << surfaceId << ".kr = 1 1 1\n"
             << "scene.materials." << surfaceId << ".kt = " << material.color.x << ' ' << material.color.y << ' ' << material.color.z << "\n"
             << "scene.materials." << surfaceId << ".exteriorior = 1\n"
             << "scene.materials." << surfaceId << ".interiorior = " << material.ior << "\n";
    } else {
      output << "scene.materials." << surfaceId << ".type = disney\n"
             << "scene.materials." << surfaceId << ".basecolor = ";
      if (textured) output << material.textures.id << "_albedo\n";
      else output << material.color.x << ' ' << material.color.y << ' ' << material.color.z << "\n";
      output << "scene.materials." << surfaceId << ".roughness = ";
      if (textured) output << material.textures.id << "_roughness\n";
      else output << material.roughness << "\n";
      const double sheenMaximum = std::max({material.sheenColor.x, material.sheenColor.y, material.sheenColor.z});
      const double sheenMinimum = std::min({material.sheenColor.x, material.sheenColor.y, material.sheenColor.z});
      const double sheenTint = sheenMaximum > 0.0 ? 1.0 - sheenMinimum / sheenMaximum : 0.0;
      output << "scene.materials." << surfaceId << ".metallic = " << material.metallic << "\n"
             << "scene.materials." << surfaceId << ".clearcoat = " << material.clearcoat << "\n"
             << "scene.materials." << surfaceId << ".clearcoatgloss = " << 1.0 - material.clearcoatRoughness << "\n"
             << "scene.materials." << surfaceId << ".sheen = " << material.sheen << "\n"
             << "scene.materials." << surfaceId << ".sheentint = " << sheenTint << "\n";
    }
    if (material.opacity < 1.0) {
      const double transparency = 1.0 - material.opacity;
      output << "scene.materials." << surfaceId << ".transparency.front = " << transparency << "\n"
             << "scene.materials." << surfaceId << ".transparency.back = " << transparency << "\n";
    }
    if (material.emissiveIntensity > 0.0) {
      output << "scene.materials." << surfaceId << ".emission = "
             << material.emissiveColor.x << ' ' << material.emissiveColor.y << ' ' << material.emissiveColor.z << "\n"
             << "scene.materials." << surfaceId << ".emission.gain = "
             << material.emissiveIntensity << ' ' << material.emissiveIntensity << ' ' << material.emissiveIntensity << "\n";
    }
    if (wrapTwoSided) {
      output << "scene.materials." << material.id << ".type = twosided\n"
             << "scene.materials." << material.id << ".frontmaterial = " << surfaceId << "\n"
             << "scene.materials." << material.id << ".backmaterial = " << surfaceId << "\n";
    }
  }
  for (const auto& primitive : scene.primitives) {
    std::vector<Vec3> vertices;
    std::vector<unsigned> indices;
    std::vector<Vec2> uvs;
    if (primitive.kind == PrimitiveKind::Box) {
      BoxMesh box = boxMesh(primitive);
      vertices = std::move(box.vertices);
      indices = std::move(box.indices);
      uvs = std::move(box.uvs);
    } else {
      vertices = primitive.vertices;
      indices = primitive.indices;
      uvs = primitive.uvs;
    }
    std::vector<double> flat;
    flat.reserve(vertices.size() * 3);
    for (const auto& vertex : vertices) flat.insert(flat.end(), {vertex.x, vertex.y, vertex.z});
    output << "scene.objects." << primitive.id << ".material = " << primitive.material << "\n"
           << "scene.objects." << primitive.id << ".shape = " << primitive.id << "_shape\n"
           << "scene.shapes." << primitive.id << "_shape.type = inlinedmesh\n"
           << "scene.shapes." << primitive.id << "_shape.vertices = " << numbers(flat) << "\n"
           << "scene.shapes." << primitive.id << "_shape.faces = ";
    for (std::size_t index = 0; index < indices.size(); ++index) output << (index ? " " : "") << indices[index];
    output << "\n";
    if (!uvs.empty()) {
      std::vector<double> flatUvs;
      flatUvs.reserve(uvs.size() * 2);
      for (const auto& uv : uvs) flatUvs.insert(flatUvs.end(), {uv.x, uv.y});
      output << "scene.shapes." << primitive.id << "_shape.uvs = " << numbers(flatUvs) << "\n";
    }
  }
  for (const auto& light : scene.lights) {
    if (!light.enabled || light.luminousPower <= 0.0) continue;
    const Vec3 color = blackbodyColor(light.colorTemperature);
    if (light.kind == LightKind::Area) {
      Vec3 forward{light.target.x - light.position.x, light.target.y - light.position.y,
                   light.target.z - light.position.z};
      const double length = std::hypot(std::hypot(forward.x, forward.y), forward.z);
      if (length < 0.001) fail("area light position and target must differ");
      forward = {forward.x / length, forward.y / length, forward.z / length};
      Vec3 reference = std::abs(forward.y) < 0.99 ? Vec3{0.0, 1.0, 0.0} : Vec3{1.0, 0.0, 0.0};
      Vec3 right{reference.y * forward.z - reference.z * forward.y,
                 reference.z * forward.x - reference.x * forward.z,
                 reference.x * forward.y - reference.y * forward.x};
      const double rightLength = std::hypot(std::hypot(right.x, right.y), right.z);
      right = {right.x / rightLength, right.y / rightLength, right.z / rightLength};
      Vec3 up{forward.y * right.z - forward.z * right.y,
              forward.z * right.x - forward.x * right.z,
              forward.x * right.y - forward.y * right.x};
      const double halfWidth = light.width * 0.5, halfHeight = light.height * 0.5;
      std::vector<Vec3> vertices;
      for (const auto& signs : std::array<std::array<double, 2>, 4>{{{{-1, -1}}, {{1, -1}}, {{1, 1}}, {{-1, 1}}}})
        vertices.push_back({light.position.x + signs[0] * halfWidth * right.x + signs[1] * halfHeight * up.x,
                            light.position.y + signs[0] * halfWidth * right.y + signs[1] * halfHeight * up.y,
                            light.position.z + signs[0] * halfWidth * right.z + signs[1] * halfHeight * up.z});
      std::vector<double> flat;
      for (const auto& vertex : vertices) flat.insert(flat.end(), {vertex.x, vertex.y, vertex.z});
      const std::string material = light.id + "_emitter";
      const std::string shape = light.id + "_shape";
      output << "scene.materials." << material << ".type = matte\n"
             << "scene.materials." << material << ".kd = 0 0 0\n"
             << "scene.materials." << material << ".emission = " << color.x << ' ' << color.y << ' ' << color.z << "\n"
             << "scene.materials." << material << ".emission.power = " << light.luminousPower / light.efficacy << "\n"
             << "scene.materials." << material << ".emission.efficency = " << light.efficacy << "\n";
      if (!light.iesFile.empty())
        output << "scene.materials." << material << ".emission.mapfile = \"" << escapedSdlPath(light.iesFile) << "\"\n";
      output << "scene.objects." << light.id << ".material = " << material << "\n"
             << "scene.objects." << light.id << ".shape = " << shape << "\n"
             << "scene.shapes." << shape << ".type = inlinedmesh\n"
             << "scene.shapes." << shape << ".vertices = " << numbers(flat) << "\n"
             << "scene.shapes." << shape << ".faces = 0 1 2 0 2 3\n";
      continue;
    }
    output << "scene.lights." << light.id << ".type = " << (light.kind == LightKind::Spot ? "spot" : "point") << "\n"
           << "scene.lights." << light.id << ".position = " << light.position.x << ' ' << light.position.y << ' ' << light.position.z << "\n"
           << "scene.lights." << light.id << ".color = " << color.x << ' ' << color.y << ' ' << color.z << "\n"
           << "scene.lights." << light.id << ".power = " << light.luminousPower / light.efficacy << "\n"
           << "scene.lights." << light.id << ".efficency = " << light.efficacy << "\n";
    if (light.kind == LightKind::Spot) {
      const double outerDegrees = light.coneAngle * 180.0 / 3.14159265358979323846;
      output << "scene.lights." << light.id << ".target = " << light.target.x << ' ' << light.target.y << ' ' << light.target.z << "\n"
             << "scene.lights." << light.id << ".coneangle = " << outerDegrees << "\n"
             << "scene.lights." << light.id << ".conedeltaangle = " << outerDegrees * light.coneBlend << "\n";
    }
    if (!light.iesFile.empty())
      output << "scene.lights." << light.id << ".mapfile = \"" << escapedSdlPath(light.iesFile) << "\"\n";
  }
  // LuxCore's sun direction points from the scene toward the sun; the contract stores incoming light direction.
  output << "scene.lights.formai_sun.type = sun\nscene.lights.formai_sun.dir = "
         << -scene.sunDirection.x << ' ' << -scene.sunDirection.y << ' ' << -scene.sunDirection.z << "\n"
         << "scene.lights.formai_sun.gain = " << scene.sunIntensity << ' ' << scene.sunIntensity << ' ' << scene.sunIntensity << "\n";
  if (!scene.environmentImage.empty()) {
    const double cosine = std::cos(scene.environmentRotation), sine = std::sin(scene.environmentRotation);
    output << "scene.lights.formai_environment.type = infinite\n"
           << "scene.lights.formai_environment.file = \"" << escapedSdlPath(scene.environmentImage) << "\"\n"
           << "scene.lights.formai_environment.gamma = 1\n"
           << "scene.lights.formai_environment.gain = " << scene.environmentIntensity << ' ' << scene.environmentIntensity << ' ' << scene.environmentIntensity << "\n"
           << "scene.lights.formai_environment.transformation = "
           << cosine << " 0 " << -sine << " 0 0 1 0 0 " << sine << " 0 " << cosine << " 0 0 0 0 1\n";
  } else {
    output << "scene.lights.formai_sky.type = sky2\nscene.lights.formai_sky.dir = "
           << -scene.sunDirection.x << ' ' << -scene.sunDirection.y << ' ' << -scene.sunDirection.z << "\n"
           << "scene.lights.formai_sky.gain = " << scene.skyIntensity << ' ' << scene.skyIntensity << ' ' << scene.skyIntensity << "\n"
           << "scene.lights.formai_sky.turbidity = 2.4\nscene.lights.formai_sky.ground.enable = 1\n"
           << "scene.lights.formai_sky.ground.autoscale = 1\n";
  }
  return output.str();
}

std::string escapedSdlPath(const fs::path& path) {
  std::string value = path.generic_u8string();
  if (value.find_first_of("\r\n\"") != std::string::npos) fail("output path contains unsupported characters");
  return value;
}

std::string makeConfig(const Scene& scene, const fs::path& scenePath, const fs::path& rendererOutput, bool gpu) {
  const bool preview = scene.quality == "preview";
  std::ostringstream output;
  output << "renderengine.type = " << (gpu ? "PATHOCL" : "PATHCPU") << "\n"
         << "renderengine.seed = 1\nsampler.type = SOBOL\n";
  if (gpu) output << "opencl.cpu.use = 0\nopencl.gpu.use = 1\nopencl.native.threads.count = 0\n";
  const unsigned diffuseDepth = preview ? 4u : std::min(scene.maxPathDepth, 8u);
  const unsigned glossyDepth = preview ? 4u : std::min(scene.maxPathDepth, 8u);
  const unsigned specularDepth = preview ? 6u : std::min(scene.maxPathDepth, 12u);
  output << "batch.haltspp = " << scene.sampleLimit << "\n"
         << "batch.periodicsave = " << std::max(1u, scene.progressiveIntervalMs / 1000u) << "\n"
         << "path.pathdepth.total = " << scene.maxPathDepth << "\npath.pathdepth.diffuse = " << diffuseDepth << "\n"
         << "path.pathdepth.glossy = " << glossyDepth << "\npath.pathdepth.specular = " << specularDepth << "\n"
         << "path.clamping.variance.maxvalue = " << (preview ? 10.0 : 0.0) << "\n"
         << "film.width = " << scene.width << "\nfilm.height = " << scene.height << "\n"
         << "film.filter.type = BLACKMANHARRIS\nfilm.filter.width = " << (preview ? 1.5 : 1.25) << "\n";
  if (scene.denoise)
    output << "film.imagepipelines.0.0.type = INTEL_OIDN\n"
           << "film.imagepipelines.0.0.quality = " << (preview ? "FAST" : "HIGH") << "\n";
  output << "film.imagepipelines.0.1.type = TONEMAP_REINHARD02\n"
         << "film.imagepipelines.0.1.prescale = " << std::pow(2.0, scene.exposure) << "\n"
         << "film.imagepipelines.0.1.postscale = 1.2\nfilm.imagepipelines.0.1.burn = 3.75\n"
         << "film.imagepipelines.0.2.type = GAMMA_CORRECTION\nfilm.imagepipelines.0.2.value = 2.2\n";
  std::size_t outputIndex = 0;
  for (const auto& aov : scene.aovs) {
    const char* type = aov == "beauty" ? "RGB_IMAGEPIPELINE" :
                       aov == "albedo" ? "ALBEDO" : aov == "normal" ? "AVG_SHADING_NORMAL" : "DEPTH";
    const fs::path path = aov == "beauty" ? rendererOutput :
                          rendererOutput.parent_path() / ("aov-" + aov + ".exr");
    output << "film.outputs." << outputIndex << ".type = " << type << "\n";
    if (aov == "beauty") output << "film.outputs." << outputIndex << ".index = 0\n";
    output << "film.outputs." << outputIndex << ".filename = \"" << escapedSdlPath(path) << "\"\n";
    ++outputIndex;
  }
  output << "scene.file = \"" << escapedSdlPath(scenePath) << "\"\n";
  return output.str();
}

void emitProgress(const std::string& stage, double progress, const std::string& message,
                  const fs::path& imagePath = {}, unsigned sampleCount = 0) {
  json event = {{"type", "progress"}, {"stage", stage}, {"progress", progress},
                {"message", message}, {"imagePath", nullptr}, {"sampleCount", nullptr}};
  if (!imagePath.empty()) event["imagePath"] = imagePath.u8string();
  if (sampleCount > 0) event["sampleCount"] = sampleCount;
  std::cout << event.dump() << '\n' << std::flush;
}

void emitResult(const Scene& scene, const std::string& backend, const std::string& fallbackReason = {}) {
  json paths = json::object();
  for (const auto& aov : scene.aovs)
    paths[aov] = aov == "beauty" ? "render.png" : "luxcore-job/aov-" + aov + ".exr";
  json event = {{"type", "result"}, {"actualBackend", backend},
                {"fallbackReason", fallbackReason.empty() ? json(nullptr) : json(fallbackReason)},
                {"aovPaths", paths}};
  std::cout << event.dump() << '\n' << std::flush;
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
                const fs::path& diagnostics, DWORD timeoutMs, const fs::path& progressiveSource,
                const fs::path& progressiveSnapshot, unsigned progressiveIntervalMs,
                unsigned sampleCount) {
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
  const ULONGLONG started = GetTickCount64();
  bool snapshotPublished = false;
  DWORD wait = WAIT_TIMEOUT;
  while (wait == WAIT_TIMEOUT) {
    const ULONGLONG elapsed = GetTickCount64() - started;
    if (elapsed >= timeoutMs) break;
    const DWORD remaining = static_cast<DWORD>(timeoutMs - elapsed);
    const DWORD interval = std::max<DWORD>(100, progressiveIntervalMs);
    wait = WaitForSingleObject(process.hProcess, std::min(remaining, interval));
    if (!snapshotPublished && isPng(progressiveSource)) {
      fs::create_directories(progressiveSnapshot.parent_path());
      if (CopyFileW(progressiveSource.c_str(), progressiveSnapshot.c_str(), FALSE)) {
        emitProgress("preview", 0.75, "Intermediate image available", progressiveSnapshot, sampleCount);
        snapshotPublished = true;
      }
    }
  }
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
  const std::string cpuConfig = makeConfig(preview, "scene.scn", "result.png", false);
  const std::string gpuConfig = makeConfig(preview, "scene.scn", "result.png", true);
  if (scene.find("inlinedmesh") == std::string::npos || scene.find("disney") == std::string::npos ||
      scene.find("scene.lights.formai_sun") == std::string::npos || cpuConfig.find("batch.haltspp = 16") == std::string::npos ||
      cpuConfig.find("renderengine.type = PATHCPU") == std::string::npos || gpuConfig.find("renderengine.type = PATHOCL") == std::string::npos ||
      gpuConfig.find("opencl.cpu.use = 0") == std::string::npos || cpuConfig.find("INTEL_OIDN") == std::string::npos ||
      cpuConfig.find("quality = FAST") == std::string::npos)
    fail("preview translation self-test failed");
  json finalJson = valid;
  finalJson["quality"] = "final";
  const std::string finalConfig = makeConfig(parseScene(finalJson), "scene.scn", "result.png", false);
  if (finalConfig.find("batch.haltspp = 512") == std::string::npos || finalConfig.find("quality = HIGH") == std::string::npos ||
      finalConfig.find("path.pathdepth.diffuse = 8") == std::string::npos ||
      finalConfig.find("path.pathdepth.glossy = 8") == std::string::npos ||
      finalConfig.find("path.pathdepth.specular = 12") == std::string::npos ||
      finalConfig.find("path.clamping.variance.maxvalue = 0") == std::string::npos)
    fail("final preset self-test failed");
  json meshJson = valid;
  meshJson["schemaVersion"] = 2;
  meshJson["materials"]["glass"] = {{"baseColor", {0.5,0.7,0.8}}, {"roughness", 0.1}, {"metallic", 0}, {"transmission", 0.9}};
  meshJson["primitives"].push_back({{"id", "roof mesh"}, {"kind", "mesh"},
    {"vertices", {{0,0,0}, {1,0,0}, {0,1,0}}}, {"indices", {0,1,2}}, {"material", "glass"}});
  const std::string meshScene = makeScene(parseScene(meshJson));
  if (meshScene.find("type = archglass") == std::string::npos ||
      meshScene.find("obj_roof_mesh_1_shape.faces = 0 1 2") == std::string::npos)
    fail("schema v2 mesh translation self-test failed");

  const fs::path testAssets = fs::temp_directory_path() / ("formai-worker-assets-" + std::to_string(GetCurrentProcessId()));
  fs::create_directories(testAssets);
  const fs::path albedo = testAssets / "albedo.jpg";
  const fs::path normal = testAssets / "normal.jpg";
  const fs::path roughness = testAssets / "roughness.jpg";
  const fs::path environment = testAssets / "environment.hdr";
  writeText(albedo, "test"); writeText(normal, "test"); writeText(roughness, "test"); writeText(environment, "test");
  json v3 = meshJson;
  v3["schemaVersion"] = 3;
  v3["materials"]["warm plaster"]["textures"] = {
    {"id", "plaster"}, {"scaleMeters", 2.0}, {"albedoPath", albedo.string()},
    {"normalPath", normal.string()}, {"roughnessPath", roughness.string()}
  };
  v3["environment"]["image"] = {
    {"id", "farm-field-puresky"}, {"resolvedPath", environment.string()}, {"rotation", 0.5}, {"intensity", 0.8}
  };
  v3["primitives"][1]["uvs"] = {{0,0}, {1,0}, {0,1}};
  const std::string v3Scene = makeScene(parseScene(v3));
  if (v3Scene.find("type = imagemap") == std::string::npos || v3Scene.find("gamma = 2.2") == std::string::npos ||
      v3Scene.find("normaltex = tex_plaster_") == std::string::npos ||
      v3Scene.find("normaltex.scale = 1") == std::string::npos ||
      v3Scene.find("_shape.uvs = 0 0 1 0 0 1") == std::string::npos ||
      v3Scene.find("formai_environment.type = infinite") == std::string::npos ||
      v3Scene.find("formai_sky.type = sky2") != std::string::npos)
    fail("schema v3 PBR translation self-test failed");
  json v4 = v3;
  v4["schemaVersion"] = 4;
  v4["colorManagement"] = {{"workingSpace", "linear-srgb"}, {"display", "srgb"},
                           {"toneMapping", "reinhard"}, {"exposure", 0.0}};
  v4["preset"] = {{"id", "preview"}, {"sampleLimit", 16}, {"maxPathDepth", 6},
                    {"denoise", true}, {"progressiveIntervalMs", 750}};
  v4["aovs"] = {"beauty", "albedo", "normal", "depth"};
  const Scene parsedV4 = parseScene(v4);
  const std::string v4Config = makeConfig(parsedV4, "scene.scn", "render.png", false);
  if (v4Config.find("film.outputs.1.type = ALBEDO") == std::string::npos ||
      v4Config.find("film.outputs.2.type = AVG_SHADING_NORMAL") == std::string::npos ||
      v4Config.find("film.outputs.3.type = DEPTH") == std::string::npos ||
      v4Config.find("aov-depth.exr") == std::string::npos)
    fail("schema v4 preset and AOV translation self-test failed");
  json v5 = v4;
  v5["schemaVersion"] = 5;
  for (auto& [key, material] : v5["materials"].items()) {
    (void)key;
    material["normalStrength"] = 1.0;
    material["ambientOcclusionStrength"] = 1.0;
    material["displacementScale"] = 0.0;
    material["opacity"] = 1.0;
    material["ior"] = material.value("transmission", 0.0) >= 0.5 ? 1.52 : 1.5;
    material["clearcoat"] = 0.2;
    material["clearcoatRoughness"] = 0.25;
    material["sheen"] = 0.1;
    material["sheenColor"] = {0.8, 0.6, 0.4};
    material["emissiveColor"] = {0.0, 0.0, 0.0};
    material["emissiveIntensity"] = 0.0;
    material["doubleSided"] = material.value("transmission", 0.0) >= 0.5;
    if (material.contains("textures")) {
      material["textures"]["rotation"] = 0.5;
      material["textures"]["offset"] = {0.1, -0.2};
      material["textures"]["resolutionTier"] = "1k";
    }
  }
  v5["materials"]["warm plaster"]["opacity"] = 0.85;
  v5["materials"]["warm plaster"]["emissiveColor"] = {1.0, 0.7, 0.3};
  v5["materials"]["warm plaster"]["emissiveIntensity"] = 2.0;
  v5["width"] = 1280;
  v5["height"] = 720;
  v5["colorManagement"]["exposure"] = 1.0;
  v5["preset"] = {{"catalogVersion", render_preset_catalog::kSchemaVersion}, {"id", "preview"},
                  {"settings", {{"width", 1280}, {"height", 720}, {"sampleLimit", 48},
                                {"maxPathDepth", 12}, {"denoise", false},
                                {"progressiveIntervalMs", 900}, {"backend", "cpu"}}}};
  const json lightDefaults = {{"position", {0, 2.5, 0}}, {"target", {0, 0, 0}},
    {"colorTemperature", 3000}, {"luminousPower", 1200}, {"efficacy", 100},
    {"coneAngle", 1.0}, {"coneBlend", 0.2}, {"width", 1.0}, {"height", 0.5},
    {"enabled", true}, {"castShadow", true}};
  v5["lights"] = json::array();
  for (const auto& [id, kind] : std::array<std::array<const char*, 2>, 3>{{{{"point", "point"}}, {{"spot", "spot"}}, {{"area", "area"}}}}) {
    json light = lightDefaults;
    light["id"] = id;
    light["kind"] = kind;
    v5["lights"].push_back(std::move(light));
  }
  const Scene parsedV5 = parseScene(v5);
  const std::string v5Scene = makeScene(parsedV5);
  const std::string v5Config = makeConfig(parsedV5, "scene.scn", "render.png", false);
  if (v5Config.find("batch.haltspp = 48") == std::string::npos ||
      v5Config.find("path.pathdepth.total = 12") == std::string::npos ||
      v5Config.find("film.width = 1280") == std::string::npos ||
      v5Config.find("prescale = 2") == std::string::npos ||
      v5Config.find("INTEL_OIDN") != std::string::npos || parsedV5.backend != BackendMode::Cpu ||
      v5Scene.find("mapping.rotation = 28.647") == std::string::npos ||
      v5Scene.find("mapping.uvdelta = 0.1 -0.2") == std::string::npos ||
      v5Scene.find("normaltex.scale = 1") == std::string::npos ||
      v5Scene.find("clearcoat = 0.2") == std::string::npos ||
      v5Scene.find("clearcoatgloss = 0.75") == std::string::npos ||
      v5Scene.find("transparency.front = 0.15") == std::string::npos ||
      v5Scene.find("emission.gain = 2 2 2") == std::string::npos ||
      v5Scene.find("type = twosided") == std::string::npos ||
      v5Scene.find("interiorior = 1.52") == std::string::npos ||
      v5Scene.find("scene.lights.light_point_0.type = point") == std::string::npos ||
      v5Scene.find("scene.lights.light_spot_1.type = spot") == std::string::npos ||
      v5Scene.find("scene.materials.light_area_2_emitter.emission.power = 12") == std::string::npos)
    fail("schema v5 customizable material, light, and preset translation self-test failed");
  auto expectRejected = [](const json& candidate, const char* message) {
    bool rejected = false;
    try { (void)parseScene(candidate); } catch (const std::exception&) { rejected = true; }
    if (!rejected) fail(message);
  };
  json invalid = valid;
  invalid["primitives"][0]["size"][0] = 0;
  expectRejected(invalid, "invalid primitive was accepted");
  json invalidMesh = meshJson;
  invalidMesh["primitives"][1]["indices"] = {0, 1, 3};
  expectRejected(invalidMesh, "invalid mesh was accepted");
  json invalidCatalog = v5;
  invalidCatalog["preset"]["catalogVersion"] = 2;
  expectRejected(invalidCatalog, "invalid schema v5 catalog was accepted");
  json mismatchedDimensions = v5;
  mismatchedDimensions["preset"]["settings"]["width"] = 1279;
  expectRejected(mismatchedDimensions, "mismatched schema v5 dimensions were accepted");
  json invalidSamples = v5;
  invalidSamples["preset"]["settings"]["sampleLimit"] = 0;
  expectRejected(invalidSamples, "out-of-range schema v5 samples were accepted");
  json invalidBackend = v5;
  invalidBackend["preset"]["settings"]["backend"] = "network";
  expectRejected(invalidBackend, "unsupported schema v5 backend was accepted");
  json duplicateAov = v5;
  duplicateAov["aovs"] = {"beauty", "beauty"};
  expectRejected(duplicateAov, "duplicate schema v5 AOV was accepted");
  fs::remove_all(testAssets);
  std::cout << "Render worker self-tests passed.\n";
  return 0;
}

int render(const fs::path& scenePath, const fs::path& outputPath, fs::path renderer, BackendMode mode,
           bool backendSpecified) {
  const Scene scene = parseScene(json::parse(readText(scenePath)));
  if (!backendSpecified) mode = scene.backend;
  fs::create_directories(outputPath.parent_path());
  const fs::path jobDirectory = outputPath.parent_path() / "luxcore-job";
  fs::create_directories(jobDirectory);
  const fs::path luxScene = jobDirectory / "scene.scn";
  const fs::path config = jobDirectory / "render.cfg";
  const fs::path rendererOutput = jobDirectory / "render.png";
  const fs::path progressiveSnapshot = outputPath.parent_path() / "progress.png";
  emitProgress("preparing", 0.05, "Preparing renderer-neutral scene");
  writeText(luxScene, makeScene(scene));
  if (renderer.empty()) renderer = executableDirectory() / "luxcoreconsole.exe";
  if (!fs::is_regular_file(renderer)) fail("luxcoreconsole.exe is missing beside the render worker");
  renderer = fs::absolute(renderer);
  const auto started = GetTickCount64();
  std::string gpuFailure;
  if (mode != BackendMode::Cpu) {
    const fs::path diagnostics = jobDirectory / "luxcore-gpu.log";
    writeText(config, makeConfig(scene, luxScene, rendererOutput, true));
    emitProgress("rendering", 0.15, "Rendering with GPU backend");
    try {
      const DWORD timeout = mode == BackendMode::Gpu ? kRendererTimeoutMs : kGpuAttemptTimeoutMs;
      const int exitCode = runRenderer(renderer, fs::absolute(config), fs::absolute(jobDirectory), diagnostics, timeout,
                                       rendererOutput, progressiveSnapshot, scene.progressiveIntervalMs,
                                       scene.sampleLimit);
      if (exitCode == 0 && isPng(rendererOutput)) {
        atomicReplace(rendererOutput, outputPath);
        emitProgress("complete", 1.0, "Render complete with GPU backend", outputPath, scene.sampleLimit);
        emitResult(scene, "gpu");
        return 0;
      }
      gpuFailure = "LuxCore GPU backend exited with code " + std::to_string(exitCode) + ": " + readDiagnostics(diagnostics);
    } catch (const std::exception& error) {
      gpuFailure = error.what();
    }
    if (mode == BackendMode::Gpu) fail(gpuFailure);
    std::error_code ignored;
    fs::remove(rendererOutput, ignored);
    emitProgress("fallback", 0.3, "GPU unavailable; falling back to CPU");
  }
  const ULONGLONG elapsed = GetTickCount64() - started;
  if (elapsed >= kRendererTimeoutMs) fail("LuxCore render deadline exhausted before CPU fallback");
  const fs::path diagnostics = jobDirectory / "luxcore-cpu.log";
  emitProgress("rendering", mode == BackendMode::Cpu ? 0.15 : 0.4, "Rendering with CPU backend");
  writeText(config, makeConfig(scene, luxScene, rendererOutput, false));
  const int exitCode = runRenderer(renderer, fs::absolute(config), fs::absolute(jobDirectory), diagnostics,
                                   static_cast<DWORD>(kRendererTimeoutMs - elapsed), rendererOutput,
                                   progressiveSnapshot, scene.progressiveIntervalMs, scene.sampleLimit);
  if (exitCode != 0) fail("LuxCore CPU backend exited with code " + std::to_string(exitCode) + ": " + readDiagnostics(diagnostics));
  if (!isPng(rendererOutput)) fail("LuxCore CPU backend did not produce a valid PNG image: " + readDiagnostics(diagnostics));
  atomicReplace(rendererOutput, outputPath);
  emitProgress("complete", 1.0,
               gpuFailure.empty() ? "Render complete with CPU backend" : "Render complete after GPU fallback",
               outputPath, scene.sampleLimit);
  emitResult(scene, "cpu", gpuFailure.substr(0, 2048));
  return 0;
}
} // namespace

int wmain(int argc, wchar_t* argv[]) {
  try {
    if (argc == 2 && std::wstring(argv[1]) == L"--self-test") return selfTest();
    fs::path scene, output, renderer;
    BackendMode mode = BackendMode::Auto;
    bool backendSpecified = false;
    for (int index = 1; index < argc; ++index) {
      const std::wstring argument = argv[index];
      if ((argument == L"--scene" || argument == L"--output" || argument == L"--luxcore-console" || argument == L"--backend") && index + 1 >= argc)
        fail("missing value for command-line argument");
      if (argument == L"--scene") scene = argv[++index];
      else if (argument == L"--output") output = argv[++index];
      else if (argument == L"--luxcore-console") renderer = argv[++index];
      else if (argument == L"--backend") {
        backendSpecified = true;
        const std::wstring value = argv[++index];
        if (value == L"auto") mode = BackendMode::Auto;
        else if (value == L"gpu") mode = BackendMode::Gpu;
        else if (value == L"cpu") mode = BackendMode::Cpu;
        else fail("backend must be auto, gpu, or cpu");
      } else fail("unknown command-line argument");
    }
    if (scene.empty() || output.empty()) fail("usage: formai-render-worker --scene <scene.json> --output <render.png> [--backend auto|gpu|cpu]");
    return render(fs::absolute(scene), fs::absolute(output), renderer, mode, backendSpecified);
  } catch (const json::exception& error) {
    std::cerr << "Invalid scene JSON: " << error.what() << '\n';
  } catch (const std::exception& error) {
    std::cerr << "Render worker error: " << error.what() << '\n';
  }
  return 1;
}
